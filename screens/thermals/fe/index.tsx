import { useState } from 'react';
import { DASH, levelFor, valueOf, type TempSensor } from '@mantis/core';
import {
  ART, sensorSteps, useOsName, Card, Checks, Chip, Correlation, Empty, Gauge, Hero, ItemCard, Kpi, Page, PageSkeleton, Rows, Segmented,
  levelColor, navigate, useSeriesMap, useSettings, useSnapshot, type Spot,
} from '@mantis/ui';
import type { ThermalSensor, ThermalsSnapshot } from '../be';
import { meta } from '../meta';

// Liquid and unknown sensors have no place on the board picture; they still appear in the cards below.
const SPOT_FOR: Partial<Record<TempSensor['group'], string>> = { cpu: 'cpu', gpu: 'gpu', storage: 'nvd', memory: 'ram', board: 'chip' };
const lvl = (s: ThermalSensor) => levelFor(valueOf(s.tempC), s.limit - 10, s.limit);

export default function ThermalsPage() {
  const { data: d, error } = useSnapshot<ThermalsSnapshot>(meta.id, meta.refreshMs);
  const [settings, setSettings] = useSettings();
  const os = useOsName();
  const [selId, setSelId] = useState<string>();
  const [view, setView] = useState<'temp' | 'headroom'>('temp');
  const series = useSeriesMap(Object.fromEntries((d?.sensors ?? []).map((s) => [s.id, valueOf(s.tempC)])), 60, d);

  if (error && !d) return <Empty title="Could not read temperatures">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  if (!d.sensors.length) return <Page width="read" crumb="Hardware & Cooling" title="Thermals" demo={settings.demoTelemetry}><Empty title="No temperature sensors on this computer" icon="thermals" art={ART.motherboard.dark} steps={sensorSteps(os)}
    actions={<><button className="btn primary" onClick={() => setSettings({ demoTelemetry: true })}>Preview with demo data</button><button className="btn" onClick={() => { sessionStorage.setItem('mantis:settings-section', 'providers'); navigate('settings'); }}>What this computer can read</button></>}>{d.note} Mantis shows nothing rather than guessing a temperature.</Empty></Page>;

  const pos = ART.positions.thermals;
  const groupTop = new Map<string, ThermalSensor>();
  for (const s of d.sensors) {
    const cur = groupTop.get(s.group);
    if (valueOf(s.tempC) !== undefined && (!cur || valueOf(s.tempC)! > (valueOf(cur.tempC) ?? -Infinity))) groupTop.set(s.group, s);
  }
  const usedKeys = new Set<string>();
  const spots: Spot[] = [];
  for (const s of groupTop.values()) {
    const key = SPOT_FOR[s.group];
    if (!key || usedKeys.has(key) || !pos[key]) continue;
    usedKeys.add(key);
    const v = valueOf(s.tempC)!;
    spots.push({ id: s.id, x: pos[key][0], y: pos[key][1], label: s.label, value: view === 'temp' ? `${v.toFixed(0)} °C` : `${(s.limit - v).toFixed(0)} °C left`, level: lvl(s) });
  }
  const sel = d.sensors.find((s) => s.id === selId) ?? d.hottest ?? d.sensors[0];
  const get = (g: TempSensor['group']) => groupTop.get(g);
  const [a, b] = [get('cpu'), get('gpu')];

  return (
    <Page crumb="Hardware & Cooling" title="Thermals" demo={settings.demoTelemetry}
      chips={<><Chip>{d.sensors.length} temperature sensors</Chip><Chip tone="green"><span className="dot" /> Live</Chip></>}
      actions={<button className="btn primary" onClick={() => navigate('fans')}>Fans & Cooling →</button>}>
      <div className="kpis">
        <Kpi label="Hottest" series={d.hottest ? series[d.hottest.id] : undefined} value={d.hottest ? `${valueOf(d.hottest.tempC)!.toFixed(0)} °C` : DASH} tone={d.hottest ? lvl(d.hottest) : undefined} sub={d.hottest?.label} />
        {(['cpu', 'gpu', 'storage', 'liquid'] as const).map((g) => {
          const s = get(g);
          return <Kpi key={g} series={s ? series[s.id] : undefined} label={g === 'storage' ? 'Drives' : g === 'liquid' ? 'Liquid' : g.toUpperCase()} value={s ? `${valueOf(s.tempC)!.toFixed(0)} °C` : DASH} tone={s ? lvl(s) : undefined} sub={s ? `Limit ${s.limit} °C` : 'No sensor'} />;
        })}
        <Kpi label="Throttle events" value={String(d.events.length)} tone={d.events.length ? 'busy' : undefined} sub="This session" />
      </div>

      <div className="split hero-row" style={{ marginTop: 14 }}>
        <div className="grid hero-pair" style={{ gridTemplateColumns: 'minmax(0,1fr) 240px' }}>
          <Hero src={document.documentElement.dataset.theme === 'light' ? ART.motherboard.light : ART.motherboard.dark} alt="Isometric motherboard with each temperature sensor shown at its part" spots={spots} selected={sel?.id} onSelect={setSelId}
            toolbar={<><Segmented label="Show" value={view} onChange={setView} options={[{ value: 'temp', label: 'Temperature' }, { value: 'headroom', label: 'Headroom' }]} /><span className="sub">Cool · warm · hot · critical</span></>} />
          {sel && (
            <Card className={lvl(sel) === 'critical' ? 'crit' : ''}>
              <div className="label">{sel.label}</div>
              <Gauge value={valueOf(sel.tempC)} max={Math.max(sel.limit + 10, 100)} label={valueOf(sel.tempC)?.toFixed(0)} sub={`°C · limit ${sel.limit} °C`} color={levelColor(lvl(sel))} />
              <Rows rows={[['Group', sel.group], ['Peak this session', sel.peakC !== undefined && Number.isFinite(sel.peakC) ? `${sel.peakC.toFixed(0)} °C` : DASH], ['Trend', sel.ratePerMin !== undefined ? `${sel.ratePerMin >= 0 ? '+' : ''}${sel.ratePerMin.toFixed(1)} °C/min` : DASH], ['Critical', sel.criticalC ? `${sel.criticalC} °C` : DASH]]} />
              {sel.group === 'gpu' && <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} onClick={() => navigate('fans')}>Check GPU fans</button>}
            </Card>
          )}
        </div>
        <Checks title="Thermal checks" checks={d.checks} />
      </div>

      <div className="section-title">All temperature sensors <span className="sub">“—” means the sensor is not reported, never 0 °C</span></div>
      <div className="cards">
        {d.sensors.map((s) => {
          const v = valueOf(s.tempC);
          return (
            <ItemCard key={s.id} title={s.label} subtitle={s.group} status={v === undefined ? 'No reading' : (s.ratePerMin ?? 0) > 1 ? 'Rising' : lvl(s) === 'critical' ? 'Hot' : lvl(s) === 'busy' ? 'Warm' : 'Normal'} level={v === undefined ? 'none' : lvl(s)}
              value={v !== undefined ? v.toFixed(0) : DASH} unit={v !== undefined ? '°C' : undefined} pct={v !== undefined ? (v / s.limit) * 100 : undefined} series={series[s.id]}
              foot={`Limit ${s.limit} °C${s.peakC !== undefined && Number.isFinite(s.peakC) ? ` · peak ${s.peakC.toFixed(0)} °C` : ''}`} selected={sel?.id === s.id} onClick={() => setSelId(s.id)} />
          );
        })}
      </div>

      {a && b && (
        <>
          <div className="section-title">How temperatures move together</div>
          <div className="cards">
            <Correlation title="CPU vs GPU" a={series[b.id] ?? []} b={series[a.id] ?? []} aLabel="GPU" bLabel="CPU" note="Shared case air: one heating up warms the other." />
          </div>
        </>
      )}

      <div className="section-title">Throttling events <span className="sub">a sensor at its limit for 3 s or more</span></div>
      <Card>
        {d.events.length === 0 ? <div className="sub">None this session.</div> : (
          <table className="table"><thead><tr><th>Time</th><th>Sensor</th><th>Peak</th><th>Length</th></tr></thead>
            <tbody>{d.events.map((e, i) => <tr key={i}><td className="mono">{new Date(e.t).toLocaleTimeString()}</td><td>{e.sensor}</td><td className="mono">{e.peakC.toFixed(0)} °C</td><td className="mono">{e.seconds} s</td></tr>)}</tbody></table>
        )}
      </Card>
    </Page>
  );
}
