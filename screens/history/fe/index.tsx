import { useState } from 'react';
import { DASH, HISTORY_GAP_MS, REASON_LABEL, fmtBytes, type HistorySample, type SlowMoment } from '@mantis/core';
import { Card, Chip, Empty, Page, PageSkeleton, Segmented, Toast, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { HistorySnapshot } from '../be';
import { METRICS, RANGES, type RangeKey } from '../metrics';
import { meta } from '../meta';

const W = 1000;
const H = 46;

/** One timeline row, placed by real time. Gaps in the data (app closed, sensor missing) are drawn as gaps. */
function Lane({ samples, metric, from, to, color, cursor, bands }: { samples: HistorySample[]; metric: string; from: number; to: number; color: string; cursor?: number; bands: SlowMoment[] }) {
  const nums = samples.map((s) => s.v[metric]).filter((v): v is number => v !== undefined);
  if (!nums.length) return <div className="sub" style={{ height: H, display: 'grid', alignItems: 'center' }}>No readings in this range</div>;
  const lo = Math.min(...nums);
  const hi = Math.max(...nums, lo + 1);
  const x = (t: number) => ((t - from) / (to - from)) * W;
  // Longer than the usual distance between points = Mantis was not running.
  const gap = Math.max(HISTORY_GAP_MS, ((to - from) / 600) * 3);
  const segs: string[][] = [[]];
  let prev = 0;
  for (const s of samples) {
    const v = s.v[metric];
    if (v === undefined) continue;
    if (prev && s.t - prev > gap) segs.push([]);
    segs[segs.length - 1].push(`${x(s.t).toFixed(1)},${(H - ((v - lo) / (hi - lo)) * (H - 4) - 2).toFixed(1)}`);
    prev = s.t;
  }
  return (
    <svg className="lane" width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      {bands.map((b) => <rect key={b.from} x={x(b.from)} width={Math.max(2, x(b.to) - x(b.from))} y="0" height={H} fill="var(--orange)" opacity="0.16" />)}
      {segs.filter((s) => s.length).map((s, i) => (
        <g key={i}>
          <polygon points={`${s[0].split(',')[0]},${H} ${s.join(' ')} ${s[s.length - 1].split(',')[0]},${H}`} fill={color} opacity="0.12" />
          <polyline points={s.join(' ')} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        </g>
      ))}
      {cursor !== undefined && <line x1={x(cursor)} x2={x(cursor)} y1="0" y2={H} stroke="var(--ink-2)" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
}

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayOf = (t: number) => {
  const d = new Date(t), n = new Date();
  const y = new Date(n);
  y.setDate(n.getDate() - 1);
  return d.toDateString() === n.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};
const lasted = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

/** One plain sentence: what happened and which app was behind it. */
function explain(m: SlowMoment): string {
  const top = m.apps[0];
  const heavy = [...m.apps].sort((a, b) => b.peakMemMB - a.peakMemMB)[0];
  if (m.reasons.includes('cpu')) return top ? `${top.name} used ${top.avgCpu.toFixed(0)}% of the CPU on average` : 'The CPU was busy; no app list was recorded';
  if (m.reasons.includes('memory')) return heavy ? `Memory was nearly full. Of the busiest apps, ${heavy.name} held the most (${fmtBytes(heavy.peakMemMB * 2 ** 20)})` : 'Memory was nearly full';
  return `The CPU reached ${m.peakTemp?.toFixed(0)} °C${top ? ` while ${top.name} was busiest` : ''}`;
}

export default function HistoryPage() {
  const [range, setRange] = useState<RangeKey>('1h');
  // A fixed window in the past; undefined follows the present.
  const [win, setWin] = useState<{ from: number; to: number }>();
  const [open, setOpen] = useState<number>();
  const { data: d, error, refresh } = useSnapshot<HistorySnapshot>(meta.id, win ? 0 : meta.refreshMs, { range, ...win });
  const [settings] = useSettings();
  const { run, pending, result } = useAction(meta.id);
  const [shown, setShown] = useState<string[]>(['cpu.load', 'cpu.temp', 'mem.used', 'gpu.load', 'gpu.temp']);
  const [cursor, setCursor] = useState<number>();

  if (error && !d) return <Empty title="Could not read history">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const at = cursor !== undefined ? d.samples[cursor] : undefined;
  const span = d.to - d.from;
  // Apps are listed every 15 s, so look at the nearest sample that has them.
  const topAt = cursor !== undefined ? [0, -1, 1, -2, 2, -3, 3].map((o) => d.samples[cursor + o]?.top).find(Boolean) : undefined;
  const live = () => { setWin(undefined); setOpen(undefined); };
  const shift = (dir: -1 | 1) => {
    const size = win ? win.to - win.from : RANGES[range];
    const to = (win?.to ?? Date.now()) + dir * size * 0.5;
    if (to >= Date.now()) return live();
    setWin({ from: to - size, to });
  };
  const show = (m: SlowMoment) => {
    const pad = Math.max(120_000, (m.to - m.from) * 0.5);
    setOpen(m.from);
    setCursor(undefined);
    setWin({ from: m.from - pad, to: Math.min(Date.now(), m.to + pad) });
  };

  return (
    <Page crumb="System" title="Performance History" demo={settings.demoTelemetry}
      chips={<><span className="sub">Stored on this computer · {d.retentionDays}-day retention · {fmtBytes(d.storageBytes)}</span><Chip tone="green"><span className="dot" /> Recording every 5 s</Chip></>}
      actions={<>
        <Segmented label="Range" value={range} onChange={(r) => { setRange(r); live(); }} options={(Object.keys(RANGES) as RangeKey[]).map((k) => ({ value: k, label: k }))} />
        <button className="btn" disabled={!!pending} onClick={async () => { await run('snapshot', {}); refresh(); }}>Snapshot</button>
        <button className="btn" disabled={!!pending} onClick={() => run('exportCsv', { range, ...win })}>Export</button>
      </>}>
      <Card style={{ marginBottom: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="label">When was it slow?</span>
          <span className="sub">{d.slowSpan === '7d' ? 'Last 7 days' : 'Last 24 hours'} · CPU, memory or heat at the limit for 10 seconds or more</span>
        </div>
        {d.slow.length ? (
          <div style={{ marginTop: 8, maxHeight: 232, overflowY: 'auto' }}>
            {d.slow.map((m) => (
              <button key={m.from} onClick={() => (open === m.from ? live() : show(m))} aria-pressed={open === m.from}
                style={{ all: 'unset', boxSizing: 'border-box', cursor: 'pointer', width: '100%', display: 'grid', gridTemplateColumns: '190px 70px 1fr auto', gap: 12, alignItems: 'center', padding: '9px 10px', borderRadius: 8, borderBottom: '1px solid var(--line)', background: open === m.from ? 'var(--cyan-soft)' : undefined }}>
                <span className="mono" style={{ fontSize: 12.5 }}>{dayOf(m.from)} {time(m.from)}</span>
                <span className="mono sub">{lasted(m.to - m.from)}</span>
                <span style={{ fontSize: 13 }}>{explain(m)}</span>
                <span className="row" style={{ gap: 5 }}>{m.reasons.map((r) => <Chip key={r} tone="orange">{REASON_LABEL[r]}{r === 'cpu' && m.peakCpu ? ` ${m.peakCpu.toFixed(0)}%` : r === 'memory' && m.peakMem ? ` ${m.peakMem.toFixed(0)}%` : r === 'heat' && m.peakTemp ? ` ${m.peakTemp.toFixed(0)} °C` : ''}</Chip>)}</span>
              </button>
            ))}
          </div>
        ) : <div className="sub" style={{ marginTop: 8 }}>No slow moments found. Mantis can only see the times it was running.</div>}
      </Card>

      <div className="row" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        {METRICS.map((m) => (
          <button key={m.id} className={`chip ${shown.includes(m.id) ? 'cyan' : 'muted'}`} style={{ cursor: 'pointer', background: 'none' }} aria-pressed={shown.includes(m.id)}
            onClick={() => setShown((s) => (s.includes(m.id) ? s.filter((x) => x !== m.id) : [...s, m.id]))}>
            <span className="dot" style={{ color: m.color }} />{m.label}
          </button>
        ))}
      </div>

      {!d.samples.length ? <Empty title="No history in this range yet" icon="history" steps={['Mantis records a sample every 5 seconds while it is open.', 'Pick a shorter range, or come back in a few minutes.', 'Press Snapshot before and after a change to compare them.']} actions={<button className="btn" onClick={() => { setRange('5m'); live(); }}>Show last 5 minutes</button>} /> : (
        <Card>
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
            <span className="row" style={{ gap: 6 }}>
              <button className="btn" style={{ padding: '3px 10px' }} aria-label="Earlier" title="Earlier" onClick={() => shift(-1)}>←</button>
              <button className="btn" style={{ padding: '3px 10px' }} aria-label="Later" title="Later" disabled={!win} onClick={() => shift(1)}>→</button>
              {win && <button className="btn" style={{ padding: '3px 10px' }} onClick={live}>Back to now</button>}
              <span className="sub" style={{ marginLeft: 6 }}>{at && topAt ? <>Busiest: {topAt.slice(0, 3).map((a) => `${a.n} ${a.c.toFixed(0)}%`).join(' · ')}</> : 'Hover to see every reading and the busiest apps at that moment'}</span>
            </span>
            <span className="mono sub">{at ? new Date(at.t).toLocaleString() : `${new Date(d.from).toLocaleString()} → ${win ? new Date(d.to).toLocaleString() : 'now'}`}</span>
          </div>
          <div onMouseLeave={() => setCursor(undefined)} onMouseMove={(e: { currentTarget: { getBoundingClientRect(): { left: number; width: number } }; clientX: number }) => {
            const r = e.currentTarget.getBoundingClientRect();
            const lanes = r.width - 170;
            const x = e.clientX - r.left - 170;
            if (x < 0) return setCursor(undefined);
            const t = d.from + (x / lanes) * span;
            let best = 0;
            d.samples.forEach((s, i) => { if (Math.abs(s.t - t) < Math.abs(d.samples[best].t - t)) best = i; });
            setCursor(Math.abs(d.samples[best].t - t) < span / 20 ? best : undefined);
          }}>
            {METRICS.filter((m) => shown.includes(m.id)).map((m) => (
              <div key={m.id} style={{ display: 'grid', gridTemplateColumns: '170px 1fr', alignItems: 'center', borderBottom: '1px solid var(--line)', padding: '4px 0' }}>
                <div><div style={{ fontSize: 12 }}>{m.label}</div><div className="mono" style={{ color: m.color, fontSize: 12 }}>{at ? (at.v[m.id] !== undefined ? `${at.v[m.id].toFixed(1)} ${m.unit}` : DASH) : ''}</div></div>
                <Lane samples={d.samples} metric={m.id} from={d.from} to={d.to} color={m.color} cursor={at?.t} bands={d.slow.filter((b) => b.to > d.from && b.from < d.to)} />
              </div>
            ))}
            <div style={{ display: 'grid', gridTemplateColumns: '170px 1fr', alignItems: 'center', paddingTop: 8 }}>
              <span className="sub">Events</span>
              <div style={{ position: 'relative', height: 24 }}>
                {d.events.map((e, i) => (
                  <span key={i} className="chip orange" title={new Date(e.t).toLocaleString()} style={{ position: 'absolute', left: `${((e.t - d.from) / (d.to - d.from)) * 100}%`, transform: 'translateX(-50%)', fontSize: 10, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.label}</span>
                ))}
              </div>
            </div>
          </div>
        </Card>
      )}

      <div className="section-title">Before / after <span className="sub">{d.compareLabel}</span></div>
      <Card>
        <table className="table">
          <thead><tr><th>Metric</th><th>Before</th><th>After</th><th>Change</th></tr></thead>
          <tbody>{d.compare.map((c) => {
            const m = METRICS.find((x) => x.id === c.metric)!;
            const diff = c.before !== undefined && c.after !== undefined ? c.after - c.before : undefined;
            const good = diff !== undefined && (m.unit === '°C' ? diff < 0 : undefined);
            return (
              <tr key={c.metric}><td>{m.label}</td>
                <td className="mono">{c.before !== undefined ? `${c.before.toFixed(1)} ${m.unit}` : DASH}</td>
                <td className="mono">{c.after !== undefined ? `${c.after.toFixed(1)} ${m.unit}` : DASH}</td>
                <td className="mono" style={{ color: good === true ? 'var(--green)' : good === false && diff !== 0 ? 'var(--orange)' : undefined }}>{diff !== undefined ? `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} ${m.unit}` : DASH}</td></tr>
            );
          })}</tbody>
        </table>
        {!d.compare.length && <div className="sub" style={{ padding: 10 }}>Not enough samples to compare yet.</div>}
      </Card>
      <Toast message={result?.message} ok={result?.ok} />
    </Page>
  );
}
