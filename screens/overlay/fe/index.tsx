import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { WIDGET_GAP, WIDGET_SIZE, overlaySize, type OverlayWidget, type Settings } from '@mantis/core';
import { Card, Chip, Empty, Page, PageSkeleton, Segmented, Toast, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { OverlaySnapshot, WidgetValue } from '../be';
import { KIND_LABEL, WIDGET_METRICS, meta } from '../meta';

type Overlay = Settings['overlay'];
const ACCENTS: OverlayWidget['accent'][] = ['cyan', 'blue', 'green', 'orange', 'purple', 'red'];
const ACCENT_HEX: Record<OverlayWidget['accent'], string> = { cyan: '#38bdf8', blue: '#6d8bff', green: '#34d399', orange: '#fb923c', purple: '#a78bfa', red: '#f87171' };
const LEVEL_HEX = { busy: '#fbbf24', critical: '#f87171' } as const;

const SKIN: Record<Overlay['style'], { bg: string; ink: string; muted: string; line: string; track: string; blur?: string }> = {
  glass: { bg: 'rgba(14,20,32,0.62)', ink: '#eef3fb', muted: '#9fb0c9', line: 'rgba(255,255,255,0.14)', track: 'rgba(255,255,255,0.12)', blur: 'blur(14px) saturate(140%)' },
  dark: { bg: 'rgba(9,12,19,0.94)', ink: '#e6edf7', muted: '#8a9ab5', line: 'rgba(120,150,200,0.22)', track: 'rgba(120,150,200,0.18)' },
  light: { bg: 'rgba(250,252,255,0.94)', ink: '#14202f', muted: '#5d6b84', line: 'rgba(20,32,47,0.12)', track: 'rgba(20,32,47,0.1)' },
};

/** Keeps the last 60 readings of every metric for graph widgets. */
function useHistory(d: OverlaySnapshot | undefined) {
  const h = useRef<Record<string, number[]>>({});
  const seen = useRef<OverlaySnapshot | undefined>(undefined);
  if (d && d !== seen.current) {
    seen.current = d;
    for (const [k, v] of Object.entries(d.values)) {
      if (v.n === undefined) continue;
      h.current[k] = [...(h.current[k] ?? []), v.n].slice(-60);
    }
  }
  return h.current;
}

function Ring({ pct, color, track, size }: { pct: number; color: string; track: string; size: number }) {
  const r = size / 2 - 6, c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ position: 'absolute', inset: 0, margin: 'auto' }} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={7} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={7} strokeLinecap="round"
        strokeDasharray={`${(Math.max(0, Math.min(100, pct)) / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dasharray .5s ease' }} />
    </svg>
  );
}

function Line({ values, color, w, h }: { values: number[]; color: string; w: number; h: number }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1e-9), min = 0;
  const pts = values.map((v, i) => [(i / 59) * w + (w - ((values.length - 1) / 59) * w), h - ((v - min) / (max - min)) * (h - 4) - 2]);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs><linearGradient id={`g${color.slice(1)}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".35" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${d} L${pts[pts.length - 1][0]},${h} L${pts[0][0]},${h} Z`} fill={`url(#g${color.slice(1)})`} />
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
    </svg>
  );
}

function Clock({ big }: { big: boolean }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return <><div className="mono" style={{ fontSize: big ? 34 : 24, fontWeight: 600 }}>{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div><div style={{ fontSize: 11, opacity: 0.7 }}>{now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</div></>;
}

/** One widget card. */
export function Widget({ w, d, hist, style }: { w: OverlayWidget; d: OverlaySnapshot; hist: Record<string, number[]>; style: Overlay['style'] }) {
  const skin = SKIN[style];
  const [W, H] = WIDGET_SIZE[w.size] ?? WIDGET_SIZE.s;
  const m = WIDGET_METRICS.find((x) => x.id === w.metric);
  const v: WidgetValue | undefined = d.values[w.metric];
  const color = v && v.level !== 'normal' ? LEVEL_HEX[v.level] : ACCENT_HEX[w.accent];
  const box: CSSProperties = { width: W, height: H, boxSizing: 'border-box', position: 'relative', borderRadius: 16, padding: 12, overflow: 'hidden', background: skin.bg, color: skin.ink, border: `1px solid ${skin.line}`, backdropFilter: skin.blur, WebkitBackdropFilter: skin.blur, boxShadow: '0 6px 24px rgba(0,0,0,.25)', display: 'flex', flexDirection: 'column', fontFamily: 'inherit' };
  const label = <div style={{ fontSize: 10, letterSpacing: '.1em', textTransform: 'uppercase', color: skin.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{m?.label ?? w.metric}</div>;
  const none = <span style={{ color: skin.muted }}>—</span>;

  if (w.kind === 'clock') return <div style={{ ...box, justifyContent: 'center', alignItems: 'center', textAlign: 'center' }}><Clock big={w.size !== 's'} /></div>;

  if (w.kind === 'gauge') {
    const ring = Math.min(W, H) - 18;
    return (
      <div style={{ ...box, flexDirection: w.size === 's' ? 'column' : 'row', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 9 }}>
        <div style={{ position: 'relative', width: ring, height: ring, flex: 'none', display: 'grid', placeItems: 'center' }}>
          <Ring pct={v?.n !== undefined ? (v.n / (m?.max ?? 100)) * 100 : 0} color={color} track={skin.track} size={ring} />
          <div style={{ textAlign: 'center', position: 'relative' }}>
            <div className="mono" style={{ fontSize: w.size === 'l' ? 24 : 19, fontWeight: 600 }}>{v?.text ?? none}</div>
            {w.size === 's' && <div style={{ fontSize: 9, letterSpacing: '.1em', textTransform: 'uppercase', color: skin.muted }}>{m?.label.split(' ')[0]}</div>}
          </div>
        </div>
        {w.size !== 's' && <div style={{ minWidth: 0 }}>{label}{v?.sub && <div style={{ fontSize: 12, marginTop: 4, color: skin.muted }}>{v.sub}</div>}</div>}
      </div>
    );
  }

  if (w.kind === 'bars') {
    return (
      <div style={box}>{label}
        <div style={{ flex: 1, display: 'flex', alignItems: 'flex-end', gap: 2, marginTop: 8 }}>
          {d.cores.map((c, i) => <div key={i} title={`Core ${i}: ${c.toFixed(0)}%`} style={{ flex: 1, height: `${Math.max(4, c)}%`, borderRadius: 3, background: c > 90 ? LEVEL_HEX.critical : c > 70 ? LEVEL_HEX.busy : ACCENT_HEX[w.accent], transition: 'height .4s ease' }} />)}
        </div>
      </div>
    );
  }

  if (w.kind === 'list') {
    const rows = d.top.slice(0, w.size === 'l' ? 5 : w.size === 'm' ? 4 : 3);
    return (
      <div style={box}>{label}
        <div style={{ marginTop: 6, display: 'grid', gap: 3 }}>
          {rows.map((p) => (
            <div key={p.name + p.cpuPct} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11.5 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
              <span className="mono" style={{ color: ACCENT_HEX[w.accent] }}>{p.cpuPct.toFixed(0)}%</span>
            </div>
          ))}
          {!rows.length && none}
        </div>
      </div>
    );
  }

  // graph and stat
  return (
    <div style={box}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6 }}>{label}</div>
      <div className="mono" style={{ fontSize: w.kind === 'stat' ? (w.size === 's' ? 24 : 30) : 18, fontWeight: 600, marginTop: 4, color: v?.text ? color : undefined }}>{v?.text ?? none}</div>
      {v?.sub && (w.kind === 'stat' || w.size !== 's') && <div style={{ fontSize: 11, color: skin.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v.sub}</div>}
      {w.kind === 'graph' && <div style={{ marginTop: 'auto', marginLeft: -12, marginRight: -12, marginBottom: -12 }}><Line values={hist[w.metric] ?? []} color={color} w={W} h={Math.round(H * 0.42)} /></div>}
    </div>
  );
}

/** All widgets, laid out the same way in the preview and in the overlay window. */
export function Widgets({ o, d, hist }: { o: Overlay; d: OverlaySnapshot; hist: Record<string, number[]> }) {
  const { width, height } = overlaySize(o);
  return (
    <div style={{ width: width / o.scale, height: height / o.scale, padding: 8, boxSizing: 'border-box', transform: `scale(${o.scale})`, transformOrigin: 'top left' }}>
      <div style={{ display: o.layout === 'grid' ? 'grid' : 'flex', flexDirection: o.layout === 'column' ? 'column' : 'row', gridTemplateColumns: o.layout === 'grid' ? 'repeat(2, max-content)' : undefined, gap: WIDGET_GAP, alignItems: 'flex-start' }}>
        {o.widgets.map((w) => <Widget key={w.id} w={w} d={d} hist={hist} style={o.style} />)}
      </div>
    </div>
  );
}

type Preset = { name: string; about: string; layout: Overlay['layout']; widgets: Omit<OverlayWidget, 'id'>[] };
/** One-click starting points; the user can change everything afterwards. */
const PRESETS: Preset[] = [
  { name: 'Gaming', about: 'Load and heat of CPU and GPU, plus the time.', layout: 'row', widgets: [
    { kind: 'gauge', metric: 'cpu', size: 's', accent: 'cyan' }, { kind: 'gauge', metric: 'gpu', size: 's', accent: 'purple' },
    { kind: 'stat', metric: 'cpuTemp', size: 's', accent: 'orange' }, { kind: 'stat', metric: 'gpuTemp', size: 's', accent: 'red' }, { kind: 'clock', metric: 'clock', size: 's', accent: 'blue' }] },
  { name: 'Minimal', about: 'Two small numbers that stay out of the way.', layout: 'row', widgets: [
    { kind: 'stat', metric: 'cpu', size: 's', accent: 'cyan' }, { kind: 'stat', metric: 'ram', size: 's', accent: 'blue' }] },
  { name: 'Laptop', about: 'Battery, power draw and CPU load on the go.', layout: 'column', widgets: [
    { kind: 'gauge', metric: 'battery', size: 'm', accent: 'green' }, { kind: 'graph', metric: 'power', size: 'm', accent: 'orange' }, { kind: 'stat', metric: 'cpu', size: 'm', accent: 'cyan' }] },
  { name: 'Downloads', about: 'Network speed both ways and disk activity.', layout: 'column', widgets: [
    { kind: 'graph', metric: 'down', size: 'm', accent: 'green' }, { kind: 'graph', metric: 'up', size: 'm', accent: 'blue' }, { kind: 'graph', metric: 'disk', size: 'm', accent: 'purple' }] },
  { name: 'Work', about: 'Every core and the apps using them most.', layout: 'grid', widgets: [
    { kind: 'bars', metric: 'cores', size: 'm', accent: 'cyan' }, { kind: 'list', metric: 'top', size: 'm', accent: 'orange' }, { kind: 'gauge', metric: 'ram', size: 'm', accent: 'blue' }, { kind: 'clock', metric: 'clock', size: 'm', accent: 'purple' }] },
];

const select: CSSProperties = { background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: 8, padding: '5px 8px', color: 'var(--ink)', font: 'inherit', fontSize: 12.5 };

export default function OverlayPage({ hud }: { hud?: boolean }) {
  const { data: d, error, refresh } = useSnapshot<OverlaySnapshot>(meta.id, meta.refreshMs);
  const [settings, setSettings] = useSettings();
  const { run, result } = useAction(meta.id);
  const hist = useHistory(d);
  const o = settings.overlay;
  const [sel, setSel] = useState<string | undefined>(o.widgets[0]?.id);

  useEffect(() => {
    if (hud) {
      document.body.style.background = 'transparent';
      document.documentElement.style.background = 'transparent';
    }
  }, [hud]);

  if (hud) return d ? <Widgets o={o} d={d} hist={hist} /> : null;
  if (error && !d) return <Empty title="Overlay unavailable">{error}</Empty>;
  if (!d) return <PageSkeleton />;

  const patch = (p: Partial<Overlay>) => setSettings({ overlay: { ...o, ...p } });
  const setW = (id: string, p: Partial<OverlayWidget>) => patch({ widgets: o.widgets.map((w) => (w.id === id ? { ...w, ...p } : w)) });
  const add = () => {
    const used = new Set(o.widgets.map((w) => w.metric));
    const m = WIDGET_METRICS.find((x) => !used.has(x.id)) ?? WIDGET_METRICS[0];
    const w: OverlayWidget = { id: `w${Date.now().toString(36)}`, kind: m.kinds[0], metric: m.id, size: m.kinds[0] === 'gauge' ? 's' : 'm', accent: ACCENTS[o.widgets.length % ACCENTS.length] };
    patch({ widgets: [...o.widgets, w] });
    setSel(w.id);
  };
  const move = (id: string, dir: -1 | 1) => {
    const i = o.widgets.findIndex((w) => w.id === id), j = i + dir;
    if (j < 0 || j >= o.widgets.length) return;
    const ws = [...o.widgets];
    [ws[i], ws[j]] = [ws[j], ws[i]];
    patch({ widgets: ws });
  };
  const cur = o.widgets.find((w) => w.id === sel);
  const curMetric = WIDGET_METRICS.find((m) => m.id === cur?.metric);
  const pos = o.position;

  return (
    <Page crumb="Settings" title="Overlay widgets" width="read" demo={settings.demoTelemetry}
      chips={<><span className="sub">Always on top · click-through · Ctrl+Shift+M</span><Chip tone={d.open ? 'green' : 'muted'}><span className="dot" /> {d.open ? 'Showing' : 'Hidden'}</Chip></>}
      actions={<button className="btn primary" onClick={async () => { await run('toggle'); refresh(); }}>{d.open ? 'Hide overlay' : 'Show overlay'}</button>}>
      <div className="split fill overlay-edit" style={{ gridTemplateColumns: 'minmax(0, 1fr) 340px' }}>
        <div className="grid" style={{ alignContent: 'start' }}>
          {/* Preview over a pretend fullscreen game. */}
          <div className="hero" style={{ minHeight: 320, position: 'relative', overflow: 'hidden', background: 'radial-gradient(120% 90% at 20% 10%, #3b1d6e 0%, #0f2a44 45%, #0a1220 100%)' }}>
            <div style={{ position: 'absolute', inset: 0, background: 'repeating-linear-gradient(115deg, rgba(255,255,255,.025) 0 2px, transparent 2px 22px)' }} />
            {/* A pretend game behind the widgets: horizon, crosshair, health bar. */}
            <div aria-hidden="true" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '38%', background: 'linear-gradient(180deg, rgba(56,189,248,.10), rgba(10,18,32,.6))', clipPath: 'polygon(0 40%, 14% 18%, 27% 46%, 41% 10%, 58% 42%, 72% 20%, 86% 44%, 100% 26%, 100% 100%, 0 100%)' }} />
            <svg aria-hidden="true" width="44" height="44" viewBox="0 0 44 44" style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%,-50%)', opacity: 0.55 }}>
              <circle cx="22" cy="22" r="9" fill="none" stroke="#cfe8ff" strokeWidth="1.5" /><path d="M22 2v10M22 32v10M2 22h10M32 22h10" stroke="#cfe8ff" strokeWidth="1.5" />
            </svg>
            <div aria-hidden="true" style={{ position: 'absolute', [pos.includes('bottom') ? 'top' : 'bottom']: 34, [pos.includes('left') ? 'right' : 'left']: 18, width: 180 }}>
              <div style={{ fontSize: 10, letterSpacing: '.12em', color: '#9fb0c9' }}>HEALTH</div>
              <div style={{ height: 6, borderRadius: 3, background: 'rgba(255,255,255,.12)', marginTop: 4 }}><div style={{ width: '72%', height: '100%', borderRadius: 3, background: '#34d399' }} /></div>
            </div>
            <div style={{ position: 'absolute', [pos.includes('top') ? 'top' : 'bottom']: 14, [pos.includes('left') ? 'left' : 'right']: 14, opacity: o.opacity }}>
              {o.widgets.length ? <Widgets o={o} d={d} hist={hist} /> : <div className="sub" style={{ color: '#cfd8e6' }}>No widgets yet</div>}
            </div>
            <span className="sub" style={{ position: 'absolute', [pos.includes('left') ? 'right' : 'left']: 14, [pos.includes('bottom') ? 'top' : 'bottom']: 10, color: '#9fb0c9' }}>Preview · changes apply to the open overlay right away</span>
          </div>
          <Card>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="label">Widgets ({o.widgets.length})</span>
              <button className="btn" onClick={add} disabled={o.widgets.length >= 8}>+ Add widget</button>
            </div>
            <div className="cards" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', marginTop: 10 }}>
              {o.widgets.map((w, i) => (
                <Card key={w.id} selected={w.id === sel} onClick={() => setSel(w.id)} style={{ padding: 10 }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="row" style={{ gap: 8 }}><span className="dot" style={{ color: ACCENT_HEX[w.accent] }} /><b style={{ fontSize: 13 }}>{WIDGET_METRICS.find((m) => m.id === w.metric)?.label}</b></span>
                    <span className="sub">{KIND_LABEL[w.kind]} · {w.size.toUpperCase()}</span>
                  </div>
                  <div className="row" style={{ marginTop: 8, gap: 4 }}>
                    <button className="btn" style={{ padding: '2px 8px' }} aria-label="Move earlier" disabled={i === 0} onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); move(w.id, -1); }}>←</button>
                    <button className="btn" style={{ padding: '2px 8px' }} aria-label="Move later" disabled={i === o.widgets.length - 1} onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); move(w.id, 1); }}>→</button>
                    <button className="btn" style={{ padding: '2px 8px', marginLeft: 'auto' }} onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); patch({ widgets: o.widgets.filter((x) => x.id !== w.id) }); }}>Remove</button>
                  </div>
                </Card>
              ))}
            </div>
          </Card>
          <Card>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="label">Ready-made layouts</span>
              <span className="sub">Replaces your widgets · change anything afterwards</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${PRESETS.length}, minmax(0, 1fr))`, gap: 10, marginTop: 10 }}>
              {PRESETS.map((pr) => (
                <Card key={pr.name} style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}><b>{pr.name}</b>
                    <span className="row" style={{ gap: 3 }}>{pr.widgets.map((w, i) => <span key={i} className="dot" style={{ color: ACCENT_HEX[w.accent] }} />)}</span>
                  </div>
                  <div className="sub" style={{ fontSize: 12 }}>{pr.about}</div>
                  <button className="btn" style={{ marginTop: 'auto', justifyContent: 'center', padding: '5px 10px' }} onClick={() => {
                    const ws = pr.widgets.map((w, i) => ({ ...w, id: `w${Date.now().toString(36)}${i}` }));
                    patch({ layout: pr.layout, widgets: ws });
                    setSel(ws[0].id);
                  }}>Use this layout</button>
                </Card>
              ))}
            </div>
          </Card>
        </div>

        <div className="grid spread" style={{ alignContent: 'start' }}>
          <Card>
            <div className="label">{cur ? 'Edit widget' : 'Pick a widget to edit'}</div>
            {cur && (
              <div className="grid" style={{ gap: 12, marginTop: 10 }}>
                <label className="row" style={{ justifyContent: 'space-between' }}><span>Shows</span>
                  <select style={select} value={cur.metric} onChange={(e: { target: { value: string } }) => {
                    const m = WIDGET_METRICS.find((x) => x.id === e.target.value)!;
                    setW(cur.id, { metric: m.id, kind: m.kinds.includes(cur.kind) ? cur.kind : m.kinds[0] });
                  }}>{WIDGET_METRICS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
                </label>
                {curMetric && curMetric.kinds.length > 1 && (
                  <div className="row" style={{ justifyContent: 'space-between' }}><span>Style</span>
                    <Segmented label="Widget style" value={cur.kind} onChange={(kind) => setW(cur.id, { kind })} options={curMetric.kinds.map((k) => ({ value: k, label: KIND_LABEL[k] }))} />
                  </div>
                )}
                <div className="row" style={{ justifyContent: 'space-between' }}><span>Size</span>
                  <Segmented label="Widget size" value={cur.size} onChange={(size) => setW(cur.id, { size })} options={[{ value: 's', label: 'Small' }, { value: 'm', label: 'Wide' }, { value: 'l', label: 'Large' }]} />
                </div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span>Color</span>
                  <span className="row" style={{ gap: 6 }}>{ACCENTS.map((a) => <button key={a} aria-label={a} aria-pressed={cur.accent === a} onClick={() => setW(cur.id, { accent: a })} style={{ width: 20, height: 20, borderRadius: 99, cursor: 'pointer', background: ACCENT_HEX[a], border: cur.accent === a ? '2px solid var(--ink)' : '2px solid transparent' }} />)}</span>
                </div>
              </div>
            )}
          </Card>
          <Card>
            <div className="label">Panel</div>
            <div className="grid" style={{ gap: 12, marginTop: 10 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}><span>Layout</span>
                <Segmented label="Layout" value={o.layout} onChange={(layout) => patch({ layout })} options={[{ value: 'row', label: 'Row' }, { value: 'column', label: 'Column' }, { value: 'grid', label: 'Grid' }]} />
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}><span>Look</span>
                <Segmented label="Look" value={o.style} onChange={(style) => patch({ style })} options={[{ value: 'glass', label: 'Glass' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} />
              </div>
              <div className="row" style={{ justifyContent: 'space-between' }}><span>Corner</span>
                <Segmented label="Position" value={pos} onChange={(position) => patch({ position })} options={[{ value: 'top-left', label: '↖' }, { value: 'top-right', label: '↗' }, { value: 'bottom-left', label: '↙' }, { value: 'bottom-right', label: '↘' }]} />
              </div>
              <div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span>Size</span><span className="mono">{Math.round(o.scale * 100)}%</span></div>
                <input type="range" min={70} max={140} step={5} value={Math.round(o.scale * 100)} aria-label="Overlay size" onChange={(e: { target: { value: string } }) => patch({ scale: Number(e.target.value) / 100 })} style={{ width: '100%', accentColor: 'var(--cyan)' }} />
              </div>
              <div>
                <div className="row" style={{ justifyContent: 'space-between' }}><span>Opacity</span><span className="mono">{Math.round(o.opacity * 100)}%</span></div>
                <input type="range" min={30} max={100} value={Math.round(o.opacity * 100)} aria-label="Overlay opacity" onChange={(e: { target: { value: string } }) => patch({ opacity: Number(e.target.value) / 100 })} style={{ width: '100%', accentColor: 'var(--cyan)' }} />
              </div>
            </div>
          </Card>
          <Card>
            <div className="label">How it works</div>
            {[
              ['Ctrl+Shift+M', 'shows or hides it, even inside a game.'],
              ['Click-through', 'clicks go to the window underneath.'],
              ['Always on top', 'stays over borderless fullscreen games. Exclusive fullscreen draws over it.'],
            ].map(([k, v]) => (
              <div key={k} style={{ padding: '6px 0', borderTop: '1px solid var(--line)', fontSize: 12.5 }}><b>{k}</b> <span className="sub">{v}</span></div>
            ))}
          </Card>
        </div>
      </div>
      <Toast message={result?.message} ok={result?.ok} />
    </Page>
  );
}
