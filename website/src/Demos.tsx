/** Small working illustrations of the app. The numbers are examples; the page says so. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RULE_METRICS, fmtHold, treemap } from '@mantis/core';
import { Card, Chip, Logo, Meter, Segmented } from '@mantis/ui';

/* ---------- When was it slow? ---------- */

interface Moment { at: number; len: number; time: string; dur: string; reason: string; text: string; apps: [string, number][] }
const MOMENTS: Moment[] = [
  { at: 0.2, len: 0.035, time: '9:42 AM', dur: '4 min', reason: 'CPU 94%', text: 'Video export used 61% of the CPU', apps: [['Video export', 61], ['Browser', 14], ['Music', 3]] },
  { at: 0.52, len: 0.06, time: '1:15 PM', dur: '11 min', reason: 'Memory 96%', text: 'Memory was nearly full. Browser held the most', apps: [['Browser', 22], ['Design app', 17], ['Chat', 6]] },
  { at: 0.79, len: 0.028, time: '4:30 PM', dur: '3 min', reason: 'CPU 91%', text: 'Backup used 54% of the CPU', apps: [['Backup', 54], ['Browser', 11], ['Search index', 9]] },
];
const N = 160;
const LINE = Array.from({ length: N }, (_, i) => {
  const x = i / N;
  const m = MOMENTS.find((k) => x >= k.at && x <= k.at + k.len);
  const calm = 20 + 9 * Math.sin(i / 7) + 6 * Math.sin(i / 2.3);
  return m ? (m.reason.startsWith('CPU') ? 88 + 4 * Math.sin(i) : 55 + 6 * Math.sin(i)) : calm;
});

export function SlowDemo() {
  const [sel, setSel] = useState(0);
  const m = MOMENTS[sel];
  const pts = LINE.map((v, i) => `${(i / (N - 1)) * 1000},${140 - v * 1.35}`).join(' ');
  return (
    <Card style={{ padding: 20 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}><span className="label">CPU today</span><span className="sub">Click a slow moment</span></div>
      <div className="slow-chart">
        <svg viewBox="0 0 1000 140" preserveAspectRatio="none" aria-hidden="true">
          <polygon points={`0,140 ${pts} 1000,140`} fill="var(--cyan)" opacity="0.12" />
          <polyline points={pts} fill="none" stroke="var(--cyan)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        {MOMENTS.map((k, i) => (
          <button key={k.time} aria-pressed={i === sel} aria-label={`${k.time}, ${k.text}`} onClick={() => setSel(i)} className="slow-band" style={{ left: `${k.at * 100}%`, width: `${k.len * 100}%` }}><span className="mono">{k.time}</span></button>
        ))}
      </div>
      <div className="slow-info" key={sel}>
        <div className="fade-in">
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><b style={{ fontSize: 16 }}>{m.time}</b><Chip tone="orange">{m.reason}</Chip><span className="sub">{m.dur}</span></div>
          <div style={{ marginTop: 8, fontSize: 15 }}>{m.text}.</div>
        </div>
        <div className="grid fade-in" style={{ gap: 9 }}>
          {m.apps.map(([n, v]) => <div key={n}><div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}><span>{n}</span><span className="mono">{v}%</span></div><Meter pct={v} /></div>)}
        </div>
      </div>
    </Card>
  );
}

/* ---------- Everyday cards ---------- */

function Demo({ title, text, children, className = '' }: { title: string; text: string; children: ReactNode; className?: string }) {
  return (
    <Card className={`demo ${className}`}>
      <div><h3>{title}</h3><p className="sub">{text}</p></div>
      <div className="demo-body">{children}</div>
    </Card>
  );
}

function Mini() {
  const rows: [string, string, number, string][] = [['CPU', '23%', 23, 'var(--cyan)'], ['Memory', '11.8 GB · 74%', 74, 'var(--cyan)'], ['Disk', '212 GB free', 57, 'var(--cyan)']];
  return (
    <div className="mini">
      <div className="menubar mono"><Logo size={14} word={false} /> 23%  74%</div>
      <div className="card" style={{ padding: 14 }}>
        <div className="grid" style={{ gap: 10 }}>
          {rows.map(([l, v, p, c]) => <div key={l}><div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5 }}><span>{l}</span><span className="mono">{v}</span></div><Meter pct={p} color={c} /></div>)}
        </div>
        <div className="label" style={{ marginTop: 14 }}>Busiest apps</div>
        {[['Browser', '8.1%'], ['Code editor', '4.6%'], ['Chat', '1.2%']].map(([n, v]) => <div key={n} className="row" style={{ justifyContent: 'space-between', marginTop: 5, fontSize: 12.5 }}><span>{n}</span><span className="mono">{v}</span></div>)}
      </div>
    </div>
  );
}

const pick = { background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: 8, padding: '6px 8px', color: 'var(--ink)', font: 'inherit', fontSize: 13 } as const;

function Rule() {
  const list = RULE_METRICS.filter((m) => ['cpu.load', 'mem.used', 'disk.free', 'battery.pct'].includes(m.id));
  const [id, setId] = useState('cpu.load');
  const [sec, setSec] = useState(120);
  const m = list.find((x) => x.id === id)!;
  return (
    <div className="grid" style={{ gap: 14 }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 7, fontSize: 14 }}>
        <span>Tell me when</span>
        <select aria-label="What to watch" style={pick} value={id} onChange={(e: { target: { value: string } }) => setId(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <span>is {m.op} <b>{m.value}%</b></span>
        <select aria-label="For how long" style={pick} value={sec} onChange={(e: { target: { value: string } }) => setSec(Number(e.target.value))}>{[0, 60, 120, 300].map((x) => <option key={x} value={x}>{fmtHold(x)}</option>)}</select>
      </div>
      <div className="card toast-demo fade-in" key={`${id}${sec}`}>
        <Logo size={26} word={false} />
        <div><b>Mantis · {m.label} {m.op} {m.value}%{sec ? ` ${fmtHold(sec)}` : ''}</b><div className="sub">Now {m.op === 'above' ? m.value + 4 : m.value - 2}%.</div></div>
      </div>
    </div>
  );
}

type Folder = { n: string; s: number; kids?: Folder[] };
const DISK: Folder[] = [
  { n: 'Videos', s: 142, kids: [{ n: 'Holiday 2025', s: 88 }, { n: 'Screen recordings', s: 41 }, { n: 'Clips', s: 13 }] },
  { n: 'Projects', s: 96, kids: [{ n: 'node_modules', s: 51 }, { n: 'Virtual machines', s: 38 }, { n: 'Source', s: 7 }] },
  { n: 'Photos', s: 64 }, { n: 'Downloads', s: 38, kids: [{ n: 'Old installers', s: 29 }, { n: 'Documents', s: 9 }] }, { n: 'Mail', s: 17 }, { n: 'Music', s: 11 },
];
const COLORS = ['var(--cyan)', 'var(--blue)', 'var(--purple)', 'var(--green)', 'var(--orange)'];

function Disk() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  const [open, setOpen] = useState<Folder>();
  useEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const items = open?.kids ?? DISK;
  const boxes = useMemo(() => treemap(items.map((x) => x.s), w, 230), [items, w]);
  return (
    <>
      <div className="row" style={{ marginBottom: 8, minHeight: 30 }}><button className="btn" style={{ padding: '3px 10px' }} disabled={!open} onClick={() => setOpen(undefined)}>Home</button>{open && <span>› {open.n}</span>}</div>
      <div ref={ref} style={{ position: 'relative', height: 230 }}>
        {boxes.map((b) => {
          const f = items[b.index], c = COLORS[b.index % COLORS.length];
          return (
            <button key={f.n} disabled={!f.kids} onClick={() => setOpen(f)} title={`${f.n} · ${f.s} GB`} className="box"
              style={{ left: b.x + 1.5, top: b.y + 1.5, width: b.w - 3, height: b.h - 3, cursor: f.kids ? 'pointer' : 'default', background: `color-mix(in srgb, ${c} 24%, var(--panel))`, borderColor: `color-mix(in srgb, ${c} 45%, transparent)` }}>
              <b>{f.n}</b><span className="mono sub">{f.s} GB</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

const QA = {
  yesterday: { q: 'What was using my CPU yesterday?', a: 'Yesterday, Video export used the most CPU: 18% on average and 61% at its highest, around 9:42 AM. The whole CPU averaged 27%.' },
  slow: { q: 'Why is my computer slow?', a: 'Memory is nearly full (96%), so your computer is using the disk as extra memory. Browser holds the most. Closing some tabs should help.' },
  battery: { q: 'Is my battery wearing out?', a: 'It holds 88% of its original capacity and loses about 0.9 points a month. That is normal for its age.' },
};

function Ask() {
  const [k, setK] = useState<keyof typeof QA>('yesterday');
  return (
    <div className="grid" style={{ gap: 12 }}>
      <div><Segmented label="Example question" value={k} onChange={setK} options={[{ value: 'yesterday', label: 'Yesterday' }, { value: 'slow', label: 'Slow' }, { value: 'battery', label: 'Battery' }]} /></div>
      <div className="grid fade-in" key={k} style={{ gap: 10 }}>
        <div className="card" style={{ padding: '9px 13px', justifySelf: 'end', background: 'var(--panel-2)', maxWidth: '85%' }}>{QA[k].q}</div>
        <div className="card" style={{ padding: 13, maxWidth: '92%', lineHeight: 1.5 }}><div className="row" style={{ marginBottom: 5 }}><Logo size={16} word={false} /><b style={{ fontSize: 12 }}>Mantis</b></div>{QA[k].a}</div>
      </div>
    </div>
  );
}

export function Everyday() {
  return (
    <div className="bento">
      <Demo title="One click from the clock" text="A small view opens from the tray or menu bar. On a Mac, CPU and memory show right next to the icon."><Mini /></Demo>
      <Demo className="wide" title="See what takes space" text="Bigger box, bigger folder. Click one to look inside. Mantis reads names and sizes only and never deletes anything."><Disk /></Demo>
      <Demo className="wide" title="Ask about now, or about yesterday" text="Use the built-in answers or a model on your own computer with Ollama. Nothing goes to the cloud."><Ask /></Demo>
      <Demo title="Alerts in your own words" text="Fill in one sentence. Mantis tells you, even when its window is closed."><Rule /></Demo>
    </div>
  );
}
