import { useState } from 'react';
import { DASH, fmtBytes, levelFor, valueOf } from '@mantis/core';
import {
  ART, Card, Checks, Chip, Correlation, Empty, Gauge, Hero, ItemCard, Kpi, Page, PageSkeleton, Rows, Value,
  levelColor, navigate, useSeries, useSettings, useSnapshot, type Spot,
} from '@mantis/ui';
import type { MemorySnapshot } from '../be';
import { meta } from '../meta';

const SLOT_SPOTS = ['a2', 'b2', 'a1', 'b1'];

export default function MemoryPage() {
  const { data: d, error } = useSnapshot<MemorySnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const [sel, setSel] = useState('used');
  const used = useSeries(d?.usedPct, 60, d);
  const free = useSeries(d?.mem.availableBytes, 60, d);
  const cached = useSeries(valueOf(d?.mem.cachedBytes), 60, d);
  const commit = useSeries(valueOf(d?.mem.committedBytes), 60, d);
  const swap = useSeries(valueOf(d?.mem.swapUsedBytes), 60, d);
  const pressure = useSeries(valueOf(d?.mem.pressurePct), 60, d);
  const paging = useSeries(valueOf(d?.mem.pagesInPerSec), 60, d);

  if (error && !d) return <Empty title="Could not read memory">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const { mem } = d;
  const mods = valueOf(mem.modules);
  const pos = ART.positions.memory3d;
  const lv = levelFor(d.usedPct, 80, settings.thresholds.memPct);
  const spots: Spot[] = mods?.length
    ? mods.slice(0, 4).map((m, i) => ({ id: `mod${i}`, x: pos[SLOT_SPOTS[i]][0], y: pos[SLOT_SPOTS[i]][1], label: m.slot, value: fmtBytes(m.sizeBytes, 0), level: 'normal' as const }))
    : [];
  spots.push({ id: 'used', x: pos.imc[0], y: pos.imc[1], label: 'In use', value: `${fmtBytes(mem.usedBytes)} · ${d.usedPct.toFixed(0)}%`, level: lv });
  if (mem.swapTotalBytes.state === 'ok' && mem.swapTotalBytes.value > 0) spots.push({ id: 'swap', x: pos.page[0], y: pos.page[1], label: 'Swap', value: fmtBytes(valueOf(mem.swapUsedBytes)), level: 'normal' });
  const selMod = sel.startsWith('mod') && mods ? mods[Number(sel.slice(3))] : undefined;

  return (
    <Page crumb="Monitor" title="Memory" demo={settings.demoTelemetry}
      chips={<><Chip>{fmtBytes(mem.totalBytes, 0)} total</Chip>{mods && <Chip tone="cyan">{mods.length} modules</Chip>}<Chip tone="green"><span className="dot" /> Live</Chip></>}
      actions={<button className="btn primary" onClick={() => navigate('processes')}>Open processes →</button>}>
      <div className="kpis">
        <Kpi label="In use" series={used} value={fmtBytes(mem.usedBytes)} tone={lv} sub={`of ${fmtBytes(mem.totalBytes, 0)} · ${d.usedPct.toFixed(0)}%`} />
        <Kpi label="Available" series={free} value={fmtBytes(mem.availableBytes)} tone="healthy" sub={<>Cached <Value r={mem.cachedBytes} f={(v) => fmtBytes(v)} /></>} />
        <Kpi label="Committed" series={commit} value={<Value r={mem.committedBytes} f={(v) => fmtBytes(v)} />} sub={<>Limit <Value r={mem.commitLimitBytes} f={(v) => fmtBytes(v)} /></>} />
        <Kpi label="Pressure" series={pressure} value={<Value r={mem.pressurePct} f={(v) => `${v.toFixed(0)}%`} />} tone={levelFor(valueOf(mem.pressurePct), 40, 70)} sub={<Value r={mem.pagesInPerSec} f={(v) => `${v.toFixed(0)} pages/s in`} />} />
        <Kpi label="Swap / page file" series={swap} value={<Value r={mem.swapUsedBytes} f={(v) => fmtBytes(v)} />} sub={<>of <Value r={mem.swapTotalBytes} f={(v) => fmtBytes(v)} /></>} />
        <Kpi label={mods?.[0]?.speedMTs ? 'Speed' : 'Type'} value={mods?.[0]?.speedMTs ? `${mods[0].speedMTs} MT/s` : mods?.[0]?.type ?? DASH} sub={mods ? [mods[0]?.manufacturer, `${mods.length} ${mods.length === 1 ? 'package' : 'modules'}`].filter(Boolean).join(' · ') : mem.modules.state !== 'ok' ? mem.modules.reason : ''} />
      </div>

      <div className="split hero-row" style={{ marginTop: 14 }}>
        <div className="grid hero-pair" style={{ gridTemplateColumns: 'minmax(0,1fr) 240px' }}>
          <Hero src={ART.memory} alt="Isometric memory modules in their slots with the memory controller" spots={spots} selected={sel} onSelect={setSel} toolbar={<span className="sub">Click a slot or the controller</span>} />
          <Card>
            <div className="label">{selMod ? selMod.slot : sel === 'swap' ? 'Swap / page file' : 'Memory in use'}</div>
            {selMod ? (
              <>
                <Gauge value={100} label={fmtBytes(selMod.sizeBytes, 0)} sub="installed" />
                <Rows rows={[['Speed', selMod.speedMTs ? `${selMod.speedMTs} MT/s` : DASH], ['Maker', selMod.manufacturer ?? DASH], ['Part', selMod.partNumber ?? DASH]]} />
              </>
            ) : sel === 'swap' ? (
              <>
                <Gauge value={valueOf(mem.swapUsedBytes)} max={valueOf(mem.swapTotalBytes) || 1} label={fmtBytes(valueOf(mem.swapUsedBytes))} sub="used" color="var(--purple)" />
                <Rows rows={[['Size', fmtBytes(valueOf(mem.swapTotalBytes))], ['Pages in', valueOf(mem.pagesInPerSec) !== undefined ? `${valueOf(mem.pagesInPerSec)!.toFixed(0)}/s` : DASH]]} />
              </>
            ) : (
              <>
                <Gauge value={d.usedPct} label={(mem.usedBytes / 2 ** 30).toFixed(1)} sub={`GB used · ${d.usedPct.toFixed(0)}%`} color={levelColor(lv)} />
                <Rows rows={[['Available', fmtBytes(mem.availableBytes)], ['Cached', fmtBytes(valueOf(mem.cachedBytes))], ['Committed', fmtBytes(valueOf(mem.committedBytes))]]} />
              </>
            )}
          </Card>
        </div>
        <Checks title="Memory checks" checks={d.checks} />
      </div>

      <div className="section-title">Slots and memory parts</div>
      <div className="cards">
        {mods?.map((m, i) => <ItemCard key={i} title={m.slot} subtitle={[m.manufacturer, m.partNumber].filter(Boolean).join(' · ')} status="Installed" level="healthy" value={fmtBytes(m.sizeBytes, 0)} foot={m.speedMTs ? `${m.speedMTs} MT/s` : undefined} onClick={() => setSel(`mod${i}`)} selected={sel === `mod${i}`} />)}
        <ItemCard title="In use" status={d.usedPct >= settings.thresholds.memPct ? 'High' : 'Normal'} level={lv} value={fmtBytes(mem.usedBytes)} pct={d.usedPct} series={used} />
        <ItemCard title="Cached" subtitle="Reclaimable file cache" value={fmtBytes(valueOf(mem.cachedBytes))} level={mem.cachedBytes.state === 'ok' ? 'normal' : 'none'} />
        <ItemCard title="Swap / page file" value={fmtBytes(valueOf(mem.swapUsedBytes))} level={mem.swapUsedBytes.state === 'ok' ? 'normal' : 'none'} pct={valueOf(mem.swapTotalBytes) ? (valueOf(mem.swapUsedBytes)! / valueOf(mem.swapTotalBytes)!) * 100 : undefined} series={swap} />
      </div>

      <div className="section-title">How memory readings move together <span className="sub">synchronized</span></div>
      <div className="cards">
        <Correlation title="In use vs cached" a={used} b={cached} aLabel="In use %" bLabel="Cached" note="Cache shrinks when apps need memory. Normal." />
        <Correlation title="Commit vs swap" a={commit} b={swap} aLabel="Commit" bLabel="Swap" note={commit.some((x) => x !== undefined) ? 'Swap rises only when commit nears the limit.' : 'Commit charge is not reported on this OS.'} />
        <Correlation title="Pressure vs paging" a={pressure} b={paging} aLabel="Pressure" bLabel="Paging" note={pressure.some((x) => x !== undefined) ? 'Spikes together mean the system is short on memory.' : 'Pressure is not reported on this system.'} />
      </div>

      <div className="section-title">Top memory users <span className="sub">grouped by app · growth needs 5+ minutes of samples</span></div>
      <Card>
        <table className="table">
          <thead><tr><th>Process</th><th>Memory</th><th>Growth / hour</th></tr></thead>
          <tbody>{d.users.map((u) => <tr key={u.name}><td>{u.name}</td><td className="mono">{fmtBytes(u.memBytes)}</td><td className="mono" style={{ color: (u.growthPerHour ?? 0) > 512 * 2 ** 20 ? 'var(--orange)' : undefined }}>{u.growthPerHour === undefined ? DASH : `${u.growthPerHour >= 0 ? '+' : '−'}${fmtBytes(Math.abs(u.growthPerHour))}`}</td></tr>)}</tbody>
        </table>
      </Card>
    </Page>
  );
}
