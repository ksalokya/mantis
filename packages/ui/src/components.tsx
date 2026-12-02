import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { DASH, fmtReading, type Check, type IconName, type Level, type Reading } from '@mantis/core';
import { Icon } from './icons';

export const levelColor = (l: Level | undefined): string =>
  l === 'critical' ? 'var(--red)'
    : l === 'busy' || l === 'warning' ? 'var(--orange)'
    : l === 'healthy' ? 'var(--green)'
    : l === 'idle' || l === 'none' ? 'var(--faint)'
    : 'var(--cyan)';

export const levelChip = (l: Level | undefined): string =>
  l === 'critical' ? 'red' : l === 'busy' || l === 'warning' ? 'orange' : l === 'healthy' ? 'green' : l === 'none' || l === 'idle' ? 'muted' : 'cyan';

/** Shows a Reading. Anything that is not a real value is a dash with the reason as a tooltip — never a 0. */
export function Value<T>({ r, f, className, style }: { r: Reading<T> | undefined; f: (v: T) => string; className?: string; style?: CSSProperties }) {
  const { text, note } = fmtReading(r, f);
  return (
    <span className={`${className ?? ''} ${note ? 'dash' : ''}`} style={style} title={note}>
      {text}
    </span>
  );
}

export function Card({ children, className = '', style, onClick, selected, id }: { children: ReactNode; className?: string; style?: CSSProperties; onClick?: () => void; selected?: boolean; id?: string }) {
  return (
    <div id={id} className={`card fade-in ${selected ? 'on' : ''} ${className}`} style={{ cursor: onClick ? 'pointer' : undefined, ...style }} onClick={onClick} role={onClick ? 'button' : undefined} tabIndex={onClick ? 0 : undefined} onKeyDown={onClick ? (e: { key: string }) => (e.key === 'Enter' || e.key === ' ') && onClick() : undefined}>
      {children}
    </div>
  );
}

export function Chip({ children, tone = '', title }: { children: ReactNode; tone?: string; title?: string }) {
  return <span className={`chip ${tone}`} title={title}>{children}</span>;
}

/**
 * A headline number. `series` adds a small line that only shows on large windows, where the tile
 * is wide enough to need it (see "Large windows" in tokens.css).
 */
export function Kpi({ label, value, sub, tone, note, series }: { label: string; value: ReactNode; sub?: ReactNode; tone?: Level; note?: string; series?: (number | undefined)[] }) {
  const line = series?.some((v) => v !== undefined && Number.isFinite(v)) ? series : undefined;
  return (
    <Card className={`kpi ${line ? 'has-line' : ''}`}>
      <div className="label">{label}</div>
      <div className="mono big" style={{ color: levelColor(tone), marginTop: 6 }} title={note}>{value}</div>
      {sub !== undefined && <div className="sub" style={{ marginTop: 4 }}>{sub}</div>}
      {line && <div className="kpi-line"><Sparkline values={line} color={levelColor(tone)} height={34} /></div>}
    </Card>
  );
}

export function Meter({ pct, color = 'var(--cyan)' }: { pct: number | undefined; color?: string }) {
  return (
    <div className="bar" aria-hidden="true">
      <i style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%`, background: pct === undefined ? 'transparent' : color }} />
    </div>
  );
}

/** 270° arc gauge. With no value it draws the empty track and a dash. */
export function Gauge({ value, max = 100, label, sub, color }: { value: number | undefined; max?: number; label?: string; sub?: string; color?: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const arc = c * 0.75;
  const frac = value === undefined ? 0 : Math.max(0, Math.min(1, value / max));
  return (
    <div style={{ position: 'relative', width: 150, height: 130, margin: '0 auto' }}>
      <svg width="150" height="150" viewBox="0 0 150 150" style={{ transform: 'rotate(135deg)' }} aria-hidden="true">
        <circle cx="75" cy="75" r={r} fill="none" stroke="var(--panel-2)" strokeWidth="11" strokeDasharray={`${arc} ${c}`} strokeLinecap="round" />
        <circle cx="75" cy="75" r={r} fill="none" stroke={color ?? 'var(--cyan)'} strokeWidth="11" strokeDasharray={`${arc * frac} ${c}`} strokeLinecap="round" style={{ transition: 'stroke-dasharray .5s ease' }} />
      </svg>
      <div style={{ position: 'absolute', inset: '38px 0 0', textAlign: 'center' }}>
        <div className="mono" style={{ fontSize: (label ?? '').length > 4 ? 22 : 28, fontWeight: 600 }}>{label ?? DASH}</div>
        {sub && <div className="sub">{sub}</div>}
      </div>
    </div>
  );
}

function points(values: (number | undefined)[], w: number, h: number, min?: number, max?: number): string[] {
  const nums = values.filter((v): v is number => v !== undefined && Number.isFinite(v));
  if (!nums.length) return [];
  const lo = min ?? Math.min(...nums, 0);
  const hi = max ?? Math.max(...nums, lo + 1);
  const segs: string[] = [];
  let cur: string[] = [];
  values.forEach((v, i) => {
    if (v === undefined || !Number.isFinite(v)) {
      if (cur.length) segs.push(cur.join(' '));
      cur = [];
      return;
    }
    const x = (i / Math.max(1, values.length - 1)) * w;
    const y = h - ((v - lo) / (hi - lo || 1)) * (h - 2) - 1;
    cur.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  });
  if (cur.length) segs.push(cur.join(' '));
  return segs;
}

/** Small line chart. Gaps (missing readings) are drawn as gaps, not as zero. */
export function Sparkline({ values, color = 'var(--cyan)', height = 36, min, max, dashed }: { values: (number | undefined)[]; color?: string; height?: number; min?: number; max?: number; dashed?: boolean }) {
  const w = 200;
  return (
    <svg width="100%" height={height} viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      {points(values, w, height, min, max).map((p, i) => (
        <polyline key={i} points={p} fill="none" stroke={color} strokeWidth="1.6" strokeDasharray={dashed ? '4 3' : undefined} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  );
}

/**
 * Two synchronized series on one chart: solid and dashed, each scaled to its own range.
 * A series with no readings is not drawn and is struck through in the legend; with neither,
 * the chart area says so instead of staying blank. Cards keep the same height either way.
 */
export function Correlation({ title, a, b, aLabel, bLabel, note, flagged, value }: { title: string; a: (number | undefined)[]; b: (number | undefined)[]; aLabel: string; bLabel: string; note: string; flagged?: boolean; value?: string }) {
  const has = (s: (number | undefined)[]) => s.some((v) => v !== undefined && Number.isFinite(v));
  const hasA = has(a);
  const hasB = has(b) && bLabel !== '';
  return (
    <Card className={flagged ? 'alert' : ''} style={{ display: 'flex', flexDirection: 'column' }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
        <b className="clip" style={{ fontSize: 12 }} title={title}>{title}</b>
        {flagged ? <Chip tone="orange">Check</Chip> : !hasA && !hasB ? <Chip tone="muted">No data</Chip> : !hasA || !hasB ? <Chip tone="muted">Partial</Chip> : null}
      </div>
      {value && <div className="mono sub clip" style={{ marginTop: 2 }}>{value}</div>}
      <div style={{ position: 'relative', marginTop: 8 }}>
        {!hasA && !hasB ? (
          <div className="chart-empty">Not measured on this system</div>
        ) : (
          <>
            {hasA ? <Sparkline values={a} color={flagged ? 'var(--red)' : 'var(--orange)'} height={46} /> : <div style={{ height: 46 }} />}
            {hasB && <div style={{ position: 'absolute', inset: 0 }}><Sparkline values={b} color="var(--cyan)" height={46} dashed /></div>}
          </>
        )}
      </div>
      <div className="sub" style={{ marginTop: 6 }}>
        <span className={hasA ? '' : 'legend-off'}>— {aLabel}</span>
        {bLabel && <>&nbsp;&nbsp;<span className={hasB ? '' : 'legend-off'}>- - {bLabel}</span></>}
      </div>
      <div className="sub" style={{ marginTop: 'auto', paddingTop: 6, color: flagged ? 'var(--orange)' : undefined }}>{note}</div>
    </Card>
  );
}

export function Segmented<T extends string | number>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Skeleton({ h = 16, w = '100%', style }: { h?: number; w?: number | string; style?: CSSProperties }) {
  return <div className="skel" style={{ height: h, width: w, ...style }} />;
}

export function PageSkeleton() {
  return (
    <div className="grid" aria-busy="true" aria-label="Loading">
      <div className="kpis">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} h={86} />)}</div>
      <div className="split"><Skeleton h={360} /><Skeleton h={360} /></div>
      <div className="cards">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} h={130} />)}</div>
    </div>
  );
}

export function Spinner() {
  return <span className="spin" role="progressbar" aria-label="Working" />;
}

/**
 * Empty state with a reason and what to do about it. With `art`, a dimmed hardware picture
 * fills the left side so an empty screen still looks like the rest of the app.
 */
export function Empty({ title, children, icon = 'alert', art, steps, actions }: { title: string; children?: ReactNode; icon?: IconName; art?: string; steps?: ReactNode[]; actions?: ReactNode }) {
  return (
    <Card className={`empty ${art ? 'with-art' : ''}`}>
      {art && <img src={art} alt="" aria-hidden="true" className="empty-art" />}
      <div className="empty-text" style={{ maxWidth: 560, margin: art ? undefined : '0 auto', textAlign: art ? 'left' : 'center' }}>
        <div className="empty-icon" style={{ margin: art ? undefined : '0 auto 12px', marginBottom: 12 }}><Icon name={icon} size={20} /></div>
        <div style={{ fontWeight: 600, fontSize: 15 }}>{title}</div>
        {children && <div className="sub" style={{ marginTop: 6, fontSize: 12.5 }}>{children}</div>}
        {steps && steps.length > 0 && <ol style={{ textAlign: 'left' }}>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
        {actions && <div className="row" style={{ marginTop: 14, justifyContent: art ? 'flex-start' : 'center', flexWrap: 'wrap' }}>{actions}</div>}
      </div>
    </Card>
  );
}

/** Same breakpoint as the "Large windows" rules in tokens.css. */
/**
 * `width` matters on large windows only: 'full' for dashboards, 'read' for forms and lists,
 * which get a centred column instead of stretching.
 */
export function Page({ crumb, title, chips, demo, actions, children, width = 'full' }: { crumb?: string; title: string; chips?: ReactNode; demo?: boolean; actions?: ReactNode; children: ReactNode; width?: 'full' | 'read' | 'form' }) {
  return (
    <div className={`page page-${width} fade-in`}>
      <header className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, gap: 16 }}>
        <div>
          {crumb && <div className="sub" style={{ fontSize: 11 }}>{crumb}</div>}
          <h1 className="display" style={{ margin: '2px 0 6px', fontSize: 22 }}>{title}</h1>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {chips}
            {demo && <Chip tone="orange" title="Simulated readings. Turn off Demo telemetry in Settings.">DEMO DATA</Chip>}
          </div>
        </div>
        <div className="row">{actions}</div>
      </header>
      <div className="page-body">{children}</div>
    </div>
  );
}

export interface Spot {
  id: string;
  x: number;
  y: number;
  label: string;
  value?: string;
  level?: Level;
}

/** Isometric hardware picture with clickable hotspots, like the Fans & Cooling design. */
export function Hero({ src, alt, spots, selected, onSelect, toolbar }: { src: string; alt: string; spots: Spot[]; selected?: string; onSelect?: (id: string) => void; toolbar?: ReactNode }) {
  // Width ÷ height of the picture, so large windows can fit it to the space and keep the pins in place.
  const [ratio, setRatio] = useState<number>();
  const img = useRef<HTMLImageElement | null>(null);
  const measure = () => {
    const i = img.current;
    if (i?.naturalWidth && i.naturalHeight) setRatio(i.naturalWidth / i.naturalHeight);
  };
  useEffect(measure, [src]);
  return (
    <div className="hero" style={ratio ? ({ '--ratio': ratio } as CSSProperties) : undefined}>
      {toolbar && <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>{toolbar}</div>}
      <div className="hero-stage"><div className="hero-fit">
        <img ref={img} onLoad={measure} className="hero-img" src={src} alt={alt} draggable={false} />
        {spots.map((s) => (
          <button key={s.id} className={`spot ${s.x > 60 ? 'flip' : ''}`} style={{ left: `${s.x}%`, top: `${s.y}%` }} onClick={() => onSelect?.(s.id)} aria-pressed={selected === s.id} aria-label={`${s.label} ${s.value ?? ''}`}>
            <span className="pin" style={{ background: levelColor(s.level), outline: selected === s.id ? '2px solid var(--ink)' : undefined }} />
            <span className="tag">
              <div>{s.label}</div>
              {s.value && <div className="mono" style={{ color: levelColor(s.level) }}>{s.value}</div>}
            </span>
          </button>
        ))}
      </div></div>
    </div>
  );
}

export function ConfirmDialog({ open, title, children, okLabel = 'Confirm', danger, onOk, onCancel, countdown }: { open: boolean; title: string; children: ReactNode; okLabel?: string; danger?: boolean; onOk: () => void; onCancel: () => void; countdown?: number }) {
  const [left, setLeft] = useState(countdown);
  useEffect(() => {
    if (!open || countdown === undefined) return;
    setLeft(countdown);
    const t = setInterval(() => setLeft((s) => (s === undefined ? s : s - 1)), 1000);
    return () => clearInterval(t);
  }, [open, countdown]);
  useEffect(() => {
    if (open && left !== undefined && left <= 0) onCancel();
  }, [left, open, onCancel]);
  if (!open) return null;
  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="dialog fade-in">
        <h3 style={{ margin: '0 0 8px' }}>{title}</h3>
        <div className="sub" style={{ fontSize: 13 }}>{children}</div>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 18 }}>
          <button className="btn" onClick={onCancel}>{countdown !== undefined ? `Revert (${left}s)` : 'Cancel'}</button>
          <button className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onOk} autoFocus>{okLabel}</button>
        </div>
      </div>
    </div>
  );
}

export function Toast({ message, ok }: { message?: string; ok?: boolean }) {
  if (!message) return null;
  return (
    <div className="card fade-in" role="status" style={{ position: 'fixed', right: 20, bottom: 20, zIndex: 60, borderColor: ok ? 'var(--green)' : 'var(--red)', maxWidth: 380 }}>
      {message}
    </div>
  );
}

/** The "checks" panel: plain-language findings with a colored dot each. */
export function Checks({ title, checks }: { title: string; checks: Check[] | undefined }) {
  return (
    <Card>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="label">{title}</span>
        <span className="sub">Checked just now</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
        {!checks && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} h={34} />)}
        {checks?.map((c) => (
          <div key={c.id} className="row" style={{ alignItems: 'flex-start' }}>
            <span className="dot" style={{ color: levelColor(c.level), marginTop: 5, flex: 'none' }} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 12 }}>{c.title}</div>
              <div className="sub">{c.detail}</div>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Two-column label / value rows used in detail panels. */
export function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <div className="rows" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', fontSize: 12 }}>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <span className="sub">{k}</span>
          <span className="mono" style={{ textAlign: 'right' }}>{v}</span>
        </div>
      ))}
    </div>
  );
}

/** A compact item card: icon-less title, status chip, big value, meter and sparkline. */
export function ItemCard({ title, subtitle, status, level, value, unit, pct, series, foot, selected, onClick }: { title: string; subtitle?: string; status?: string; level?: Level; value: ReactNode; unit?: string; pct?: number; series?: (number | undefined)[]; foot?: ReactNode; selected?: boolean; onClick?: () => void }) {
  return (
    <Card selected={selected} onClick={onClick} className={level === 'critical' ? 'crit' : level === 'busy' || level === 'warning' ? 'alert' : ''}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{title}</div>
          {subtitle && <div className="sub" style={{ fontSize: 11 }}>{subtitle}</div>}
        </div>
        {status && <Chip tone={levelChip(level)}>{status}</Chip>}
      </div>
      <div className="row" style={{ alignItems: 'baseline', marginTop: 10, gap: 6 }}>
        <span className="mono big" style={{ color: level === 'none' ? 'var(--faint)' : undefined }}>{value}</span>
        {unit && <span className="sub">{unit}</span>}
        {pct !== undefined && !(typeof value === 'string' && value.trim().endsWith('%')) && <span className="mono sub" style={{ marginLeft: 'auto', color: levelColor(level) }}>{pct.toFixed(0)}%</span>}
      </div>
      {pct !== undefined && <div style={{ marginTop: 8 }}><Meter pct={pct} color={levelColor(level)} /></div>}
      {series && <div style={{ marginTop: 6 }}><Sparkline values={series} color={levelColor(level)} height={26} /></div>}
      {foot && <div className="sub" style={{ marginTop: 6, fontSize: 11 }}>{foot}</div>}
    </Card>
  );
}
