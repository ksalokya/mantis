import { useRef, useState } from 'react';
import { DASH } from '@mantis/core';
import { Card, Chip, Empty, Icon, Kpi, Page, PageSkeleton, Spinner, Toast, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { BenchKind, BenchSnapshot } from '../be';
import { meta } from '../meta';
import { runGpuBenchmark } from './gpu';

const TESTS: { kind: BenchKind; title: string; about: string; unit: string; mins: string }[] = [
  { kind: 'cpu', title: 'CPU benchmark', about: 'All cores, integer and floating-point math.', unit: 'points', mins: '30 s' },
  { kind: 'memory', title: 'Memory benchmark', about: 'Copy bandwidth with large buffers.', unit: 'GB/s', mins: '15 s' },
  { kind: 'gpu', title: 'GPU benchmark', about: 'Ray-marched 3D scene at 1280×720.', unit: 'points', mins: '20 s' },
  { kind: 'storage', title: 'Storage benchmark', about: 'Sequential write and read of a temp file.', unit: 'MB/s', mins: '20 s' },
];

export default function BenchmarksPage() {
  const { data: d, error, refresh } = useSnapshot<BenchSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const { run, pending, result } = useAction(meta.id);
  const [gpuLive, setGpuLive] = useState<{ elapsed: number; fps: number }>();
  const stopGpu = useRef<string | undefined>(undefined);
  const latest = useRef(d);
  latest.current = d;

  if (error && !d) return <Empty title="Benchmarks unavailable">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const busy = !!d.running || !!gpuLive || !!pending;
  const last = (k: BenchKind) => d.results.find((r) => r.kind === k);

  const start = async (kind: BenchKind) => {
    if (kind !== 'gpu') {
      setTimeout(refresh, 300);
      await run('start', { kind });
      return refresh();
    }
    const ok = await run('gpu', { kind });
    if (!ok.ok) return;
    stopGpu.current = undefined;
    try {
      const r = await runGpuBenchmark(20, () => {
        const g = latest.current?.running?.gpuTempC;
        if (!stopGpu.current && g !== undefined && g >= settings.thresholds.gpuTempC) stopGpu.current = `Stopped at the safe limit (${g.toFixed(0)} °C)`;
        return stopGpu.current;
      }, (elapsed, fps) => setGpuLive({ elapsed, fps }));
      await run('recordGpu', r);
    } catch (e) {
      await run('recordGpu', { score: 0, seconds: 0, stoppedEarly: e instanceof Error ? e.message : String(e) });
    } finally {
      setGpuLive(undefined);
      refresh();
    }
  };

  const live = d.running ?? (gpuLive ? { kind: 'gpu' as const, startedAt: Date.now() - gpuLive.elapsed * 1000, seconds: 20, cpuPct: 0 } : undefined);
  const elapsed = live ? (gpuLive ? gpuLive.elapsed : (Date.now() - live.startedAt) / 1000) : 0;

  return (
    <Page crumb="Settings" title="Benchmarks" width="read" demo={settings.demoTelemetry}
      chips={<><span className="sub">Never runs on its own · stops at {d.tempLimitC} °C</span><Chip tone="green"><span className="dot" /> Ready</Chip></>}>
      <div className="cards">
        {TESTS.map((t) => {
          const r = last(t.kind);
          return (
            <Card key={t.kind}>
              <div className="row" style={{ justifyContent: 'space-between' }}><b>{t.title}</b><span className="sub">{t.mins}</span></div>
              <div className="sub">{t.about}</div>
              <div className="mono big" style={{ marginTop: 10, color: 'var(--cyan)' }}>{r ? r.score.toLocaleString() : DASH}<span className="sub"> {r ? `${t.unit} · last score` : 'not run yet'}</span></div>
              <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 10 }} disabled={busy} onClick={() => start(t.kind)}>Start {t.title.split(' ')[0]} benchmark…</button>
            </Card>
          );
        })}
      </div>

      {live && (
        <Card style={{ marginTop: 14 }} className="on">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="row"><Spinner /><b>Running: {live.kind.toUpperCase()} benchmark · {Math.floor(elapsed)} of {live.seconds} s</b></div>
            <button className="btn danger" onClick={() => (live.kind === 'gpu' ? (stopGpu.current = 'Stopped by you') : run('stop'))}>Stop now</button>
          </div>
          <div className="bar" style={{ marginTop: 12 }}><i style={{ width: `${Math.min(100, (elapsed / live.seconds) * 100)}%` }} /></div>
          <div className="kpis" style={{ marginTop: 12 }}>
            <Kpi label="CPU load" value={live.kind === 'gpu' ? DASH : `${live.cpuPct.toFixed(0)}%`} />
            <Kpi label="CPU temp" value={d.running?.tempC !== undefined ? `${d.running.tempC.toFixed(0)} °C` : DASH} sub={`Stops at ${d.tempLimitC} °C`} />
            <Kpi label="GPU temp" value={d.running?.gpuTempC !== undefined ? `${d.running.gpuTempC.toFixed(0)} °C` : DASH} />
            <Kpi label="Frames" value={gpuLive ? `${gpuLive.fps.toFixed(0)} fps` : DASH} />
          </div>
        </Card>
      )}

      <div className="split fill" style={{ marginTop: 14, gridTemplateColumns: 'minmax(0, 1fr) 340px', alignItems: 'stretch' }}>
        <Card style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="label" style={{ margin: 0 }}>History</div>
            <span className="sub">{d.fromHistory ? `includes ${d.fromHistory} earlier ${d.fromHistory === 1 ? 'run' : 'runs'} from Performance History` : 'each result is also marked in Performance History'}</span>
          </div>
          {d.results.length === 0 ? (
            <div style={{ flex: 1, display: 'grid', placeContent: 'center', padding: '26px 8px', textAlign: 'center' }}>
              <div style={{ margin: '0 auto 12px', width: 56, height: 56, borderRadius: 16, display: 'grid', placeItems: 'center', background: 'var(--panel-2)', color: 'var(--cyan)' }}><Icon name="gauge" size={28} /></div>
              <div style={{ fontSize: 15, fontWeight: 600 }}>No results yet</div>
              <div className="sub" style={{ marginTop: 6, maxWidth: 420, marginInline: 'auto' }}>Run a test above to get a baseline. Run it again after a driver update, a cleanup or new hardware, and compare the scores here.</div>
            </div>
          ) : (
            <table className="table" style={{ marginTop: 8 }}>
              <thead><tr><th>Date</th><th>Test</th><th>Score</th><th>Duration</th><th>Peak temp</th><th>vs best</th><th>Note</th></tr></thead>
              <tbody>{d.results.slice(0, 30).map((r, i) => {
                const best = d.best[r.kind] ?? r.score;
                const diff = best ? ((r.score - best) / best) * 100 : 0;
                return (
                  <tr key={i}><td className="mono">{new Date(r.at).toLocaleString()}</td><td>{r.kind.toUpperCase()}</td><td className="mono">{r.score.toLocaleString()} {r.unit}</td><td className="mono">{r.seconds} s</td>
                    <td className="mono">{r.peakTempC !== undefined ? `${r.peakTempC.toFixed(0)} °C` : DASH}</td>
                    <td className="mono" style={{ color: diff >= 0 ? 'var(--green)' : 'var(--orange)' }}>{diff >= 0 ? 'best' : `${diff.toFixed(0)}%`}</td><td className="sub">{r.stoppedEarly ?? ''}</td></tr>
                );
              })}</tbody>
            </table>
          )}
          <div className="sub" style={{ marginTop: 'auto', paddingTop: 12 }}>Storage reads may be served from the OS cache, so treat the storage score as a comparison between your own runs.</div>
        </Card>

        <div className="spread" style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          <Card>
            <div className="label">This computer</div>
            {([['cpu', 'Processor', d.machine.cpu], ['cpu', 'Cores', d.machine.cores], ['memory', 'Memory', d.machine.memory], ['gpu', 'Graphics', d.machine.gpu], ['storage', 'System drive', d.machine.disk]] as const).map(([icon, k, v]) => (
              <div key={k} className="row" style={{ gap: 10, padding: '7px 0', borderTop: '1px solid var(--line)' }}>
                <Icon name={icon} size={16} />
                <span className="sub" style={{ width: 92, flex: 'none' }}>{k}</span>
                <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={v}>{v}</span>
              </div>
            ))}
          </Card>
          <Card>
            <div className="label">For a fair score</div>
            {['Plug in the charger: on battery most laptops slow down.', 'Close games, video calls and big downloads first.', 'Let the computer cool for a minute between runs.', 'Compare scores on this computer only: other machines use different parts.'].map((t, i) => (
              <div key={i} className="row" style={{ gap: 10, alignItems: 'flex-start', padding: '6px 0' }}>
                <span className="mono" style={{ color: 'var(--cyan)', width: 16, flex: 'none' }}>{i + 1}</span><span className="sub">{t}</span>
              </div>
            ))}
          </Card>
        </div>
      </div>
      <Toast message={result?.message} ok={result?.ok} />
    </Page>
  );
}
