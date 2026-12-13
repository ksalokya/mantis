import { useMemo, useState } from 'react';
import { DASH, valueOf, type FanType } from '@mantis/core';
import {
  ART, sensorSteps, useOsName, Card, Checks, Chip, Correlation, Empty, Gauge, Hero, ItemCard, Kpi, Page, PageSkeleton, Rows, Segmented,
  levelColor, levelChip, navigate, useSeries, useSeriesMap, useSettings, useSnapshot, type Spot,
} from '@mantis/ui';
import type { FanRow, FansSnapshot } from '../be';
import { fanStateLabel } from '../shared';
import { meta } from '../meta';

const SPOT_FOR: Partial<Record<FanType, string>> = { chassis: 'chassis', aio: 'aio', pump: 'pump', gpu: 'gpu', cpu: 'cpu' };

const rpmText = (f: FanRow) => (valueOf(f.rpm) !== undefined ? valueOf(f.rpm)!.toLocaleString(undefined, { maximumFractionDigits: 0 }) : DASH);

export default function FansPage() {
  const { data: d, error } = useSnapshot<FansSnapshot>(meta.id, meta.refreshMs);
  const [settings, setSettings] = useSettings();
  const os = useOsName();
  const [selId, setSelId] = useState<string>();
  const [view, setView] = useState<'airflow' | 'rpm'>('airflow');
  const rpms = useSeriesMap(Object.fromEntries((d?.fans ?? []).map((f) => [f.id, valueOf(f.rpm)])), 60, d);
  const cpuT = useSeries(d?.temps.cpu, 60, d);
  const gpuT = useSeries(d?.temps.gpuHot ?? d?.temps.gpu, 60, d);
  const boardT = useSeries(d?.temps.board, 60, d);
  const liqT = useSeries(d?.temps.liquid, 60, d);

  const avgOf = useMemo(() => (type: FanType) => {
    const ids = (d?.fans ?? []).filter((f) => f.type === type).map((f) => f.id);
    if (!ids.length) return [] as (number | undefined)[];
    const len = Math.max(...ids.map((i) => rpms[i]?.length ?? 0));
    return Array.from({ length: len }, (_, k) => {
      const vals = ids.map((i) => rpms[i]?.[k]).filter((x): x is number => x !== undefined);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : undefined;
    });
  }, [d, rpms]);

  if (error && !d) return <Empty title="Could not read fans">{error}</Empty>;
  if (!d) return <PageSkeleton />;

  const pos = ART.positions.cooling;
  const used = new Set<string>();
  const spots: Spot[] = [];
  for (const f of d.fans) {
    const key = SPOT_FOR[f.type];
    if (!key || used.has(key) || valueOf(f.rpm) === undefined) continue;
    used.add(key);
    spots.push({ id: f.id, x: pos[key][0], y: pos[key][1], label: f.label, value: view === 'rpm' ? `${rpmText(f)} RPM${valueOf(f.dutyPct) !== undefined ? ` · ${valueOf(f.dutyPct)!.toFixed(0)}%` : ''}` : `${rpmText(f)} RPM${f.state === 'stopped' ? ' · idle stop' : ''}`, level: f.level });
  }
  const sel = d.fans.find((f) => f.id === selId) ?? d.fans.find((f) => f.level === 'busy' || f.level === 'critical') ?? d.fans[0];
  const writable = d.control.available ? d.control.writableFans.length : 0;
  const cpuFan = avgOf('cpu');
  const gpuFan = avgOf('gpu');
  const chaFan = avgOf('chassis');
  const pump = avgOf('pump');
  const gpuLag = d.fans.some((f) => f.type === 'gpu' && f.state === 'below-expected');

  if (!d.fans.length) {
    return (
      <Page width="read" crumb="Hardware & Cooling" title="Fans & Cooling" demo={settings.demoTelemetry} chips={<Chip tone="muted" title={d.control.reason}>Monitoring: no fan sensors · Control: not available</Chip>}>
        <Empty title="No fan sensors on this computer" icon="fans" art={ART.cooling.dark} steps={sensorSteps(os)}
        actions={<><button className="btn primary" onClick={() => setSettings({ demoTelemetry: true })}>Preview with demo data</button><button className="btn" onClick={() => { sessionStorage.setItem('mantis:settings-section', 'providers'); navigate('settings'); }}>What this computer can read</button></>}>Fan speeds are not exposed here, so Mantis shows nothing rather than guessing an RPM.</Empty>
      </Page>
    );
  }

  return (
    <Page crumb="Hardware & Cooling" title="Fans & Cooling" demo={settings.demoTelemetry}
      chips={<>
        <Chip tone="green">Monitoring: read-only · {d.counts.detected} sensors</Chip>
        <Chip tone={writable ? 'cyan' : 'muted'} title={d.control.reason}>{writable ? `Control: writable on ${writable} via ${d.control.interface}` : 'Control: not available'}</Chip>
      </>}
      actions={<button className="btn primary" onClick={() => navigate('fan-control')} disabled={!d.control.available}>Open fan control →</button>}>
      <div className="kpis">
        <Kpi label="Fans detected" value={String(d.counts.detected)} sub={`${d.fans.filter((f) => f.type === 'pump').length} pump`} />
        <Kpi label="Spinning" value={String(d.counts.spinning)} tone="healthy" />
        <Kpi label="Idle stop" value={String(d.counts.stopped)} sub="0 RPM by design" />
        <Kpi label="No reading" value={String(d.counts.noReading)} sub="Unsupported, empty or silent" />
        <Kpi label="Warnings" value={String(d.counts.warnings)} tone={d.counts.warnings ? 'busy' : undefined} />
        <Kpi label="Hottest part" series={d.temps.gpuHot !== undefined && d.temps.gpuHot >= (d.temps.cpu ?? 0) ? gpuT : cpuT} value={d.temps.gpuHot ?? d.temps.cpu ? `${Math.max(d.temps.gpuHot ?? 0, d.temps.cpu ?? 0).toFixed(0)} °C` : DASH} sub={d.temps.gpuHot !== undefined && d.temps.gpuHot >= (d.temps.cpu ?? 0) ? 'GPU hotspot' : 'CPU'} />
      </div>

      {!d.fans.length ? (
        null
      ) : (
        <div className="split hero-row" style={{ marginTop: 14 }}>
          <div className="grid hero-pair" style={{ gridTemplateColumns: 'minmax(0,1fr) 250px' }}>
            <Hero src={document.documentElement.dataset.theme === 'light' ? ART.cooling.light : ART.cooling.dark} alt="Cut-away PC case with intake, radiator, pump, GPU and exhaust fans and airflow arrows" spots={spots} selected={sel?.id} onSelect={setSelId}
              toolbar={<><Segmented label="View" value={view} onChange={setView} options={[{ value: 'airflow', label: 'Airflow' }, { value: 'rpm', label: 'RPM' }]} /><span className="sub">- - intake · - - exhaust · liquid loop</span></>} />
            {sel && (
              <Card className={sel.level === 'critical' ? 'crit' : sel.level === 'busy' ? 'alert' : ''}>
                <div className="row" style={{ justifyContent: 'space-between' }}><b>{sel.label}</b><Chip tone={levelChip(sel.level)}>{fanStateLabel(sel.state)}</Chip></div>
                <Gauge value={valueOf(sel.rpm)} max={sel.maxRpm ?? 3000} label={valueOf(sel.rpm) !== undefined ? rpmText(sel) : undefined} sub={`RPM${valueOf(sel.dutyPct) !== undefined ? ` · ${valueOf(sel.dutyPct)!.toFixed(0)}% duty` : ''}`} color={levelColor(sel.level)} />
                <Rows rows={[
                  ['Expected', sel.expectedRpm ? `${sel.expectedRpm[0].toLocaleString()}–${sel.expectedRpm[1].toLocaleString()}` : DASH],
                  ['Min / max', sel.minRpm !== undefined || sel.maxRpm !== undefined ? `${sel.minRpm ?? DASH} – ${sel.maxRpm?.toLocaleString() ?? DASH}` : DASH],
                  ['Type', sel.type], ['Controller', sel.controller], ['Header', sel.header ?? DASH], ['Control', sel.writable ? 'Writable' : 'Read-only'],
                ]} />
                {sel.rpm.state !== 'ok' && <div className="sub" style={{ marginTop: 8 }}>{sel.rpm.reason}</div>}
                <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} disabled={!sel.writable} onClick={() => navigate('fan-control')} title={sel.writable ? undefined : 'This fan is read-only'}>Edit curve for this fan</button>
              </Card>
            )}
          </div>
          <Checks title="Fan diagnostics" checks={d.checks} />
        </div>
      )}

      {!!d.fans.length && (
        <>
          <div className="section-title">All fans & pumps <span className="sub">“—” means no reading, “0 RPM” means the fan reports it is stopped</span></div>
          <div className="cards">
            {d.fans.map((f) => (
              <ItemCard key={f.id} title={f.label} subtitle={`${f.header ? `${f.header} · ` : ''}${f.controller}`} status={fanStateLabel(f.state)} level={f.level}
                value={rpmText(f)} unit={valueOf(f.rpm) !== undefined ? 'RPM' : f.state === 'unsupported' ? 'not exposed' : 'no reading'} pct={valueOf(f.dutyPct)} series={rpms[f.id]}
                foot={`${f.type}${f.minRpm !== undefined || f.maxRpm !== undefined ? ` · min ${f.minRpm ?? DASH} · max ${f.maxRpm ?? DASH}` : ''}`} selected={sel?.id === f.id} onClick={() => setSelId(f.id)} />
            ))}
          </div>
        </>
      )}

      <div className="section-title">Thermal correlation <span className="sub">temperature solid, fan dashed · synchronized</span></div>
      <div className="cards">
        <Correlation title="CPU temp vs CPU fan" a={cpuT} b={cpuFan} aLabel="CPU temp" bLabel="CPU fan" note={cpuFan.length ? 'Fan should follow temperature.' : 'No CPU fan sensor.'} />
        <Correlation title="GPU temp vs GPU fans" a={gpuT} b={gpuFan} aLabel="GPU hotspot" bLabel="GPU fans" flagged={gpuLag} note={gpuLag ? 'Abnormal: temperature climbs while one fan lags.' : gpuFan.length ? 'Fans respond to the hotspot.' : 'No GPU fan sensor.'} />
        <Correlation title="Board temp vs chassis fans" a={boardT} b={chaFan} aLabel="Board" bLabel="Chassis fans" note={chaFan.length ? 'Plenty of headroom when the board stays flat.' : 'No chassis fan sensor.'} />
        <Correlation title="Liquid vs pump" a={liqT} b={pump} aLabel="Liquid" bLabel="Pump" note={pump.length ? 'Pump runs at a fixed speed. Normal for AIO coolers.' : 'No pump detected.'} />
      </div>
    </Page>
  );
}
