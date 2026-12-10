import { useState } from 'react';
import { DASH, fmtBytes, fmtDuration, valueOf } from '@mantis/core';
import { Card, Chip, Empty, Kpi, Page, PageSkeleton, Segmented, Toast, useAction, useSeries, useSettings, useSnapshot } from '@mantis/ui';
import type { StartupSnapshot } from '../be';
import { meta } from '../meta';

const OS_BTN = { macos: 'Open Login Items', windows: 'Open Startup settings', linux: 'Open autostart folder' } as const;
const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms.toFixed(0)} ms`);

export default function StartupPage() {
  const { data: d, error } = useSnapshot<StartupSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const { run, result } = useAction(meta.id);
  const running = useSeries(d?.totals.running, 60, d);
  const mem = useSeries(d?.totals.running ? d.totals.memBytes : undefined, 60, d);
  const heavy = useSeries(d?.rows.reduce<number | undefined>((m, r) => (r.running && r.running.memBytes > (m ?? 0) ? r.running.memBytes : m), undefined), 60, d);
  const [show, setShow] = useState<'all' | 'user' | 'computer' | 'off'>('all');

  if (error && !d) return <Empty title="Could not read startup apps">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const rows = d.rows
    .filter((r) => (show === 'all' ? true : show === 'off' ? valueOf(r.enabled) === false : r.scope === show))
    // Heaviest first: that is what you would turn off first.
    .sort((a, b) => (b.running?.memBytes ?? -1) - (a.running?.memBytes ?? -1) || a.name.localeCompare(b.name));
  const timed = d.rows.some((r) => r.startMs.state === 'ok');
  const heaviest = [...d.rows].filter((r) => r.running).sort((a, b) => b.running!.memBytes - a.running!.memBytes)[0];

  return (
    <Page crumb="Processes" title="Startup apps" demo={settings.demoTelemetry}
      chips={<span className="sub">What starts by itself with your computer · Mantis only lists it</span>}
      actions={<button className="btn primary" onClick={() => run('openSettings')}>{OS_BTN[d.os]}</button>}>
      <div className="kpis">
        <Kpi label="Start with the computer" value={String(d.totals.on)} sub={d.totals.off ? `${d.totals.off} more turned off` : 'None turned off'} />
        <Kpi label="Running now" series={d.totals.running ? running : undefined} value={String(d.totals.running)} sub="Matched to a running program" />
        <Kpi label="Memory they use" series={mem} value={d.totals.running ? fmtBytes(d.totals.memBytes) : DASH} sub="Right now" />
        <Kpi label="Heaviest" series={heavy} value={heaviest?.name ?? DASH} sub={heaviest ? fmtBytes(heaviest.running!.memBytes) : 'Nothing matched'} />
        <Kpi label="Computer on for" value={fmtDuration(d.uptimeSec)} />
      </div>
      <Card className="fill" style={{ marginTop: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap' }}>
          <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: `All (${d.rows.length})` }, { value: 'user', label: 'Only for you' }, { value: 'computer', label: 'Whole computer' }, { value: 'off', label: 'Turned off' }]} />
          <span className="sub">Heaviest first</span>
        </div>
        {rows.length ? (
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead><tr><th>Name</th><th>State</th><th>Memory now</th><th>CPU now</th>{timed && <th>Start time</th>}<th>Type</th><th>Program</th><th /></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b></td>
                  <td>{valueOf(r.enabled) === false ? <Chip>Off</Chip> : <Chip tone="green">On</Chip>}</td>
                  <td className="mono">{r.running ? fmtBytes(r.running.memBytes) : DASH}</td>
                  <td className="mono">{r.running ? `${r.running.cpuPct.toFixed(1)}%` : DASH}</td>
                  {timed && <td className="mono" title={r.startMs.state !== 'ok' ? r.startMs.reason : undefined}>{r.startMs.state === 'ok' ? fmtMs(r.startMs.value) : DASH}</td>}
                  <td className="sub">{r.source}</td>
                  <td className="sub mono" title={r.path} style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.path ?? DASH}</td>
                  <td>{/^(\/|[A-Z]:\\)/i.test(r.location) && !settings.demoTelemetry && <button className="btn" style={{ padding: '2px 8px' }} onClick={() => run('reveal', { id: r.id })}>Show file</button>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <div className="sub" style={{ padding: 16 }}>{d.rows.length ? 'Nothing matches this filter.' : 'Nothing was found that starts by itself.'}</div>}
      </Card>
      {(d.notes.length > 0 || !timed) && (
        <Card style={{ marginTop: 12 }}>
          <div className="label">Good to know</div>
          {d.notes.map((n) => <div key={n} className="sub" style={{ marginTop: 6 }}>{n}</div>)}
          {!timed && <div className="sub" style={{ marginTop: 6 }}>Your system does not tell apps how many seconds each item adds to startup, so Mantis shows what each one uses now instead.</div>}
        </Card>
      )}
      <Toast message={result?.message || undefined} ok={result?.ok} />
    </Page>
  );
}
