import test from 'node:test';
import assert from 'node:assert/strict';
import { pairLinks, parseConnectx } from './connectx.js';

/* Captured from a DGX Spark with one QSFP cable: the f1 pair is cabled. */
const SPARK = [
  'rocep1s0f0|1|1: DOWN|40 Gb/sec (4X QDR)|Ethernet|0|0|0000:01:00.0|enp1s0f0np0|0|0| rp_cnp_handled=0 out_of_sequence=0 packet_seq_err=0 local_ack_timeout_err=0',
  'rocep1s0f1|1|4: ACTIVE|200 Gb/sec (2X NDR)|Ethernet|17809158750|115817596592|0000:01:00.1|enp1s0f1np1|134157095041|53232729694| rp_cnp_handled=7 out_of_sequence=1 packet_seq_err=2 local_ack_timeout_err=0',
  'roceP2p1s0f1|1|4: ACTIVE|200 Gb/sec (2X NDR)|Ethernet|2266412092|100256952784|0002:01:00.1|enP2p1s0f1np1|12231660|4167860| rp_cnp_handled= out_of_sequence= packet_seq_err= local_ack_timeout_err=',
].join('\n');

test('parseConnectx reads state, rate and netdev, live ports first in PCI order', () => {
  const ports = parseConnectx(SPARK);
  assert.deepEqual(ports.map((p) => p.id), ['rocep1s0f1/1', 'roceP2p1s0f1/1', 'rocep1s0f0/1']);
  const rail = ports.find((p) => p.device === 'rocep1s0f1');
  assert.equal(rail.state, 'ACTIVE');
  assert.equal(rail.rateGbps, 200);
  assert.equal(rail.netdev, 'enp1s0f1np1');
  assert.equal(rail.pciAddress, '0000:01:00.1');
  assert.equal(ports.at(-1).state, 'DOWN');
});

test('parseConnectx converts 4-octet RDMA words to bytes and keeps IP bytes apart', () => {
  const rail = parseConnectx(SPARK).find((p) => p.device === 'rocep1s0f1');
  /* Equals ethtool's tx_vport_rdma_unicast_bytes on the same host. */
  assert.equal(rail.rdmaTxBytes, 463270386368);
  assert.equal(rail.rdmaRxBytes, 17809158750 * 4);
  assert.equal(rail.ipRxBytes, 134157095041);
  assert.equal(rail.ipTxBytes, 53232729694);
});

test('parseConnectx sums the retransmit counters and tolerates missing ones', () => {
  const ports = parseConnectx(SPARK);
  const rail = ports.find((p) => p.device === 'rocep1s0f1');
  assert.equal(rail.cnpHandled, 7);
  assert.equal(rail.retransmitEvents, 3);
  const bare = ports.find((p) => p.device === 'roceP2p1s0f1');
  assert.equal(bare.cnpHandled, null);
  assert.equal(bare.retransmitEvents, null);
});

test('parseConnectx returns nothing on a host without RDMA devices', () => {
  assert.deepEqual(parseConnectx(''), []);
  assert.deepEqual(parseConnectx('garbage line'), []);
});

const rail = (over) => ({
  id: 'rocep1s0f1/1', device: 'rocep1s0f1', state: 'ACTIVE', rateGbps: 200, netdev: 'enp1s0f1np1',
  mac: null, addresses: [], neighbors: [], rxRate: 0, txRate: 0, rdmaRxRate: 0, rdmaTxRate: 0, utilization: 0,
  ...over,
});

/* Two Sparks on one cable: both rails up, one neighbour entry resolved. */
const spark01 = {
  nodeId: 'n1', name: 'spark-01', online: true,
  connectx: [
    rail({ mac: '02:00:00:00:01:01', addresses: ['10.0.1.11/24'], neighbors: ['02:00:00:00:02:01'], txRate: 1000, rxRate: 10, rdmaTxRate: 900 }),
    rail({ id: 'roceP2p1s0f1/1', device: 'roceP2p1s0f1', netdev: 'enP2p1s0f1np1', mac: '02:00:00:00:01:02', addresses: ['10.0.2.11/24'], neighbors: [], txRate: 500, utilization: 40 }),
    rail({ id: 'rocep1s0f0/1', device: 'rocep1s0f0', state: 'DOWN', mac: '02:00:00:00:01:00' }),
  ],
};
const spark02 = {
  nodeId: 'n2', name: 'spark-02', online: true,
  connectx: [
    rail({ mac: '02:00:00:00:02:01', addresses: ['10.0.1.12/24'], neighbors: ['02:00:00:00:01:01'] }),
    rail({ id: 'roceP2p1s0f1/1', device: 'roceP2p1s0f1', netdev: 'enP2p1s0f1np1', mac: '02:00:00:00:02:02', addresses: ['10.0.2.12/24'], neighbors: [] }),
  ],
};

test('pairLinks groups both rails between two Sparks into one link', () => {
  const links = pairLinks([spark01, spark02]);
  assert.equal(links.length, 1);
  const [link] = links;
  assert.equal(link.a.name, 'spark-01');
  assert.equal(link.b.name, 'spark-02');
  assert.equal(link.rails.length, 2);
  assert.equal(link.rateGbps, 400);
  /* Rates come from the first node's side. */
  assert.equal(link.abRate, 1500);
  assert.equal(link.baRate, 10);
  assert.equal(link.utilization, 40);
});

test('pairLinks matches by neighbour MAC first and falls back to the subnet', () => {
  const [link] = pairLinks([spark01, spark02]);
  const bySubnet = link.rails.find((r) => r.a.netdev === 'enP2p1s0f1np1');
  const byMac = link.rails.find((r) => r.a.netdev === 'enp1s0f1np1');
  assert.equal(byMac.matchedBy, 'mac');
  assert.equal(bySubnet.matchedBy, 'subnet');
  assert.equal(bySubnet.b.address, '10.0.2.12/24');
});

test('pairLinks ignores offline nodes, down ports and ports on the same node', () => {
  assert.deepEqual(pairLinks([spark01, { ...spark02, online: false }]), []);
  assert.deepEqual(pairLinks([spark01]), []);
  assert.deepEqual(pairLinks([]), []);
});

test('pairLinks keeps the registry order regardless of which side matched', () => {
  const [link] = pairLinks([spark02, spark01]);
  assert.equal(link.a.name, 'spark-02');
});
