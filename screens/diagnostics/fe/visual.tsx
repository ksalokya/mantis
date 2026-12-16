import type { IconName } from '@mantis/core';
import { Icon } from '@mantis/ui';
import type { Check } from '../be';

const ICONS: Record<string, IconName> = {
  'CPU load': 'cpu', 'CPU temperature': 'thermals', Memory: 'memory', 'GPU temperature': 'gpu',
  'Disk space': 'storage', 'Drive health': 'storage', Fans: 'fans', 'Battery health': 'power',
};

/** The last hour as a line, with the limit as a dashed line above it. */
function Trend({ points, limit, color }: { points: [number, number][]; limit: number; color: string }) {
  const [t0, t1] = [points[0][0], points[points.length - 1][0]];
  const top = Math.max(100, ...points.map((p) => p[1]));
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * 200;
  const y = (v: number) => 99 - (v / top) * 98;
  // A gap of more than five minutes means nothing was saved, so the line is broken there.
  const runs: [number, number][][] = [];
  points.forEach((p, i) => (i && p[0] - points[i - 1][0] < 300_000 ? runs[runs.length - 1].push(p) : runs.push([p])));
  const mins = Math.max(1, Math.round((t1 - t0) / 60_000));
  return (
    <>
      <div className="diag-plot">
        <svg viewBox="0 0 200 100" preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" x2="200" y1={y(limit)} y2={y(limit)} stroke="var(--orange)" strokeWidth="1" strokeDasharray="4 4" opacity=".7" vectorEffect="non-scaling-stroke" />
          {runs.map((r, i) => {
            const line = r.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
            return (
              <g key={i}>
                <polygon points={`${x(r[0][0]).toFixed(1)},100 ${line} ${x(r[r.length - 1][0]).toFixed(1)},100`} fill={color} opacity=".12" />
                <polyline points={line} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="sub diag-span">Last {mins >= 58 ? 'hour' : `${mins} min`}</div>
    </>
  );
}

/** A full circle is 100 %; the small mark on it is the limit. */
function Ring({ value, limit, color }: { value: number; limit: number; color: string }) {
  const c = 2 * Math.PI * 42;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <svg className="diag-ring" viewBox="0 0 100 100" aria-hidden="true">
      <g transform="rotate(-90 50 50)" fill="none" strokeWidth="9">
        <circle cx="50" cy="50" r="42" stroke="var(--panel-2)" />
        <circle cx="50" cy="50" r="42" stroke={color} strokeLinecap="round" strokeDasharray={`${(c * pct) / 100} ${c}`} />
        <line x1="86" x2="98" y1="50" y2="50" stroke="var(--ink)" strokeWidth="2" transform={`rotate(${limit * 3.6} 50 50)`} />
      </g>
    </svg>
  );
}

/** What fills a check's tile: its last hour, a ring, or its icon when there is no number to draw. */
export function CheckVisual({ c, now }: { c: Check; now: number }) {
  const color = c.ok === false ? 'var(--orange)' : 'var(--cyan)';
  const points: [number, number][] = c.num && c.trend ? [...c.trend.filter((p) => p[0] < now), [now, c.num.value]] : [];
  return (
    <div className="diag-viz">
      {points.length > 2 ? <Trend points={points} limit={c.num!.limit} color={color} />
        : c.num ? <Ring value={c.num.value} limit={c.num.limit} color={color} />
          : <span className="diag-icon" style={{ color: c.ok === undefined ? 'var(--faint)' : c.ok ? 'var(--green)' : 'var(--orange)' }}><Icon name={ICONS[c.label] ?? 'alert'} size={64} /></span>}
    </div>
  );
}
