/*
 * ConnectX (and any other RDMA-capable NIC) port usage, read from
 * /sys/class/infiniband.
 *
 * The network panel reads /proc/net/dev, which only counts traffic that went
 * through the kernel's IP stack. NCCL over RoCE bypasses that stack entirely,
 * so a tensor-parallel job saturating the link between two Sparks reads as an
 * idle interface there. The RDMA port counters are where that traffic shows up.
 *
 * Each port line carries two disjoint pairs of counters:
 *   - port_rcv_data / port_xmit_data: RDMA bytes only, in units of 4 octets
 *     (on mlx5 RoCE these equal ethtool's *_vport_rdma_unicast_bytes / 4).
 *   - the matching netdev's rx_bytes / tx_bytes: IP traffic only (rsync, SSH,
 *     anything not offloaded).
 * Adding them gives the whole load on the wire.
 *
 * Hosts without RDMA devices produce no output and the panel stays hidden.
 */

/* RoCE health counters worth a glance: congestion notifications this host
 * reacted to, and the sequence errors / timeouts that mean retransmissions. */
const HW_COUNTERS = ['rp_cnp_handled', 'out_of_sequence', 'packet_seq_err', 'local_ack_timeout_err'];

export const CONNECTX_COMMANDS = {
  connectx: [
    'for p in /sys/class/infiniband/*/ports/*; do',
    '[ -d "$p" ] || continue;',
    'd=${p%/ports/*}; d=${d##*/};',
    /* The RoCE GID table names the netdev exactly; device/net is the fallback
     * for InfiniBand link layers, which have no GID netdev. */
    'nd=$(cat "$p/gid_attrs/ndevs/0" 2>/dev/null); [ -n "$nd" ] || nd=$(ls "/sys/class/infiniband/$d/device/net" 2>/dev/null | head -n1);',
    'hw="";',
    `for c in ${HW_COUNTERS.join(' ')}; do hw="$hw $c=$(cat "$p/hw_counters/$c" 2>/dev/null)"; done;`,
    /* For pairing rails across nodes: this end's MAC and IPv4 addresses, and
     * the MACs in its neighbour table - the far end of a point-to-point cable. */
    'mac=$(cat "/sys/class/net/$nd/address" 2>/dev/null);',
    `ip4=$(ip -o -4 addr show dev "$nd" 2>/dev/null | awk '{print $4}' | paste -sd, -);`,
    `nb=$(ip neigh show dev "$nd" 2>/dev/null | awk '/lladdr/ {print $3}' | paste -sd, -);`,
    'printf "%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s\\n"',
    '"$d" "${p##*/}" "$(cat "$p/state")" "$(cat "$p/rate")" "$(cat "$p/link_layer")"',
    '"$(cat "$p/counters/port_rcv_data")" "$(cat "$p/counters/port_xmit_data")"',
    '"$(basename "$(readlink -f "/sys/class/infiniband/$d/device")")" "$nd"',
    '"$(cat "/sys/class/net/$nd/statistics/rx_bytes" 2>/dev/null)" "$(cat "/sys/class/net/$nd/statistics/tx_bytes" 2>/dev/null)" "$hw"',
    '"$mac" "$ip4" "$nb";',
    'done',
  ].join(' '),
};

const numOrNull = (v) => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/* "4: ACTIVE" -> "ACTIVE" */
function parseState(text) {
  const value = (text ?? '').split(':').slice(1).join(':').trim() || (text ?? '').trim();
  return value.toUpperCase() || 'UNKNOWN';
}

/* "200 Gb/sec (2X NDR)" -> 200 */
function parseRateGbps(text) {
  const match = /([\d.]+)\s*Gb\/sec/i.exec(text ?? '');
  return match ? Number(match[1]) : null;
}

function parseHw(text) {
  const out = {};
  for (const pair of (text ?? '').trim().split(/\s+/)) {
    const [key, value] = pair.split('=');
    if (HW_COUNTERS.includes(key)) out[key] = numOrNull(value);
  }
  return out;
}

const list = (text) => (text ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function parseConnectx(text) {
  const ports = [];
  for (const line of (text ?? '').split('\n')) {
    const parts = line.split('|');
    if (parts.length < 11 || !parts[0]) continue;
    const [device, port, state, rate, linkLayer, rcvWords, xmitWords, pci, netdev, ipRx, ipTx, hw, mac, ip4, nb] = parts;

    const rcv = numOrNull(rcvWords);
    const xmit = numOrNull(xmitWords);
    const counters = parseHw(hw);

    ports.push({
      id: `${device}/${port}`,
      device,
      port: numOrNull(port) ?? 1,
      state: parseState(state),
      rateGbps: parseRateGbps(rate),
      linkLayer: linkLayer.trim() || null,
      pciAddress: pci.trim() || null,
      netdev: netdev.trim() || null,
      mac: mac?.trim().toLowerCase() || null,
      addresses: list(ip4),
      neighbors: list(nb).map((m) => m.toLowerCase()),
      /* port_*_data counts 4-octet words. */
      rdmaRxBytes: rcv === null ? null : rcv * 4,
      rdmaTxBytes: xmit === null ? null : xmit * 4,
      ipRxBytes: numOrNull(ipRx),
      ipTxBytes: numOrNull(ipTx),
      cnpHandled: counters.rp_cnp_handled ?? null,
      retransmitEvents: ['out_of_sequence', 'packet_seq_err', 'local_ack_timeout_err']
        .map((key) => counters[key])
        .reduce((sum, v) => (v === null || v === undefined ? sum : (sum ?? 0) + v), null),
    });
  }

  /* Live links first, then in PCI order, so the busy rails lead the list in a
   * stable order that matches the hardware. */
  const key = (p) => `${p.pciAddress ?? ''}|${p.id}`;
  return ports.sort((a, b) =>
    (a.state === 'ACTIVE' ? 0 : 1) - (b.state === 'ACTIVE' ? 0 : 1) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0),
  );
}

const minOrNull = (...values) => {
  const known = values.filter((v) => v !== null && v !== undefined);
  return known.length ? Math.min(...known) : null;
};

/* "10.0.1.11/24" -> { network: 0x0a000100, prefix: 24, address } */
function parseCidr(cidr) {
  const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(cidr ?? '');
  if (!match) return null;
  const address = match.slice(1, 5).reduce((acc, octet) => acc * 256 + Number(octet), 0);
  const prefix = Number(match[5]);
  if (prefix < 8 || prefix > 31) return null;
  const size = 2 ** (32 - prefix);
  return { address, prefix, network: Math.floor(address / size) * size };
}

function shareSubnet(p, q) {
  for (const a of p.addresses ?? []) {
    const x = parseCidr(a);
    if (!x) continue;
    for (const b of q.addresses ?? []) {
      const y = parseCidr(b);
      if (y && x.prefix === y.prefix && x.network === y.network && x.address !== y.address) return true;
    }
  }
  return false;
}

/*
 * Works out which rails are cabled to which, across every online node.
 *
 * A Spark-to-Spark cable is point-to-point, so the far end's MAC sits in this
 * end's neighbour table: that match is exact. Neighbour entries can be flushed
 * (a reboot, nothing sent yet), so a shared IPv4 subnet is the fallback. Each
 * port pairs at most once, MAC matches taking precedence.
 *
 * Rails between the same two nodes are grouped into one link. Rates are read
 * from the first node's side: what it sends is a->b, what it receives is b->a.
 */
export function pairLinks(nodes) {
  const ports = [];
  nodes.forEach((node, order) => {
    if (!node?.online) return;
    for (const port of node.connectx ?? []) {
      if (port.state === 'ACTIVE') ports.push({ node, order, port });
    }
  });

  const used = new Set();
  const pairs = [];
  const keyOf = (e) => `${e.node.nodeId}|${e.port.id}`;

  const pass = (matches, matchedBy) => {
    for (let i = 0; i < ports.length; i += 1) {
      for (let j = i + 1; j < ports.length; j += 1) {
        const x = ports[i];
        const y = ports[j];
        if (x.node.nodeId === y.node.nodeId) continue;
        if (used.has(keyOf(x)) || used.has(keyOf(y))) continue;
        if (!matches(x.port, y.port)) continue;
        used.add(keyOf(x));
        used.add(keyOf(y));
        pairs.push(x.order <= y.order ? { a: x, b: y, matchedBy } : { a: y, b: x, matchedBy });
      }
    }
  };

  pass((p, q) =>
    (q.mac && (p.neighbors ?? []).includes(q.mac)) || (p.mac && (q.neighbors ?? []).includes(p.mac)), 'mac');
  pass(shareSubnet, 'subnet');

  const links = new Map();
  for (const { a, b, matchedBy } of pairs) {
    const id = `${a.node.nodeId}|${b.node.nodeId}`;
    if (!links.has(id)) {
      links.set(id, {
        id,
        a: { nodeId: a.node.nodeId, name: a.node.name },
        b: { nodeId: b.node.nodeId, name: b.node.name },
        order: a.order * 1000 + b.order,
        rails: [],
      });
    }
    const end = (e) => ({
      device: e.port.device,
      netdev: e.port.netdev,
      address: (e.port.addresses ?? [])[0] ?? null,
    });
    links.get(id).rails.push({
      a: end(a),
      b: end(b),
      matchedBy,
      /* Both ends negotiate the same rate; take the lower if they somehow differ. */
      rateGbps: minOrNull(a.port.rateGbps, b.port.rateGbps),
      abRate: a.port.txRate ?? 0,
      baRate: a.port.rxRate ?? 0,
      rdmaRate: (a.port.rdmaTxRate ?? 0) + (a.port.rdmaRxRate ?? 0),
      utilization: a.port.utilization ?? null,
    });
  }

  return [...links.values()]
    .sort((x, y) => x.order - y.order)
    .map(({ order, ...link }) => {
      const total = (key) => link.rails.reduce((sum, r) => sum + (r[key] ?? 0), 0);
      const utils = link.rails.map((r) => r.utilization).filter((u) => u !== null);
      return {
        ...link,
        rateGbps: total('rateGbps') || null,
        abRate: total('abRate'),
        baRate: total('baRate'),
        rdmaRate: total('rdmaRate'),
        /* The busiest rail: one saturated rail is the bottleneck even if its
         * twin is idle, which an average across rails would hide. */
        utilization: utils.length ? Math.max(...utils) : null,
      };
    });
}
