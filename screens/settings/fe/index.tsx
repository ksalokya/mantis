import { useEffect, useState, type ReactNode } from 'react';
import { ISSUES_URL, RELEASE_CHANNEL, RELEASES_URL, REPO_URL, type Settings, type Thresholds } from '@mantis/core';
import { Card, Chip, Empty, Logo, Page, PageSkeleton, Segmented, Toast, navigate, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { SettingsSnapshot } from '../be';
import { PROVIDERS, meta } from '../meta';

type Section = 'general' | 'monitoring' | 'alerts' | 'admin' | 'privacy' | 'assistant' | 'providers' | 'about';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'general', label: 'General' }, { id: 'monitoring', label: 'Monitoring' }, { id: 'alerts', label: 'Alerts & thresholds' }, { id: 'admin', label: 'Admin access' },
  { id: 'privacy', label: 'Privacy' }, { id: 'assistant', label: 'AI assistant' }, { id: 'providers', label: 'Data providers' }, { id: 'about', label: 'About' },
];
const OS_NAME = { windows: 'Windows', macos: 'macOS', linux: 'Linux' } as const;
const ADMIN_STATE = { off: 'Off', starting: 'Waiting for password', running: 'Running', denied: 'Password prompt cancelled', stopped: 'Stopped', error: 'Could not start' } as const;
const ADMIN_TOOLS = { macos: 'powermetrics', linux: 'smartctl, dmidecode, RAPL counters', windows: 'storage reliability counters' } as const;
const PROVIDER_NAMES = { builtin: 'Built-in', local: 'Ollama (local model)' } as const;

function Row({ title, sub, children }: { title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="row" style={{ justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--line)', gap: 16 }}>
      <div><div>{title}</div>{sub && <div className="sub">{sub}</div>}</div>
      <div className="row">{children}</div>
    </div>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      style={{ width: 40, height: 22, borderRadius: 99, border: 0, cursor: 'pointer', background: on ? 'var(--cyan)' : 'var(--line-strong)', position: 'relative' }}>
      <span style={{ position: 'absolute', top: 3, left: on ? 21 : 3, width: 16, height: 16, borderRadius: 99, background: '#fff', transition: 'left .15s' }} />
    </button>
  );
}

function Num({ value, onChange, min, max, unit }: { value: number; onChange: (v: number) => void; min: number; max: number; unit: string }) {
  return (
    <span className="row">
      <input type="number" value={value} min={min} max={max} aria-label={unit} onChange={(e: { target: { value: string } }) => { const v = Number(e.target.value); if (v >= min && v <= max) onChange(v); }}
        className="mono" style={{ width: 70, background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: 7, padding: '4px 8px', color: 'var(--ink)' }} />
      <span className="sub">{unit}</span>
    </span>
  );
}

export default function SettingsPage() {
  const { data: d, error } = useSnapshot<SettingsSnapshot>(meta.id, 0);
  const [s, set] = useSettings();
  const { run, result, pending } = useAction(meta.id);
  // Poll the admin helper's status while it is starting or running.
  const adminLive = s.elevated.enabled || d?.elevated?.state === 'starting';
  const live = useSnapshot<SettingsSnapshot>(meta.id, adminLive ? 2000 : 0, { part: 'elevated' });
  const el = (adminLive ? live.data?.elevated : undefined) ?? d?.elevated;
  const jump = (id: Section) => document.getElementById(`set-${id}`)?.scrollIntoView({ block: 'start' });
  // Other screens can open a section directly, e.g. "What this computer can read" opens Data providers.
  useEffect(() => {
    if (!d) return;
    const want = sessionStorage.getItem('mantis:settings-section') as Section | null;
    sessionStorage.removeItem('mantis:settings-section');
    if (want && SECTIONS.some((x) => x.id === want)) requestAnimationFrame(() => jump(want));
  }, [!d]);
  const [provOs, setProvOs] = useState<keyof typeof PROVIDERS>('windows');
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    if (d) setProvOs(d.os.os);
  }, [d]);
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);

  if (error && !d) return <Empty title="Could not load settings">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const th = (k: keyof Thresholds) => (v: number) => set({ thresholds: { ...s.thresholds, [k]: v } });
  const autoScale = size.w >= 1100 ? 100 : size.w >= 900 ? 90 : 80;
  const osName = OS_NAME[d.os.os];
  const appearance = d.os.appearance ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  const body: Record<Section, ReactNode> = {
    general: (
      <>
        <div className="label">Appearance</div>
        <Row title="Theme" sub={`Auto follows ${osName}. ${osName} is set to ${appearance} right now.`}>
          <Segmented label="Theme" value={s.theme} onChange={(theme) => set({ theme })} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'auto', label: 'Auto' }]} />
        </Row>
        <Row title="Accent color">
          {(['cyan', 'blue', 'green', 'orange', 'purple'] as Settings['accent'][]).map((a) => (
            <button key={a} aria-label={a} aria-pressed={s.accent === a} onClick={() => set({ accent: a })} style={{ width: 22, height: 22, borderRadius: 99, cursor: 'pointer', background: `var(--${a})`, border: s.accent === a ? '2px solid var(--ink)' : '2px solid transparent' }} />
          ))}
        </Row>
        <Row title="Interface size" sub={`Fits the window: full on 14-inch and larger, smaller below. Now: ${size.w} × ${size.h} → ${autoScale}%`}>
          <Segmented label="Interface size" value={String(s.interfaceSize)} onChange={(v) => set({ interfaceSize: v === 'auto' ? 'auto' : (Number(v) as 100 | 90 | 80) })} options={[{ value: 'auto', label: 'Auto' }, { value: '100', label: '100%' }, { value: '90', label: '90%' }, { value: '80', label: '80%' }]} />
        </Row>
        <Row title="Sidebar" sub="Full labels on wide screens, icons only below 1366 px">
          <Segmented label="Sidebar" value={s.sidebar} onChange={(sidebar) => set({ sidebar })} options={[{ value: 'auto', label: 'Auto' }, { value: 'expanded', label: 'Expanded' }, { value: 'icons', label: 'Icons only' }]} />
        </Row>
        <Card style={{ margin: '10px 0', padding: 10 }}><span className="sub"><b style={{ color: 'var(--green)' }}>Detected</b> {d.os.release} · {d.os.arch} · appearance {appearance}</span></Card>
        <Row title="Follow high-contrast mode" sub="Stronger borders and text when the OS asks for it"><Toggle label="High contrast" on={s.followHighContrast} onChange={(v) => set({ followHighContrast: v })} /></Row>
      </>
    ),
    monitoring: (
      <>
        <Row title="Refresh interval" sub="How often screens update"><Segmented label="Refresh" value={String(s.refreshMs)} onChange={(v) => set({ refreshMs: Number(v) })} options={[{ value: '500', label: '0.5 s' }, { value: '1000', label: '1 s' }, { value: '2000', label: '2 s' }, { value: '5000', label: '5 s' }]} /></Row>
        <Row title="History retention" sub="Older samples are deleted"><Num value={s.historyDays} onChange={(historyDays) => set({ historyDays })} min={1} max={90} unit="days" /></Row>
        <Row title={`Start with ${osName}`} sub="Opens minimized"><Toggle label="Start with OS" on={s.startWithOs} onChange={(v) => set({ startWithOs: v })} /></Row>
        <Row title={d.os.os === 'macos' ? 'Keep in menu bar when closed' : 'Minimize to tray'}><Toggle label="Minimize to tray" on={s.minimizeToTray} onChange={(v) => set({ minimizeToTray: v })} /></Row>
        {d.os.os === 'macos' && <Row title="Numbers in the menu bar" sub="CPU and memory next to the Mantis icon"><Toggle label="Numbers in the menu bar" on={s.menuBarText} onChange={(v) => set({ menuBarText: v })} /></Row>}
        <Row title="Desktop notifications" sub="Warnings, critical alerts and your own rules"><Toggle label="Notifications" on={s.notifications} onChange={(v) => set({ notifications: v })} /></Row>
        <Row title="Demo telemetry" sub="Simulated readings, clearly labelled. Use for screenshots or machines without sensors."><Toggle label="Demo telemetry" on={s.demoTelemetry} onChange={(v) => set({ demoTelemetry: v })} /></Row>
      </>
    ),
    alerts: (
      <>
        <Row title="CPU usage" sub="Sustained for 60 s"><Num value={s.thresholds.cpuPct} onChange={th('cpuPct')} min={50} max={100} unit="%" /></Row>
        <Row title="CPU temperature"><Num value={s.thresholds.cpuTempC} onChange={th('cpuTempC')} min={60} max={105} unit="°C" /></Row>
        <Row title="Memory usage"><Num value={s.thresholds.memPct} onChange={th('memPct')} min={50} max={99} unit="%" /></Row>
        <Row title="GPU temperature"><Num value={s.thresholds.gpuTempC} onChange={th('gpuTempC')} min={60} max={105} unit="°C" /></Row>
        <Row title="Fan below expected" sub="Share of the speed its setting asks for"><Num value={s.thresholds.fanBelowCurvePct} onChange={th('fanBelowCurvePct')} min={40} max={95} unit="%" /></Row>
        <Row title="Disk free space"><Num value={s.thresholds.diskFreePct} onChange={th('diskFreePct')} min={1} max={50} unit="%" /></Row>
        <Row title="Your own rules" sub="For example: CPU above 90% for 2 minutes"><button className="btn" onClick={() => navigate('diagnostics')}>{s.alertRules.length ? `${s.alertRules.length} rule${s.alertRules.length > 1 ? 's' : ''} →` : 'Add a rule →'}</button></Row>
        <Row title="Battery health"><Num value={s.thresholds.batteryHealthPct} onChange={th('batteryHealthPct')} min={40} max={95} unit="%" /></Row>
      </>
    ),
    admin: !el ? (
      <div className="sub">Admin access is only available in the desktop app.</div>
    ) : (
      <>
        <Row title="Allow admin access" sub={`Some readings are locked by ${osName} to admin users. When this is on, Mantis asks for your password once each time it starts.`}>
          <Toggle label="Allow admin access" on={s.elevated.enabled} onChange={(v) => set({ elevated: { enabled: v } })} />
        </Row>
        <div className="row" style={{ justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--line)', gap: 12 }}>
          <div>
            <div className="row" style={{ gap: 8 }}>
              <Chip tone={el.state === 'running' ? 'green' : el.state === 'starting' ? 'blue' : el.state === 'off' ? undefined : 'orange'}><span className="dot" /> {ADMIN_STATE[el.state]}</Chip>
            </div>
            <div className="sub" style={{ marginTop: 6 }}>{el.detail}</div>
          </div>
          {(el.state === 'denied' || el.state === 'error' || el.state === 'stopped') && <button className="btn" disabled={pending === 'elevatedRetry'} onClick={() => run('elevatedRetry')}>Try again</button>}
        </div>
        <div className="label" style={{ marginTop: 12 }}>{el.state === 'running' ? 'Reading now' : `What it adds on ${osName}`}</div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {(el.state === 'running' && el.provides.length ? el.provides : el.adds).map((x) => <Chip key={x} tone={el.state === 'running' ? 'green' : undefined}>{x}</Chip>)}
        </div>
        {el.notes.length > 0 && <div className="sub" style={{ marginTop: 10, color: 'var(--orange)' }}>{el.notes.join(' · ')}</div>}
        <Card style={{ marginTop: 12, padding: 12 }}><span className="sub">{osName} shows its own password prompt — Mantis never sees your password. The helper only runs a fixed list of read-only tools ({ADMIN_TOOLS[d.os.os]}), changes nothing, and stops when Mantis closes or you turn this off.</span></Card>
      </>
    ),
    privacy: (
      <>
        <Row title="Show serial numbers" sub="Serials, UUIDs and MAC addresses in Hardware and exports"><Toggle label="Show serials" on={s.showSerials} onChange={(v) => set({ showSerials: v })} /></Row>
        <Card style={{ marginTop: 12, padding: 12 }}><span className="sub">Everything Mantis measures stays on this computer. History is stored in your app-data folder. Network latency is measured by pinging your own router only.</span></Card>
      </>
    ),
    assistant: (
      <>
        <Row title="AI provider" sub={s.assistant.provider ? `${PROVIDER_NAMES[s.assistant.provider]} · ${s.assistant.model || 'default model'}` : 'Not set up yet'}><button className="btn" onClick={() => navigate('assistant')}>Configure →</button></Row>
        <Row title="AI assistant" sub="Explains your readings. It never changes anything."><Toggle label="Assistant" on={s.assistant.enabled} onChange={(v) => set({ assistant: { ...s.assistant, enabled: v } })} /></Row>
        <Row title="App names" sub="Lets a model server on another machine name the app that was busy. The built-in assistant and a model on this computer always can, unless you pick Never."><Segmented label="App names" value={s.assistant.shareProcessNames} onChange={(v) => set({ assistant: { ...s.assistant, shareProcessNames: v } })} options={[{ value: 'ask', label: 'Ask' }, { value: 'always', label: 'Always' }, { value: 'never', label: 'Never' }]} /></Row>
      </>
    ),
    providers: (
      <>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="label">Data providers</span>
          <Segmented label="Operating system" value={provOs} onChange={setProvOs} options={(Object.keys(PROVIDERS) as (keyof typeof PROVIDERS)[]).map((o) => ({ value: o, label: OS_NAME[o] }))} />
        </div>
        <table className="table" style={{ marginTop: 10 }}>
          <thead><tr><th>Reading</th><th>Source</th><th>On this computer</th></tr></thead>
          <tbody>{PROVIDERS[provOs].map((p) => {
            const st = provOs === d.os.os ? d.status[p.name] : undefined;
            return (
              <tr key={p.name}><td><span className="dot" style={{ color: st ? (st.state === 'ok' ? 'var(--green)' : st.state === 'none' ? 'var(--faint)' : 'var(--orange)') : 'var(--faint)' }} /> {p.name}</td><td className="mono sub">{p.source}</td>
                <td className="sub">{st ? st.note : `Used on ${OS_NAME[provOs]}`}</td></tr>
            );
          })}</tbody>
        </table>
        <Card style={{ marginTop: 12, padding: 12 }}><span className="sub">Fan control: {d.fanControl.available ? `writable via ${d.fanControl.interface}` : d.fanControl.reason}</span></Card>
      </>
    ),
    about: (
      <>
        <div className="about-hero">
          <Logo size={56} word={false} />
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <span className="display" style={{ fontSize: 24, fontWeight: 700 }}>Mantis</span>
              <Chip tone="green">v{d.version} · {RELEASE_CHANNEL}</Chip>
              <Chip>Latest</Chip>
              <Chip>Free and open source</Chip>
            </div>
            <div className="sub" style={{ marginTop: 6, lineHeight: 1.55, fontSize: 13 }}>
              A system monitor for Windows, macOS and Linux that explains what your computer is doing in plain words. Everything stays on this computer.
            </div>
          </div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <button className="btn primary" onClick={() => window.mantis.openExternal(REPO_URL)}>View on GitHub ↗</button>
          <button className="btn" onClick={() => window.mantis.openExternal(RELEASES_URL)}>Releases ↗</button>
          <button className="btn" onClick={() => window.mantis.openExternal(ISSUES_URL)}>Report a problem ↗</button>
        </div>
        <Row title="Version" sub={`${RELEASE_CHANNEL} release`}><span className="mono">Mantis {d.version} · {RELEASE_CHANNEL.toLowerCase()}</span></Row>
        <Row title="This computer"><span className="mono">{d.os.release} · {d.os.arch}</span></Row>
        <Row title="Readings from" sub="How Mantis reads this computer's hardware"><span className="mono">{d.adapter} adapter</span></Row>
        <Row title="Source code"><span className="mono">{REPO_URL.replace('https://', '')}</span></Row>
        <Row title="Made by"><span>ksalokya</span></Row>
        <Row title="Reset settings" sub="History is kept"><button className="btn danger" onClick={() => run('reset')}>Reset…</button></Row>
      </>
    ),
  };

  return (
    <Page crumb="Settings" title="Preferences" width="form" demo={s.demoTelemetry} chips={<><span className="sub">Saved automatically</span><Chip tone="green"><span className="dot" /> {osName}</Chip></>}>
      {/* Every section on one page. */}
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {SECTIONS.map((x) => (
          <Card key={x.id} id={`set-${x.id}`} style={{ scrollMarginTop: 12 }}>
            {x.id !== 'providers' && <div className="label">{x.label}</div>}
            {body[x.id]}
          </Card>
        ))}
      </div>
      <Toast message={result?.message} ok={result?.ok} />
    </Page>
  );
}
