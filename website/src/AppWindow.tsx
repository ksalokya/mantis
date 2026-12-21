/** A small, moving copy of the app's Overview screen for the hero. Every number here is a sample. */
import { useEffect, useState } from 'react';
import { ART, Icon, Logo, Sparkline } from '@mantis/ui';

const SIDE = ['overview', 'cpu', 'memory', 'gpu', 'processes', 'storage', 'network', 'power'] as const;
const N = 36;

const wave = (i: number, base: number, amp: number) => base + amp * Math.sin(i / 3.1) + (amp / 2) * Math.sin(i / 1.3);

function useSample() {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = setInterval(() => setT((x) => x + 1), 1100);
    return () => clearInterval(id);
  }, []);
  const series = (base: number, amp: number) => Array.from({ length: N }, (_, i) => wave(i + t, base, amp));
  const cpu = series(38, 12);
  const mem = series(58, 3);
  const gpu = series(66, 10);
  const cores = Array.from({ length: 8 }, (_, i) => Math.max(8, Math.min(96, wave(t * 1.7 + i * 2.3, 44, 30))));
  return { t, cpu, mem, gpu, cores, now: { cpu: cpu[N - 1], mem: mem[N - 1], gpu: gpu[N - 1] } };
}

const P = ART.positions.overview;
const APPS: [string, number][] = [['Game', 18], ['Browser', 7.5], ['Video call', 4.2], ['Code editor', 2.6], ['Music', 0.9]];

const Pin = ({ at: [x, y], label, value, color = 'var(--cyan)' }: { at: [number, number]; label: string; value: string; color?: string }) => (
  <div className="aw-pin" style={{ left: `${x}%`, top: `${y}%` }}>
    <i style={{ background: color, boxShadow: `0 0 0 4px color-mix(in srgb, ${color} 22%, transparent)` }} />
    <div className="aw-tag mono"><span>{label}</span><b style={{ color }}>{value}</b></div>
  </div>
);

/** One left-column card. All three share this layout so they line up. */
const Stat = ({ label, right, rightColor = 'var(--orange)', value, unit, color, series, rows }: { label: string; right: string; rightColor?: string; value: string; unit: string; color: string; series: number[]; rows: [string, string][] }) => (
  <div className="card aw-card aw-stat">
    <div className="aw-row"><span className="label">{label}</span><span className="mono" style={{ color: rightColor }}>{right}</span></div>
    <div className="mono aw-big" style={{ color }}>{value}<small> {unit}</small></div>
    <Sparkline values={series} height={28} min={0} max={100} color={color} />
    {rows.map(([k, v]) => <div key={k} className="aw-row aw-status"><span className="sub">{k}</span><span className="mono">{v}</span></div>)}
  </div>
);

export function AppWindow() {
  const s = useSample();
  const memGb = (s.now.mem / 100) * 32;
  return (
    <div className="aw" aria-label="Preview of the Mantis Overview screen with sample readings" role="img">
      <div className="aw-bar">
        <span className="aw-dots"><i /><i /><i /></span>
        <span className="mono">Mantis — Overview</span>
        <span />
      </div>
      <div className="aw-body">
        <aside className="aw-side">
          <Logo size={22} word={false} />
          {SIDE.map((n, i) => <span key={n} className={i === 0 ? 'on' : ''}><Icon name={n} size={17} /></span>)}
        </aside>
        <div className="aw-main">
          <div className="aw-head">
            <b className="display">Overview</b>
            <span className="chip green"><span className="dot aw-blink" /> Live · 1 s</span>
          </div>
          <div className="aw-grid">
            <div className="aw-col aw-left">
              <Stat label="CPU" right={`${(52 + s.now.cpu / 6).toFixed(0)} °C`} value={s.now.cpu.toFixed(0)} unit="% · 3.9 GHz" color="var(--cyan)" series={s.cpu}
                rows={[['Busiest core', `${Math.max(...s.cores).toFixed(0)}%`], ['Threads', '16']]} />
              <Stat label="Memory" right={`${s.now.mem.toFixed(0)}%`} rightColor="var(--ink-2)" value={memGb.toFixed(1)} unit="/ 32 GB" color="var(--blue)" series={s.mem}
                rows={[['Cached', '9.2 GB'], ['Swap', '0 B']]} />
              <Stat label="GPU" right={`${(62 + s.now.gpu / 5).toFixed(0)} °C`} value={s.now.gpu.toFixed(0)} unit="% · VRAM 7.4 GB" color="var(--orange)" series={s.gpu}
                rows={[['Board power', `${(90 + s.now.gpu).toFixed(0)} W`], ['Fans', `${(1100 + s.now.gpu * 9).toFixed(0)} RPM`]]} />
            </div>
            <div className="aw-center">
              <div className="card aw-hero">
                <div className="aw-row aw-hero-top">
                  <span className="seg" aria-hidden="true"><button aria-pressed="true" tabIndex={-1}>Overview</button><button tabIndex={-1}>Component focus</button></span>
                  <span className="sub">Click a part to open it</span>
                </div>
                <div className="aw-board">
                  <img src={ART.motherboard.dark} alt="" />
                  <Pin at={P.cpu} label="CPU" value={`${s.now.cpu.toFixed(0)}% · ${(52 + s.now.cpu / 6).toFixed(0)}°C`} />
                  <Pin at={P.gpu} label="GPU" value={`${s.now.gpu.toFixed(0)}%`} color="var(--orange)" />
                  <Pin at={P.memory} label="RAM" value={`${s.now.mem.toFixed(0)}% · ${memGb.toFixed(1)} GB`} color="var(--blue)" />
                  <Pin at={P.storage} label="Storage" value="R 412 MB/s" color="var(--green)" />
                  <Pin at={P.network} label="Network" value="↓ 84 Mb/s" color="var(--green)" />
                  <Pin at={P.power} label="Power" value="142 W" />
                </div>
              </div>
              <div className="aw-glance">
                <div className="card aw-card"><span className="label">Main drive</span><div className="mono aw-mid">1.2 TB<small> free</small></div><div className="bar"><i style={{ width: '40%' }} /></div></div>
                <div className="card aw-card"><span className="label">Connection</span><div className="mono aw-mid">Ethernet</div><div className="sub">Link 2.5 Gb/s</div></div>
                <div className="card aw-card"><span className="label">Power</span><div className="mono aw-mid">142 W</div><div className="bar"><i style={{ width: '36%', background: 'var(--green)' }} /></div></div>
              </div>
            </div>
            <div className="aw-col aw-right">
              <div className="card aw-card aw-health">
                <svg viewBox="0 0 44 44" width="46" height="46" aria-hidden="true">
                  <circle cx="22" cy="22" r="18" stroke="var(--panel-2)" strokeWidth="4" fill="none" />
                  <circle cx="22" cy="22" r="18" stroke="var(--green)" strokeWidth="4" fill="none" strokeDasharray="113" strokeDashoffset="6" strokeLinecap="round" transform="rotate(-90 22 22)" />
                  <text x="22" y="26" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--ink)" className="mono">96</text>
                </svg>
                <div><span className="label">Health</span><div><b>Good</b></div></div>
              </div>
              <div className="card aw-card">
                <span className="label">Hardware</span>
                {[['Processor', 'Normal', 'var(--cyan)'], ['Memory', 'Normal', 'var(--cyan)'], ['Graphics', 'Busy', 'var(--orange)'], ['Cooling', '61 °C', 'var(--green)'], ['Network', 'Connected', 'var(--green)']].map(([n, v, c]) => (
                  <div key={n} className="aw-row aw-status"><span><span className="dot" style={{ color: c }} /> {n}</span><span style={{ color: c }}>{v}</span></div>
                ))}
              </div>
              <div className="card aw-card aw-apps">
                <div className="aw-row"><span className="label">Busiest apps</span><span className="mono sub">214</span></div>
                {APPS.map(([n, base], i) => {
                  const v = Math.max(0.4, base + Math.sin((s.t + i * 3) / 2) * base * 0.35);
                  return <div key={n} className="aw-row aw-status"><span>{n}</span><span className="mono" style={{ color: 'var(--cyan)' }}>{v.toFixed(1)}%</span></div>;
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
