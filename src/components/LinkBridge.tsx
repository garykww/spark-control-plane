import type { NodeLink } from '../lib/types';
import { bitsPerSecond, percent } from '../lib/format';

/*
 * The cable between two node cards on the overview. Sits in the gap between
 * them: one line per rail, drawn edge to edge so it meets both cards, with the
 * link's speed above and its traffic below.
 *
 * Directions follow the layout: a is the left card (top, when stacked), so
 * "→" is what a sends to b. A rail line brightens with its utilisation, which
 * leaves an idle link looking idle rather than decorated.
 */
export function LinkBridge({ link }: { link: NodeLink }) {
  const perRail = link.rails[0]?.rateGbps ?? null;
  const uniform = link.rails.every((r) => r.rateGbps === perRail);
  const speed = uniform && perRail !== null
    ? `${link.rails.length} × ${perRail} Gb/s`
    : `${link.rateGbps ?? '—'} Gb/s`;

  return (
    <div
      className="flex flex-row items-center justify-center gap-4 py-2 lg:w-36 lg:flex-col lg:gap-2.5 lg:py-0"
      aria-label={`ConnectX link between ${link.a.name} and ${link.b.name}`}
    >
      <div className="text-[10px] font-medium tracking-wide text-ink-muted lg:text-center">
        <div className="uppercase">ConnectX</div>
        {/* Not uppercased: "GB/S" would read as bytes. */}
        <div className="text-ink-secondary tabular">{speed}</div>
      </div>

      {/* Rails: vertical stubs between stacked cards, full-width lines between
          side-by-side ones. */}
      <div className="flex h-10 flex-row gap-2 lg:h-auto lg:w-full lg:flex-col lg:gap-1.5">
        {link.rails.map((rail) => (
          <div
            key={`${rail.a.device}-${rail.b.device}`}
            title={railTitle(link, rail)}
            className="h-full w-[3px] rounded-full lg:h-[3px] lg:w-full"
            style={railStyle(rail.utilization)}
          />
        ))}
      </div>

      <div className="text-[11px] tabular lg:text-center">
        <div title={`${link.a.name} → ${link.b.name}`}>
          <span className="text-ink-muted">
            <span className="lg:hidden">↓ </span>
            <span className="hidden lg:inline">→ </span>
          </span>
          <span style={{ color: 'var(--series-cpu)' }}>{bitsPerSecond(link.abRate)}</span>
        </div>
        <div title={`${link.b.name} → ${link.a.name}`}>
          <span className="text-ink-muted">
            <span className="lg:hidden">↑ </span>
            <span className="hidden lg:inline">← </span>
          </span>
          <span style={{ color: 'var(--series-power)' }}>{bitsPerSecond(link.baRate)}</span>
        </div>
        <div className="mt-0.5 text-ink-muted" title="Busiest rail">
          {percent(link.utilization, 1)} busy
        </div>
      </div>
    </div>
  );
}

/* Faint when idle, full colour from about half the link rate up. */
function railStyle(utilization: number | null) {
  if (utilization === null) return { background: 'var(--border-strong)' };
  const strength = Math.min(1, utilization / 50);
  return { background: 'var(--series-power)', opacity: 0.3 + strength * 0.7 };
}

function railTitle(link: NodeLink, rail: NodeLink['rails'][number]) {
  const end = (e: { device: string; netdev: string | null; address: string | null }) =>
    [e.netdev ?? e.device, e.address?.split('/')[0]].filter(Boolean).join(' ');
  return [
    `${link.a.name} ${end(rail.a)} ⇄ ${link.b.name} ${end(rail.b)}`,
    `→ ${bitsPerSecond(rail.abRate)} · ← ${bitsPerSecond(rail.baRate)} · ${percent(rail.utilization, 1)} busy`,
    rail.matchedBy === 'subnet' ? 'paired by shared subnet' : null,
  ].filter(Boolean).join('\n');
}
