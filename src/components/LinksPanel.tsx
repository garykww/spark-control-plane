import type { NodeLink } from '../lib/types';
import { bitsPerSecond, percent } from '../lib/format';
import { Badge } from './ui';
import { Meter } from './viz/Meter';

interface Props {
  links: NodeLink[];
  onOpen: (nodeId: string) => void;
}

/*
 * The fleet's cables, for the overview: which nodes are wired to which, and how
 * hard each cable is working. The traffic is mostly RDMA (NCCL between
 * tensor-parallel ranks), which no per-node network figure counts.
 */
export function LinksPanel({ links, onOpen }: Props) {
  return (
    <section className="rounded-xl border border-hairline bg-surface-1 px-5 py-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-[11px] font-medium tracking-wide text-ink-muted uppercase">ConnectX links</h3>
        <span className="text-[11px] text-ink-muted">
          {links.length} {links.length === 1 ? 'link' : 'links'}
        </span>
      </div>

      <div className="space-y-4">
        {links.map((link) => (
          <LinkRow key={link.id} link={link} onOpen={onOpen} />
        ))}
      </div>
    </section>
  );
}

function LinkRow({ link, onOpen }: { link: NodeLink; onOpen: (nodeId: string) => void }) {
  const rails = link.rails.length;
  const perRail = link.rails[0]?.rateGbps;
  const uniform = link.rails.every((r) => r.rateGbps === perRail);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-ink">
          <NodeName name={link.a.name} onClick={() => onOpen(link.a.nodeId)} />
          <span className="text-ink-muted" aria-hidden>⇄</span>
          <NodeName name={link.b.name} onClick={() => onOpen(link.b.nodeId)} />
          <Badge>
            {uniform && perRail !== null
              ? `${rails} × ${perRail} Gb/s`
              : `${link.rateGbps ?? '—'} Gb/s`}
          </Badge>
        </div>

        <div className="flex items-baseline gap-3 text-[12px] tabular">
          <span title={`${link.a.name} → ${link.b.name}`}>
            <span className="text-ink-muted">→ </span>
            <span style={{ color: 'var(--series-cpu)' }}>{bitsPerSecond(link.abRate)}</span>
          </span>
          <span title={`${link.b.name} → ${link.a.name}`}>
            <span className="text-ink-muted">← </span>
            <span style={{ color: 'var(--series-power)' }}>{bitsPerSecond(link.baRate)}</span>
          </span>
        </div>

        <div className="min-w-[160px] flex-1">
          <Meter
            value={link.utilization}
            color="var(--series-power)"
            readout={`${percent(link.utilization, 1)} busiest rail`}
            height={6}
          />
        </div>
      </div>

      <div className="mt-2 space-y-1">
        {link.rails.map((rail) => (
          <div
            key={`${rail.a.device}-${rail.b.device}`}
            className="flex flex-wrap items-baseline justify-between gap-x-4 text-[11px] text-ink-muted tabular"
          >
            <span className="truncate">
              {railEnd(rail.a)} <span aria-hidden>⇄</span> {railEnd(rail.b)}
              {rail.matchedBy === 'subnet' && (
                <span title="Paired by shared subnet; the neighbour entry had expired"> · by subnet</span>
              )}
            </span>
            <span>
              → {bitsPerSecond(rail.abRate)} · ← {bitsPerSecond(rail.baRate)} · {percent(rail.utilization, 1)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function NodeName({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="cursor-pointer truncate hover:underline">
      {name}
    </button>
  );
}

function railEnd(end: { device: string; netdev: string | null; address: string | null }) {
  return [end.netdev ?? end.device, end.address?.split('/')[0]].filter(Boolean).join(' ');
}
