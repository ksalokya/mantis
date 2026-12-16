import { useState } from 'react';
import { Card, Chip, Empty, Page, PageSkeleton, Rows, Segmented, Toast, navigate, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { Alert, DiagnosticsSnapshot } from '../be';
import { ReportView } from './report';
import { Rules } from './rules';
import { CheckVisual } from './visual';
import { meta } from '../meta';

type Tab = 'active' | 'acknowledged' | 'history' | 'rules' | 'report';
const tone = (s: Alert['severity']) => (s === 'critical' ? 'red' : s === 'warning' ? 'orange' : 'cyan');

function AlertCard({ a, onAck, onDismiss }: { a: Alert; onAck?: () => void; onDismiss?: () => void }) {
  return (
    <Card className={a.severity === 'critical' ? 'crit' : a.severity === 'warning' ? 'alert' : ''}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="row"><Chip tone={tone(a.severity)}>{a.severity.toUpperCase()}</Chip><b>{a.title}</b></div>
        <span className="sub mono">{new Date(a.firstSeen).toLocaleTimeString()} · {a.category}</span>
      </div>
      <div className="cards" style={{ marginTop: 10 }}>
        <div><div className="label">Measured</div><div className="mono" style={{ fontSize: 12 }}>{a.measured}</div></div>
        <div><div className="label">Possible cause</div><div style={{ fontSize: 12 }}>{a.cause}</div></div>
        <div><div className="label">Next step</div><div style={{ fontSize: 12 }}>{a.next}</div></div>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => navigate(a.screen)}>Open {a.category}</button>
        {onAck && !a.acknowledged && <button className="btn" onClick={onAck}>Acknowledge</button>}
        {onDismiss && <button className="btn" onClick={onDismiss}>Dismiss</button>}
      </div>
    </Card>
  );
}

/** From a small laptop window up, the page fills the window. Below that it is a plain list that scrolls. */
const CSS = `
.diag-viz { display: none; }
@media (min-width: 1200px) {
  .m-main:has(.diag-page), .m-main > .page:has(.diag-page), .page-body:has(> .diag-page) { display: flex; flex-direction: column; }
  .m-main:has(.diag-page) > *, .page-body:has(> .diag-page) > * { flex: none; }
  .m-main > .page:has(.diag-page), .page-body:has(> .diag-page), .page-body > .diag-page { flex: 1 0 auto; }
  .diag-page { grid-template-columns: minmax(0, 1fr) 320px !important; }
  .diag-page > .grid { display: flex; flex-direction: column; }
  .diag-page > .grid > .card { flex: none; }
  .diag-page > .grid > .empty { flex: 1; align-content: center; }
  .diag-page > .grid > .diag-checks { flex: 1 0 auto; display: flex; flex-direction: column; }
  .diag-page > .grid > .diag-checks + .empty { flex: none; padding-block: 22px; }
  .diag-tiles { flex: 1; grid-auto-rows: minmax(150px, 1fr); }
  .diag-tiles > .card { display: flex; flex-direction: column; padding: 14px !important; min-width: 0; }
  .diag-value { font-size: 18px !important; }
  .diag-viz { flex: 1 1 0; min-height: 56px; margin-top: 10px; display: flex; flex-direction: column; justify-content: center; }
  .diag-plot { flex: 1; min-height: 0; position: relative; }
  .diag-plot svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  .diag-span { font-size: 11px; text-align: right; margin-top: 3px; }
  .diag-ring { flex: 1; min-height: 0; width: 100%; max-height: 190px; }
  .diag-icon { display: grid; place-items: center; opacity: .45; }
  .diag-limits { align-self: stretch !important; display: flex; flex-direction: column; }
  .diag-limits > div:has(> .rows) { flex: 1; display: grid; }
  .diag-limits .rows { grid-auto-rows: 1fr; align-items: stretch; gap: 0 !important; max-height: 720px; }
  .diag-limits .rows > div > * { display: flex; align-items: center; border-top: 1px solid var(--line); }
  .diag-limits .rows > div > :last-child { justify-content: flex-end; padding-left: 12px; white-space: nowrap; }
}`;

export default function DiagnosticsPage() {
  const { data: d, error, refresh } = useSnapshot<DiagnosticsSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const { run, pending, result } = useAction(meta.id);
  const [tab, setTab] = useState<Tab>('active');

  if (error && !d) return <Empty title="Diagnostics could not run">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const act = async (action: string, id: string) => { await run(action, { id }); refresh(); };
  const list = tab === 'active' ? d.alerts.filter((a) => !a.acknowledged) : tab === 'acknowledged' ? d.alerts.filter((a) => a.acknowledged) : [];
  const t = d.thresholds;

  return (
    <Page crumb="System" title="Diagnostics & Alerts" width="read" demo={settings.demoTelemetry}
      chips={<><span className="sub">{d.alerts.length} active · {d.history.length} resolved this session · last scan {new Date(d.lastScan).toLocaleTimeString()}</span><Chip tone="green"><span className="dot" /> Live</Chip></>}
      actions={<>
        <button className="btn" disabled={!!pending} onClick={() => refresh()}>Scan now</button>
        <button className="btn" onClick={() => setTab('report')}>Health report</button>
      </>}>
      <style>{CSS}</style>
      <div style={{ marginBottom: 12 }}>
        <Segmented label="Show" value={tab} onChange={setTab} options={[{ value: 'active', label: `Active (${d.alerts.filter((a) => !a.acknowledged).length})` }, { value: 'acknowledged', label: 'Acknowledged' }, { value: 'history', label: 'Resolved' }, { value: 'rules', label: `My rules (${d.rules.length})` }, { value: 'report', label: 'Health report' }]} />
      </div>
      {tab === 'rules' ? <Rules d={d} notifications={settings.notifications} refresh={refresh} /> : tab === 'report' ? <ReportView /> : <div className="split side-320 fill diag-page" style={{ gridTemplateColumns: 'minmax(0, 1fr) 300px' }}>
        <div className="grid" style={{ alignContent: 'start' }}>
          {tab !== 'history' && list.map((a) => <AlertCard key={a.id} a={a} onAck={() => act('acknowledge', a.id)} onDismiss={() => act('dismiss', a.id)} />)}
          {tab === 'active' && (
            <Card className="diag-checks">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <span className="label" style={{ margin: 0 }}>What the last scan checked</span>
                <span className="sub">{d.checks.filter((c) => c.ok === true).length} fine · {d.checks.filter((c) => c.ok === false).length} past the limit · {d.checks.filter((c) => c.ok === undefined).length} not reported</span>
              </div>
              <div className="diag-tiles" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10, marginTop: 12 }}>
                {d.checks.map((c) => (
                  <button key={c.label} className="card" onClick={() => navigate(c.screen)} style={{ textAlign: 'left', cursor: 'pointer', padding: 12, font: 'inherit', color: 'inherit' }}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="sub">{c.label}</span>
                      <span className="dot" style={{ color: c.ok === undefined ? 'var(--faint)' : c.ok ? 'var(--green)' : 'var(--orange)' }} />
                    </div>
                    <CheckVisual c={c} now={d.lastScan} />
                    <div className="mono diag-value" style={{ fontSize: 16, marginTop: 6 }}>{c.value}</div>
                    <div className="sub" style={{ fontSize: 11.5, marginTop: 2 }}>{c.ok === undefined ? 'Not checked here' : c.limit ? `Limit ${c.limit}` : c.ok ? 'Fine' : 'Check it'}</div>
                  </button>
                ))}
              </div>
            </Card>
          )}
          {tab !== 'history' && !list.length && <Empty title={tab === 'active' ? 'Nothing needs attention' : 'No acknowledged alerts'}>Alerts appear only after a problem lasts — a one-second spike does not count.</Empty>}
          {tab === 'history' && (d.history.length ? (
            <Card><table className="table"><thead><tr><th>Resolved</th><th>Alert</th><th>Severity</th><th>Lasted</th></tr></thead>
              <tbody>{d.history.map((h, i) => <tr key={i}><td className="mono">{new Date(h.resolvedAt).toLocaleTimeString()}</td><td>{h.title}</td><td>{h.severity}</td><td className="mono">{Math.max(1, Math.round((h.resolvedAt - h.firstSeen) / 60000))} min</td></tr>)}</tbody></table></Card>
          ) : <Empty title="No resolved alerts yet" />)}
        </div>
        <Card className="diag-limits" style={{ alignSelf: 'start' }}>
          <div className="label">Thresholds</div>
          <div style={{ marginTop: 10 }}>
            <Rows rows={[
              ['CPU usage', `> ${t.cpuPct}% for 60 s`], ['CPU temperature', `> ${t.cpuTempC} °C`], ['Memory usage', `> ${t.memPct}%`],
              ['GPU temperature', `> ${t.gpuTempC} °C`], ['Fan below expected', `< ${t.fanBelowCurvePct}% of curve`], ['Disk free space', `< ${t.diskFreePct}%`], ['Battery health', `< ${t.batteryHealthPct}%`],
              ['Desktop notifications', settings.notifications ? 'On · warnings and up' : 'Off'],
            ]} />
          </div>
          <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} onClick={() => navigate('settings')}>Change in Settings</button>
        </Card>
      </div>}
      <Toast message={result?.message} ok={result?.ok} />
    </Page>
  );
}
