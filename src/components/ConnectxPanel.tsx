import type { ConnectxPort, History } from '../lib/types';
import { bitsPerSecond, percent } from '../lib/format';
import { Badge, Card } from './ui';
import { LineChart } from './viz/LineChart';
import { Meter } from './viz/Meter';

interface Props {
  ports: ConnectxPort[];
  history?: History;
}

/*
 * ConnectX / RDMA link usage. The reason this is its own panel rather than more
 * rows in Network: NCCL over RoCE bypasses the kernel, so a tensor-parallel job
 * pushing tens of Gb/s between two Sparks is invisible to /proc/net/dev. Each
 * rail shows its RDMA and IP traffic separately - they are disjoint counters -
 * and utilisation against the negotiated link rate.
 */
export function ConnectxPanel({ ports, history }: Props) {
  const active = ports.filter((p) => p.state === 'ACTIVE');
  const inactive = ports.filter((p) => p.state !== 'ACTIVE');
  const rx = history?.connectxRx;
  const tx = history?.connectxTx;

  return (
    <Card
      title="ConnectX"
      accent="var(--series-power)"
      actions={
        <span className="text-[11px] text-ink-muted">
          {active.length} of {ports.length} ports up
        </span>
      }
    >
      {active.length === 0 ? (
        <p className="text-[12px] text-ink-muted">No RDMA port has a link. Check the QSFP cable.</p>
      ) : (
        <>
          {rx && tx && rx.length > 1 && history && (
            <LineChart
              timestamps={history.timestamps}
              height={132}
              format={(v) => bitsPerSecond(v)}
              series={[
                { key: 'rx', label: 'Received', color: 'var(--series-power)', values: rx },
                { key: 'tx', label: 'Sent', color: 'var(--series-cpu)', values: tx },
              ]}
            />
          )}

          <div className={`mt-4 grid gap-3 ${active.length > 1 ? 'md:grid-cols-2' : ''}`}>
            {active.map((port) => (
              <PortCard key={port.id} port={port} />
            ))}
          </div>
        </>
      )}

      {inactive.length > 0 && (
        <p className="mt-3 text-[11px] text-ink-muted">
          <span className="text-ink-secondary">No link:</span>{' '}
          {inactive.map((p) => `${p.device}${p.netdev ? ` (${p.netdev})` : ''}`).join(', ')}
        </p>
      )}

      <p className="mt-2 text-[11px] text-ink-muted">
        RDMA traffic (NCCL over RoCE) skips the kernel network stack, so it never shows up in the Network panel.
      </p>
    </Card>
  );
}

function PortCard({ port }: { port: ConnectxPort }) {
  const util = port.utilization;

  return (
    <div className="rounded-lg border border-hairline p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink">{port.device}</div>
          <div className="mt-0.5 truncate text-[11px] text-ink-muted">
            {[port.netdev, port.pciAddress].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {port.cnpRate > 0 && <Badge tone="warning">congested</Badge>}
          {port.retransmitRate > 0 && <Badge tone="serious">retransmits</Badge>}
          {port.rateGbps !== null && <Badge>{port.rateGbps} Gb/s</Badge>}
        </div>
      </div>

      <div className="mt-3">
        <Meter
          label="Link utilisation"
          value={util}
          /* A full rail is what a TP job is aiming for, not a fault - so a
             series colour rather than a warning band. */
          color="var(--series-power)"
          readout={percent(util, 1)}
          height={6}
        />
      </div>

      <dl className="mt-3 grid grid-cols-[auto_1fr_1fr] gap-x-3 gap-y-1 text-[11px] tabular">
        <dt />
        <dd className="text-right text-ink-muted">↓ in</dd>
        <dd className="text-right text-ink-muted">↑ out</dd>

        <dt className="text-ink-secondary">RDMA</dt>
        <dd className="text-right text-ink">{bitsPerSecond(port.rdmaRxRate)}</dd>
        <dd className="text-right text-ink">{bitsPerSecond(port.rdmaTxRate)}</dd>

        <dt className="text-ink-secondary">IP</dt>
        <dd className="text-right text-ink">{bitsPerSecond(port.ipRxRate)}</dd>
        <dd className="text-right text-ink">{bitsPerSecond(port.ipTxRate)}</dd>
      </dl>

      {(port.cnpRate > 0 || port.retransmitRate > 0) && (
        <p className="mt-2 text-[11px] text-ink-muted">
          {port.cnpRate > 0 && `${port.cnpRate.toFixed(1)} CNP/s handled`}
          {port.cnpRate > 0 && port.retransmitRate > 0 && ' · '}
          {port.retransmitRate > 0 && `${port.retransmitRate.toFixed(1)} sequence errors/s`}
        </p>
      )}
    </div>
  );
}
