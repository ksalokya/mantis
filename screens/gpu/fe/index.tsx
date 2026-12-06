import { useState } from 'react';
import { DASH, fmtBytes, levelFor, valueOf } from '@mantis/core';
import {
  ART, Card, Checks, Chip, Correlation, Empty, Gauge, Hero, ItemCard, Kpi, Page, PageSkeleton, Rows, Segmented, Value,
  levelColor, navigate, useSeries, useSeriesMap, useSettings, useSnapshot, type Spot,
} from '@mantis/ui';
import type { GpuSnapshot } from '../be';
import { meta } from '../meta';

export default function GpuPage() {
  const [gpuId, setGpuId] = useState<string>();
  const { data: d, error } = useSnapshot<GpuSnapshot>(meta.id, meta.refreshMs, gpuId ? { gpu: gpuId } : undefined);
  const [settings] = useSettings();
  const [sel, setSel] = useState('core');
  const g = d?.selected;
  const load = useSeries(valueOf(g?.loadPct), 60, d);
  const temp = useSeries(valueOf(g?.tempC), 60, d);
  const hot = useSeries(valueOf(g?.hotspotC) ?? valueOf(g?.tempC), 60, d);
  const hotOnly = useSeries(valueOf(g?.hotspotC), 60, d);
  const power = useSeries(valueOf(g?.powerW), 60, d);
  const clock = useSeries(valueOf(g?.clockMHz), 60, d);
  const vram = useSeries(valueOf(g?.vramUsedBytes), 60, d);
  const fanS = useSeriesMap(Object.fromEntries((d?.fans ?? []).map((f) => [f.id, valueOf(f.rpm)])), 40, d);
  const duty = useSeries(valueOf(g?.fanPct), 60, d);

  if (error && !d) return <Empty title="Could not read graphics">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  if (!g) return <Page crumb="Monitor" title="GPU"><Empty title="No graphics found" icon="gpu" art={ART.gpu}
    steps={['NVIDIA: install the NVIDIA driver (it includes nvidia-smi).', 'AMD and Intel on Windows: run LibreHardwareMonitor for full details.', 'AMD and Intel on Linux: make sure the amdgpu, i915 or xe driver is loaded.']}
    actions={<button className="btn" onClick={() => { sessionStorage.setItem('mantis:settings-section', 'providers'); navigate('settings'); }}>What this computer can read</button>}>Mantis reads NVIDIA through nvidia-smi; AMD and Intel through the kernel driver on Linux, LibreHardwareMonitor or Windows GPU counters on Windows, and IOKit on macOS. None answered on this machine.</Empty></Page>;

  const pos = ART.positions.gpu3d;
  const tC = valueOf(g.tempC);
  const vu = valueOf(g.vramUsedBytes);
  const vt = valueOf(g.vramTotalBytes);
  const spots: Spot[] = [
    { id: 'core', x: pos.core[0], y: pos.core[1], label: 'Core', value: `${valueOf(g.loadPct)?.toFixed(0) ?? DASH}% load`, level: levelFor(valueOf(g.loadPct), 70, 95) },
    { id: 'vram', x: pos.vram[0], y: pos.vram[1], label: 'VRAM', value: vu !== undefined ? `${fmtBytes(vu)} used` : DASH, level: vu !== undefined && vt ? levelFor((vu / vt) * 100, 85, 95) : 'none' },
    { id: 'power', x: pos.power[0], y: pos.power[1], label: 'Power', value: valueOf(g.powerW) !== undefined ? `${valueOf(g.powerW)!.toFixed(0)} W` : DASH, level: valueOf(g.powerW) !== undefined ? 'normal' : 'none' },
    ...d.fans.slice(0, 3).map((f, i) => ({ id: `fan:${f.id}`, x: pos[`fan${i + 1}`][0], y: pos[`fan${i + 1}`][1], label: f.label, value: valueOf(f.rpm) !== undefined ? `${valueOf(f.rpm)!.toFixed(0)} RPM` : DASH, level: valueOf(f.rpm) === undefined ? ('none' as const) : ('normal' as const) })),
  ];
  const selFan = sel.startsWith('fan:') ? d.fans.find((f) => `fan:${f.id}` === sel) : undefined;

  return (
    <Page crumb="Monitor" title="GPU" demo={settings.demoTelemetry}
      chips={<><Chip>{g.name}</Chip>{g.integrated !== undefined && <Chip tone={g.integrated ? 'muted' : 'cyan'}>{g.integrated ? 'Integrated' : 'Graphics card'}</Chip>}<Chip tone="cyan">Driver <Value r={g.driver} f={(v) => v} /></Chip><Chip tone="green"><span className="dot" /> Live</Chip></>}
      actions={<>
        {d.gpus.length > 1 && <Segmented label="Graphics card" value={g.id} onChange={setGpuId} options={d.gpus.map((x) => ({ value: x.id, label: x.name.slice(0, 22) }))} />}
        <button className="btn primary" onClick={() => navigate('fans')}>GPU fans →</button>
      </>}>
      <div className="kpis">
        <Kpi label="GPU load" series={load} value={<Value r={g.loadPct} f={(v) => `${v.toFixed(0)}%`} />} tone={levelFor(valueOf(g.loadPct), 70, 95)} sub="3D engine" />
        <Kpi label="Core temp" series={temp} value={<Value r={g.tempC} f={(v) => `${v.toFixed(0)} °C`} />} tone={levelFor(tC, 75, settings.thresholds.gpuTempC)} sub={`Alert at ${settings.thresholds.gpuTempC} °C`} />
        <Kpi label="Hotspot" series={hotOnly} value={<Value r={g.hotspotC} f={(v) => `${v.toFixed(0)} °C`} />} tone={levelFor(valueOf(g.hotspotC), 80, 90)} sub={d.hotspotTrend !== undefined ? `${d.hotspotTrend >= 0 ? '+' : ''}${d.hotspotTrend.toFixed(1)} °C/min` : 'Trend after 20 samples'} />
        <Kpi label="VRAM" series={vram} value={<Value r={g.vramUsedBytes} f={(v) => fmtBytes(v)} />} sub={<>of <Value r={g.vramTotalBytes} f={(v) => fmtBytes(v, 0)} /></>} />
        <Kpi label="Board power" series={power} value={<Value r={g.powerW} f={(v) => `${v.toFixed(0)} W`} />} sub={<>of <Value r={g.powerLimitW} f={(v) => `${v.toFixed(0)} W`} /></>} />
        <Kpi label="Fans" series={duty} value={<Value r={g.fanPct} f={(v) => `${v.toFixed(0)}%`} />} sub={`${d.fans.length} fan sensors`} />
      </div>

      <div className="split hero-row" style={{ marginTop: 14 }}>
        <div className="grid hero-pair" style={{ gridTemplateColumns: 'minmax(0,1fr) 240px' }}>
          <Hero src={ART.gpu} alt="Isometric graphics card with core, memory, fans and power connector" spots={spots} selected={sel} onSelect={setSel} toolbar={<span className="sub">Click a part of the card</span>} />
          <Card>
            <div className="label">{selFan ? selFan.label : sel === 'vram' ? 'Video memory' : sel === 'power' ? 'Power input' : 'GPU core'}</div>
            {selFan ? (
              <><Gauge value={valueOf(selFan.rpm)} max={selFan.maxRpm ?? 3000} label={valueOf(selFan.rpm)?.toFixed(0)} sub="RPM" /><Rows rows={[['Duty', valueOf(selFan.dutyPct) !== undefined ? `${valueOf(selFan.dutyPct)!.toFixed(0)}%` : DASH], ['Controller', selFan.controller]]} /></>
            ) : sel === 'vram' ? (
              <><Gauge value={vu} max={vt ?? 1} label={vu !== undefined ? (vu / 2 ** 30).toFixed(1) : undefined} sub="GB used" color="var(--blue)" /><Rows rows={[['Total', fmtBytes(vt)]]} /></>
            ) : sel === 'power' ? (
              <><Gauge value={valueOf(g.powerW)} max={valueOf(g.powerLimitW) ?? 400} label={valueOf(g.powerW)?.toFixed(0)} sub="W" color="var(--purple)" /><Rows rows={[['Limit', valueOf(g.powerLimitW) !== undefined ? `${valueOf(g.powerLimitW)!.toFixed(0)} W` : DASH]]} /></>
            ) : (
              <><Gauge value={valueOf(g.loadPct)} label={valueOf(g.loadPct)?.toFixed(0)} sub="% load" color={levelColor(levelFor(valueOf(g.loadPct), 70, 95))} />
                <Rows rows={[['Clock', valueOf(g.clockMHz) !== undefined ? `${valueOf(g.clockMHz)!.toFixed(0)} MHz` : DASH], ['Temperature', tC !== undefined ? `${tC.toFixed(0)} °C` : DASH], ['Hotspot', valueOf(g.hotspotC) !== undefined ? `${valueOf(g.hotspotC)!.toFixed(0)} °C` : DASH]]} /></>
            )}
            <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} onClick={() => navigate('fans')}>Check GPU fans</button>
          </Card>
        </div>
        <Checks title="GPU checks" checks={d.checks} />
      </div>

      <div className="section-title">Parts of the graphics card</div>
      <div className="cards">
        <ItemCard title="GPU core" subtitle={g.name} status={`${valueOf(g.loadPct)?.toFixed(0) ?? DASH}%`} level={levelFor(valueOf(g.loadPct), 70, 95)} value={valueOf(g.loadPct)?.toFixed(0) ?? DASH} unit="% load" pct={valueOf(g.loadPct)} series={load} foot={valueOf(g.clockMHz) ? `${valueOf(g.clockMHz)!.toFixed(0)} MHz` : undefined} />
        <ItemCard title="VRAM" value={vu !== undefined ? (vu / 2 ** 30).toFixed(1) : DASH} unit="GB used" level={vu === undefined ? 'none' : 'normal'} pct={vu !== undefined && vt ? (vu / vt) * 100 : undefined} series={vram} />
        <ItemCard title="Power input" value={valueOf(g.powerW)?.toFixed(0) ?? DASH} unit="W" level={valueOf(g.powerW) === undefined ? 'none' : 'normal'} pct={valueOf(g.powerW) !== undefined && valueOf(g.powerLimitW) ? (valueOf(g.powerW)! / valueOf(g.powerLimitW)!) * 100 : undefined} series={power} />
        {d.fans.map((f) => <ItemCard key={f.id} title={f.label} subtitle={f.controller} value={valueOf(f.rpm)?.toFixed(0) ?? DASH} unit="RPM" level={valueOf(f.rpm) === undefined ? 'none' : 'normal'} pct={valueOf(f.dutyPct)} series={fanS[f.id]} onClick={() => setSel(`fan:${f.id}`)} selected={sel === `fan:${f.id}`} />)}
      </div>

      <div className="section-title">How GPU readings move together <span className="sub">synchronized</span></div>
      <div className="cards">
        <Correlation title="Load vs core temp" a={temp} b={load} aLabel="Core temp" bLabel="Load" note="Temperature should track load." />
        <Correlation title="Hotspot vs fan speed" a={hot} b={duty} aLabel="Hotspot" bLabel="Fan duty" flagged={(d.hotspotTrend ?? 0) > 0.3} note={(d.hotspotTrend ?? 0) > 0.3 ? 'Hotspot climbing while fan duty stays flat.' : 'Fans respond when the hotspot rises.'} />
        <Correlation title="Power vs clock" a={power} b={clock} aLabel="Power" bLabel="Clock" note="Clock holding steady as power changes means no power limiting." />
      </div>
    </Page>
  );
}
