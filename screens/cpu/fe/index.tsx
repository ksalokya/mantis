import { useState } from 'react';
import { DASH, fmtNum, levelFor, valueOf } from '@mantis/core';
import {
  ART, Card, Checks, Chip, Correlation, Empty, Gauge, Hero, ItemCard, Kpi, Page, PageSkeleton, Rows, Segmented, Value,
  levelColor, navigate, useSeries, useSeriesMap, useSettings, useSnapshot, type Spot,
} from '@mantis/ui';
import type { CpuGroup, CpuSnapshot } from '../be';
import { meta } from '../meta';

type View = 'load' | 'temp' | 'clock';

export default function CpuPage() {
  const { data: d, error } = useSnapshot<CpuSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const [view, setView] = useState<View>('load');
  const [sel, setSel] = useState('g0');
  const load = useSeries(d?.cpu.loadPct, 60, d);
  const temp = useSeries(valueOf(d?.cpu.packageTempC), 60, d);
  const mhz = useSeries(valueOf(d?.cpu.mhz), 60, d);
  const watts = useSeries(valueOf(d?.cpu.packagePowerW), 60, d);
  const ctx = useSeries(valueOf(d?.cpu.contextSwitchesPerSec), 60, d);
  const avg = useSeries(valueOf(d?.cpu.loadAvg)?.[0], 60, d);
  const cores = useSeriesMap(Object.fromEntries((d?.cpu.cores ?? []).map((c) => [String(c.index), c.loadPct])), 40, d);

  if (error && !d) return <Empty title="Could not read the CPU">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const { cpu } = d;
  const tC = valueOf(cpu.packageTempC);
  const pos = ART.positions.cpu3d;
  const spotVal = (loadPct: number, temps: (number | undefined)[]) => {
    const tt = temps.filter((x): x is number => x !== undefined);
    if (view === 'temp') return tt.length ? `${Math.max(...tt).toFixed(0)} °C` : DASH;
    return `${loadPct.toFixed(0)}% load`;
  };
  const groupTemps = (g: CpuGroup) => (g.tempC !== undefined ? [g.tempC] : g.cpus.map((c) => valueOf(cpu.cores[c]?.tempC)));
  const pinned = d.groups.length > 2 ? [...d.groups].sort((a, b) => b.loadPct - a.loadPct).slice(0, 2) : d.groups;
  const spots: Spot[] = [
    // The picture has two core areas; with more groups (Threadripper, EPYC) the two busiest are pinned and all are listed below.
    ...pinned.map((g, i) => ({ id: g.id, x: pos[i ? 'ccd1' : 'ccd0'][0], y: pos[i ? 'ccd1' : 'ccd0'][1], label: g.label.split(' (')[0], value: spotVal(g.loadPct, groupTemps(g)), level: levelFor(g.loadPct, 70, 90) })),
    { id: 'clock', x: pos.iod[0], y: pos.iod[1], label: 'Clock', value: valueOf(cpu.mhz) ? `${(valueOf(cpu.mhz)! / 1000).toFixed(2)} GHz` : DASH, level: valueOf(cpu.mhz) ? 'normal' : 'none' },
    { id: 'pkg', x: pos.pkg[0], y: pos.pkg[1], label: 'Package', value: valueOf(cpu.packagePowerW) !== undefined ? `${valueOf(cpu.packagePowerW)!.toFixed(0)} W` : tC !== undefined ? `${tC.toFixed(0)} °C` : DASH, level: tC !== undefined ? levelFor(tC, 80, 90) : 'none' },
  ];
  const g = d.groups.find((x) => x.id === sel) ?? (sel === 'clock' || sel === 'pkg' ? undefined : d.groups[0]);
  const detailTitle = g ? g.label : sel === 'clock' ? 'Clock speed' : 'Package';

  return (
    <Page
      crumb="Monitor"
      title="CPU"
      demo={settings.demoTelemetry}
      chips={<>
        <Chip>{cpu.model}</Chip>
        {cpu.vendor !== 'other' && <Chip tone="cyan">{cpu.vendor === 'amd' ? 'AMD' : cpu.vendor === 'intel' ? 'Intel' : 'Apple'}</Chip>}
        <Chip tone="cyan">{cpu.physicalCores.state === 'ok' ? `${cpu.physicalCores.value} cores · ` : ''}{cpu.logicalCores} threads</Chip>
        <Chip tone="green"><span className="dot" /> Live</Chip>
      </>}
      actions={<button className="btn primary" onClick={() => navigate('processes')}>Open processes →</button>}
    >
      <div className="kpis">
        <Kpi label="Utilization" series={load} value={`${cpu.loadPct.toFixed(0)}%`} tone={levelFor(cpu.loadPct, 70, 90)} sub={`${d.processCount} processes${d.threadCount ? ` · ${fmtNum(d.threadCount)} threads` : ''}`} />
        <Kpi label="Clock" series={mhz} value={<Value r={cpu.mhz} f={(v) => `${(v / 1000).toFixed(2)} GHz`} />} sub={d.maxMhzSeen ? `Peak this session ${(d.maxMhzSeen / 1000).toFixed(2)} GHz` : 'Not reported'} />
        <Kpi label="Package temp" series={temp} value={<Value r={cpu.packageTempC} f={(v) => `${v.toFixed(0)} °C`} />} tone={levelFor(tC, 80, settings.thresholds.cpuTempC)} sub={`Alert at ${settings.thresholds.cpuTempC} °C`} />
        <Kpi label="Package power" series={watts} value={<Value r={cpu.packagePowerW} f={(v) => `${v.toFixed(0)} W`} />} sub={cpu.packagePowerW.state === 'ok' ? 'Measured' : 'Not measured'} />
        <Kpi label="Context switches" series={ctx} value={<Value r={cpu.contextSwitchesPerSec} f={(v) => `${(v / 1000).toFixed(1)}k/s`} />} />
        <Kpi label="Load average" series={avg} value={<Value r={cpu.loadAvg} f={(v) => v[0].toFixed(2)} />} sub={<Value r={cpu.loadAvg} f={(v) => `5 min ${v[1].toFixed(2)} · 15 min ${v[2].toFixed(2)}`} />} />
      </div>

      <div className="split hero-row" style={{ marginTop: 14 }}>
        <div className="grid hero-pair" style={{ gridTemplateColumns: 'minmax(0,1fr) 240px' }}>
          <Hero src={ART.cpu} alt="Isometric processor with core groups, clock and package" spots={spots} selected={sel} onSelect={setSel}
            toolbar={<><Segmented label="Color by" value={view} onChange={setView} options={[{ value: 'load', label: 'Load' }, { value: 'temp', label: 'Temperature' }, { value: 'clock', label: 'Clock' }]} /><span className="sub">Blue normal · orange busy · red critical</span></>} />
          <Card>
            <div className="label">{detailTitle}</div>
            <Gauge value={g ? g.loadPct : sel === 'clock' ? valueOf(cpu.mhz) : tC} max={sel === 'clock' ? (d.maxMhzSeen ?? 6000) : 100}
              label={g ? g.loadPct.toFixed(0) : sel === 'clock' ? (valueOf(cpu.mhz) ? (valueOf(cpu.mhz)! / 1000).toFixed(2) : undefined) : tC?.toFixed(0)}
              sub={g ? '% load' : sel === 'clock' ? 'GHz' : '°C'} color={levelColor(g ? levelFor(g.loadPct, 70, 90) : 'normal')} />
            <Rows rows={g
              ? [['Threads', String(g.cpus.length)], ['CPUs', `${g.cpus[0]}–${g.cpus[g.cpus.length - 1]}`], ['Temperature', g.tempC !== undefined ? `${g.tempC.toFixed(0)} °C` : DASH], ['Busiest core', d.hottestCore ? `Core ${d.hottestCore.index} · ${d.hottestCore.loadPct.toFixed(0)}%` : DASH], ['Average clock', valueOf(cpu.mhz) ? `${(valueOf(cpu.mhz)! / 1000).toFixed(2)} GHz` : DASH]]
              : [['Temperature', tC !== undefined ? `${tC.toFixed(0)} °C` : DASH], ['Power', valueOf(cpu.packagePowerW) !== undefined ? `${valueOf(cpu.packagePowerW)!.toFixed(0)} W` : DASH], ['Threads', String(cpu.logicalCores)]]} />
            <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} onClick={() => navigate('processes')}>See what is using it</button>
          </Card>
        </div>
        <Checks title="CPU checks" checks={d.checks} />
      </div>

      {/* One under the other; side by side on large windows, where two group cards alone would stretch. */}
      <div className={d.groups[0]?.kind !== 'half' && d.groups.length <= 3 ? (cpu.cores.length > 12 ? 'duo duo-tall' : 'duo') : undefined}>
      {d.groups[0]?.kind !== 'half' && (
        <section>
          <div className="section-title">Core groups <span className="sub">{d.groups[0]?.kind === 'ccd' ? 'cores that share one L3 cache' : 'core types'} · read from the system</span></div>
          <div className="cards">
            {d.groups.map((x) => (
              <ItemCard key={x.id} title={x.label.split(' (')[0]} subtitle={`${x.cpus.length} threads · CPU ${x.cpus[0]}–${x.cpus[x.cpus.length - 1]}`} level={levelFor(x.loadPct, 70, 90)}
                value={`${x.loadPct.toFixed(0)}%`} pct={x.loadPct} foot={x.tempC !== undefined ? `${x.tempC.toFixed(0)} °C` : 'No group temperature'} selected={sel === x.id} onClick={() => setSel(x.id)} />
            ))}
          </div>
        </section>
      )}

      <section>
      <div className="section-title">All {cpu.cores.length} cores <span className="sub">load · temperature · clock</span></div>
      <div className="cards dense">
        {cpu.cores.map((c) => {
          const lv = levelFor(c.loadPct, 70, 90);
          return (
            <ItemCard key={c.index} title={`Core ${c.index}`} level={lv} value={`${c.loadPct.toFixed(0)}%`} series={cores[String(c.index)]}
              foot={[c.mhz.state === 'ok' ? `${(c.mhz.value / 1000).toFixed(2)} GHz` : undefined, c.tempC.state === 'ok' ? `${c.tempC.value.toFixed(0)}°` : undefined].filter(Boolean).join(' · ') || undefined} />
          );
        })}
      </div>
      </section>
      </div>

      <div className="section-title">How CPU readings move together <span className="sub">synchronized · last minute</span></div>
      <div className="cards">
        <Correlation title="Load vs package temp" a={temp} b={load} aLabel="Temp" bLabel="Load" value={tC !== undefined ? `${cpu.loadPct.toFixed(0)}% · ${tC.toFixed(0)} °C` : 'No temperature sensor'} note={tC === undefined ? 'Temperature is not exposed on this system.' : 'Temperature should follow load closely.'} />
        <Correlation title="Clock vs load" a={mhz} b={load} aLabel="Clock" bLabel="Load" note={mhz.some((x) => x !== undefined) ? 'Clocks should stay high under load — drops mean throttling.' : 'Clock is not reported on this system.'} />
        <Correlation title="Power vs temperature" a={watts} b={temp} aLabel="Power" bLabel="Temp" note={watts.some((x) => x !== undefined) ? 'Cooling keeps up when temperature levels off.' : 'CPU power is not measured here.'} />
      </div>

      <div className="section-title">Top processes by CPU</div>
      <Card>
        <table className="table">
          <thead><tr><th>Process</th><th>CPU</th><th>Threads</th><th>Priority</th></tr></thead>
          <tbody>{d.top.map((p) => <tr key={p.pid}><td>{p.name}</td><td className="mono" style={{ color: 'var(--cyan)' }}>{p.cpuPct.toFixed(1)}%</td><td className="mono">{p.threads ?? DASH}</td><td>{p.priority ?? DASH}</td></tr>)}</tbody>
        </table>
      </Card>
    </Page>
  );
}
