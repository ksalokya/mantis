import { useState } from 'react';
import { DASH, fmtDuration, valueOf, type BatteryDay } from '@mantis/core';
import {
  ART, Card, Meter, Checks, Chip, Correlation, Empty, Gauge, Hero, ItemCard, Kpi, Page, PageSkeleton, Rows, Value,
  navigate, useSeries, useSettings, useSnapshot, type Spot,
} from '@mantis/ui';
import type { PowerSnapshot } from '../be';
import { meta } from '../meta';

/** Battery health month by month. The scale starts below the lowest value so slow wear is visible — it is labelled. */
function HealthChart({ months }: { months: BatteryDay[] }) {
  const v = months.map((m) => m.healthPct!);
  const lo = Math.max(0, Math.floor((Math.min(...v) - 5) / 10) * 10);
  const hi = Math.max(100, Math.ceil(Math.max(...v)));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '36px 1fr', gap: 8, marginTop: 12 }}>
      <div className="mono sub" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: 130, textAlign: 'right', fontSize: 10.5 }}><span>{hi}%</span><span>{lo}%</span></div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
        {months.slice(-24).map((m) => (
          <div key={m.d} className="month-bar" style={{ flex: 1, maxWidth: 64, textAlign: 'center' }} title={`${m.d}: ${m.healthPct}%${m.cycles ? `, ${m.cycles} cycles` : ''}`}>
            <div style={{ height: 130, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>
              <span className="mono" style={{ fontSize: 10.5 }}>{m.healthPct!.toFixed(0)}</span>
              <div style={{ height: `${((m.healthPct! - lo) / (hi - lo)) * 105}px`, borderRadius: '5px 5px 0 0', background: 'var(--green)', opacity: 0.8 }} />
            </div>
            <div className="sub" style={{ fontSize: 10.5, marginTop: 4 }}>{new Date(`${m.d}T12:00:00`).toLocaleDateString([], { month: 'short' })}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function PowerPage() {
  const { data: d, error } = useSnapshot<PowerSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const [sel, setSel] = useState('total');
  const p = d?.power;
  const cpu = useSeries(valueOf(p?.cpuPowerW), 60, d);
  const gpu = useSeries(valueOf(p?.gpuPowerW), 60, d);
  const total = useSeries(valueOf(p?.systemDrawW) ?? valueOf(p?.measuredTotalW), 60, d);
  const batt = useSeries(valueOf(p?.battery)?.percent, 60, d);

  if (error && !d) return <Empty title="Could not read power">{error}</Empty>;
  if (!d || !p) return <PageSkeleton />;
  const b = valueOf(p.battery);
  // On battery the whole computer is measured; otherwise only the parts with sensors.
  const whole = p.systemDrawW.state === 'ok' ? p.systemDrawW : p.measuredTotalW;
  const pos = ART.positions.power3d;
  const w = (r: typeof p.cpuPowerW) => (valueOf(r) !== undefined ? `${valueOf(r)!.toFixed(0)} W` : 'no sensor');
  const spots: Spot[] = [
    { id: 'cpu', x: pos.cpu[0], y: pos.cpu[1], label: 'CPU', value: w(p.cpuPowerW), level: valueOf(p.cpuPowerW) !== undefined ? 'normal' : 'none' },
    { id: 'gpu', x: pos.gpu[0], y: pos.gpu[1], label: 'GPU', value: w(p.gpuPowerW), level: valueOf(p.gpuPowerW) !== undefined ? 'busy' : 'none' },
    { id: 'psu', x: pos.psu[0], y: pos.psu[1], label: valueOf(p.onAc) === false ? 'Adapter' : 'Power supply', value: valueOf(p.onAc) === undefined ? 'no telemetry' : valueOf(p.onAc) ? 'on AC' : 'unplugged', level: 'none' },
    { id: 'batt', x: pos.batt[0], y: pos.batt[1], label: 'Battery', value: b ? `${b.percent}%${b.charging ? ' ⚡' : ''}` : 'not present', level: b ? (b.percent < 15 ? 'critical' : 'healthy') : 'none' },
  ];

  return (
    <Page crumb="Monitor" title="Battery & Power" demo={settings.demoTelemetry}
      chips={<><Chip>{b ? 'Laptop' : 'Desktop'} · {valueOf(p.onAc) === false ? 'On battery' : 'AC power'}</Chip><Chip tone="green"><span className="dot" /> Live</Chip></>}>
      <div className="kpis">
        {p.systemDrawW.state === 'ok'
          ? <Kpi label="System draw" series={total} value={`${p.systemDrawW.value.toFixed(1)} W`} sub="Whole computer, from the battery" />
          : <Kpi label="Measured draw" series={total} value={<Value r={p.measuredTotalW} f={(v) => `${v.toFixed(0)} W`} />} sub={p.systemDrawW.state === 'unavailable' ? p.systemDrawW.reason : 'CPU + GPU only'} />}
        <Kpi label="CPU" series={cpu} value={<Value r={p.cpuPowerW} f={(v) => `${v.toFixed(0)} W`} />} />
        <Kpi label="GPU" series={gpu} value={<Value r={p.gpuPowerW} f={(v) => `${v.toFixed(0)} W`} />} tone="busy" />
        <Kpi label="This session" value={d.sessionWh !== undefined ? `${d.sessionWh.toFixed(2)} Wh` : DASH} sub="Measured parts" />
        <Kpi label="Power source" series={batt} value={valueOf(p.onAc) === undefined ? DASH : valueOf(p.onAc) ? 'AC' : 'Battery'} sub={b ? `${b.percent}%` : 'No battery'} />
        <Kpi label="Power plan" value={<Value r={p.plan} f={(v) => v} />} />
      </div>

      <div className="split hero-row" style={{ marginTop: 14 }}>
        <div className="grid hero-pair" style={{ gridTemplateColumns: 'minmax(0,1fr) 240px' }}>
          <Hero src={ART.power} alt="Isometric power supply, board, CPU, GPU and battery with power cables" spots={spots} selected={sel} onSelect={setSel} toolbar={<span className="sub">Only parts with sensors show watts</span>} />
          <Card>
            <div className="label">{sel === 'batt' ? 'Battery' : sel === 'cpu' ? 'CPU power' : sel === 'gpu' ? 'GPU power' : p.systemDrawW.state === 'ok' ? 'Whole computer' : 'Measured total'}</div>
            {sel === 'batt' ? (
              b ? <><Gauge value={b.percent} label={String(b.percent)} sub={b.charging ? '% · charging' : '% · on battery'} color="var(--green)" />
                <Rows rows={[['Health', b.healthPct !== undefined ? `${b.healthPct.toFixed(0)}%` : DASH], ['Cycles', b.cycles !== undefined ? String(b.cycles) : DASH], ['Design', b.designWh ? `${b.designWh.toFixed(0)} Wh` : DASH], ['Full charge', b.fullWh ? `${b.fullWh.toFixed(0)} Wh` : DASH]]} /></>
                : <div className="sub" style={{ marginTop: 10 }}>No battery in this computer.</div>
            ) : (
              <><Gauge value={valueOf(sel === 'cpu' ? p.cpuPowerW : sel === 'gpu' ? p.gpuPowerW : whole)} max={b ? 100 : sel === 'total' ? 800 : 400}
                label={valueOf(sel === 'cpu' ? p.cpuPowerW : sel === 'gpu' ? p.gpuPowerW : whole)?.toFixed(0)} sub="W" color="var(--purple)" />
                <Rows rows={[['Source', valueOf(p.onAc) ? 'AC' : valueOf(p.onAc) === false ? 'Battery' : DASH], ['Plan', valueOf(p.plan) ?? DASH]]} /></>
            )}
            <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} onClick={() => navigate(sel === 'gpu' ? 'gpu' : 'cpu')}>Open {sel === 'gpu' ? 'GPU' : 'CPU'}</button>
          </Card>
        </div>
        <Checks title="Power checks" checks={d.checks} />
      </div>

      {b && d.battery && (
        <>
          <div className="section-title">Battery over time</div>
          <div className="split" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)' }}>
            <Card>
              <div className="row" style={{ justifyContent: 'space-between' }}><span className="label">Health by month</span><span className="mono">{b.healthPct !== undefined ? `${b.healthPct.toFixed(0)}% now` : DASH}</span></div>
              {b.healthPct === undefined ? <div className="sub" style={{ marginTop: 10 }}>This battery does not report how much it can still hold.</div>
                : d.battery.trend.months.length ? <HealthChart months={d.battery.trend.months} />
                : <div className="sub" style={{ marginTop: 10 }}>The first reading is saved a few seconds after Mantis starts.</div>}
              {b.healthPct !== undefined && <div className="sub" style={{ marginTop: 10 }}>
                {d.battery.trend.lossPerMonth !== undefined
                  ? d.battery.trend.lossPerMonth < 0.05 ? `No wear you would notice over the last ${Math.round(d.battery.trend.days)} days.` : `Losing about ${d.battery.trend.lossPerMonth.toFixed(1)} points a month, measured over ${Math.round(d.battery.trend.days)} days.`
                  : 'Mantis saves one reading a day. After 30 days it can tell you how fast the battery wears.'}
              </div>}
            </Card>
            <Card>
              <div className="label">What works hardest on battery</div>
              <div className="sub" style={{ marginTop: 6 }}>Share of CPU work in the last 7 days{d.battery.onBatteryMs ? ` · ${fmtDuration(d.battery.onBatteryMs / 1000)} on battery` : ''}. An estimate: the screen and Wi-Fi are not counted.</div>
              {d.battery.users.length ? (
                <div className="grid" style={{ gap: 9, marginTop: 12 }}>
                  {d.battery.users.map((u) => <div key={u.name}><div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5 }}><span>{u.name}</span><span className="mono">{u.sharePct.toFixed(0)}%</span></div><Meter pct={u.sharePct} /></div>)}
                </div>
              ) : <div className="sub" style={{ marginTop: 12 }}>Nothing recorded on battery yet. Unplug the charger for a while and check again.</div>}
            </Card>
          </div>
        </>
      )}

      <div className="section-title">Power sources and loads</div>
      <div className="cards">
        <ItemCard title="CPU power" subtitle="Package sensor" value={valueOf(p.cpuPowerW)?.toFixed(0) ?? DASH} unit="W" level={valueOf(p.cpuPowerW) !== undefined ? 'normal' : 'none'} series={cpu} foot={p.cpuPowerW.state !== 'ok' ? p.cpuPowerW.reason : 'Measured'} />
        <ItemCard title="GPU power" subtitle="Board sensor" value={valueOf(p.gpuPowerW)?.toFixed(0) ?? DASH} unit="W" level={valueOf(p.gpuPowerW) !== undefined ? 'busy' : 'none'} series={gpu} foot={p.gpuPowerW.state !== 'ok' ? p.gpuPowerW.reason : 'Measured'} />
        <ItemCard title="Rest of system" subtitle="Fans, drives, RAM, board" status="Not measured" level="none" value={DASH} foot="Estimate not shown" />
        <ItemCard title="Battery" status={b ? (b.charging ? 'Charging' : 'Discharging') : 'Not present'} level={b ? 'healthy' : 'none'} value={b ? `${b.percent}` : DASH} unit={b ? '%' : undefined} pct={b?.percent} series={b ? batt : undefined} />
      </div>

      <div className="section-title">How power readings move together</div>
      <div className="cards">
        <Correlation title="CPU vs GPU power" a={gpu} b={cpu} aLabel="GPU" bLabel="CPU" note="Games load the GPU; builds and exports load the CPU." />
        <Correlation title="Draw vs battery level" a={total} b={batt} aLabel="Measured draw" bLabel="Battery %" note={b ? 'Battery drains faster as draw rises.' : 'No battery — only draw is shown.'} />
      </div>

      {d.estimatedUsers && (
        <>
          <div className="section-title">Top power users <span className="sub">estimated from each app's share of CPU time</span></div>
          <Card>
            <table className="table"><thead><tr><th>Process</th><th>Estimated CPU power</th><th>Share</th></tr></thead>
              <tbody>{d.estimatedUsers.map((u) => <tr key={u.name}><td>{u.name}</td><td className="mono">~{u.watts.toFixed(1)} W</td><td className="mono">{u.sharePct.toFixed(0)}%</td></tr>)}</tbody></table>
          </Card>
        </>
      )}
    </Page>
  );
}
