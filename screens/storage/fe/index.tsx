import { useState } from 'react';
import { DASH, fmtBytes, fmtRate, levelFor, valueOf, type Reading } from '@mantis/core';
import {
  ART, Card, Checks, Chip, Correlation, Empty, Gauge, Hero, ItemCard, Kpi, Page, PageSkeleton, Rows,
  levelChip, levelColor, navigate, useSeries, useSeriesMap, useSettings, useSnapshot, type Spot,
} from '@mantis/ui';
import type { Drive, StorageSnapshot } from '../be';
import { meta } from '../meta';

const SPOT_KEYS = ['c', 'd', 'e', 'sata'];

const num = (r: Reading<number>) => valueOf(r) as number | undefined;

/** Read + write for one drive, or undefined when the drive reports neither. */
const ioOf = (x: Drive) => {
  const r = num(x.primary.readBytesPerSec);
  const w = num(x.primary.writeBytesPerSec);
  return r === undefined && w === undefined ? undefined : (r ?? 0) + (w ?? 0);
};

/** Highest real reading, or undefined (a gap in the chart) when none is reported — never 0 or -Infinity. */
const maxOf = (vals: (number | undefined)[]) => {
  const v = vals.filter((x): x is number => x !== undefined && Number.isFinite(x));
  return v.length ? Math.max(...v) : undefined;
};

export default function StoragePage() {
  const { data: d, error } = useSnapshot<StorageSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const [selId, setSelId] = useState<string>();
  const read = useSeries(d?.totals.readBps, 60, d);
  const write = useSeries(d?.totals.writeBps, 60, d);
  // Speeds are per physical drive: volumes on the same drive share them, so they are shown once.
  const series = useSeriesMap(Object.fromEntries((d?.drives ?? []).map((x) => [x.id, ioOf(x)])), 40, d);
  const active = useSeries(d ? maxOf(d.drives.map((x) => num(x.primary.activePct))) : undefined, 60, d);
  const hottest = d ? maxOf(d.drives.map((x) => num(x.primary.tempC))) : undefined;
  const temps = useSeries(hottest, 60, d);

  if (error && !d) return <Empty title="Could not read drives">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const sel = d.drives.find((x) => x.id === selId) ?? d.drives[0];
  const pos = ART.positions.storage3d;
  const low = (x: Drive) => x.usedPct !== undefined && 100 - x.usedPct < settings.thresholds.diskFreePct;
  const lvl = (x: Drive) => (x.usedPct === undefined ? 'none' : levelFor(x.usedPct, 100 - settings.thresholds.diskFreePct, 97));
  const health = (x: Drive) => valueOf(x.primary.health);
  const status = (x: Drive) => (health(x) === 'bad' ? 'Failing' : health(x) === 'caution' ? 'Caution' : low(x) ? 'Low space' : health(x) === 'good' ? 'Healthy' : 'Space OK');
  const spots: Spot[] = d.drives.slice(0, 4).map((x, i) => ({ id: x.id, x: pos[SPOT_KEYS[i]][0], y: pos[SPOT_KEYS[i]][1], label: x.name, value: `R ${fmtRate(num(x.primary.readBytesPerSec))}`, level: lvl(x) }));
  const fullPct = d.totals.totalBytes ? ((d.totals.totalBytes - d.totals.freeBytes) / d.totals.totalBytes) * 100 : undefined;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  return (
    <Page crumb="Monitor" title="Storage" demo={settings.demoTelemetry}
      chips={<><Chip>{plural(d.drives.length, 'drive')} · {plural(d.disks.length, 'volume')}</Chip><Chip tone="cyan">{fmtBytes(d.totals.totalBytes, 1)} total</Chip><Chip tone="green"><span className="dot" /> Live</Chip></>}
      actions={<button className="btn primary" onClick={() => navigate('benchmarks')}>Run storage benchmark →</button>}>
      <div className="kpis">
        <Kpi label="Read" series={read} value={fmtRate(d.totals.readBps)} sub="All drives" />
        <Kpi label="Write" series={write} value={fmtRate(d.totals.writeBps)} sub={d.totals.writeBps === undefined && d.disks[0]?.writeBytesPerSec.state !== 'ok' ? d.disks[0]?.writeBytesPerSec.reason : 'All drives'} />
        <Kpi label="Active time" value={sel && num(sel.primary.activePct) !== undefined ? `${num(sel.primary.activePct)!.toFixed(0)}%` : DASH} sub={sel?.name} />
        <Kpi label="Free space" value={fmtBytes(d.totals.freeBytes)} tone={fullPct !== undefined ? levelFor(fullPct, 85, 95) : undefined} sub={`of ${fmtBytes(d.totals.totalBytes)}`} />
        <Kpi label="Hottest drive" series={temps} value={hottest !== undefined ? `${hottest.toFixed(0)} °C` : DASH} sub="Throttles near 80 °C" />
        <Kpi label="Health" value={d.drives.some((x) => health(x) !== undefined) ? (d.drives.every((x) => health(x) !== 'bad' && health(x) !== 'caution') ? 'Good' : 'Check') : DASH} sub={d.drives.some((x) => health(x) !== undefined) ? 'Drive self-report' : 'Needs smartctl / admin'} />
      </div>

      <div className="split hero-row" style={{ marginTop: 14 }}>
        <div className="grid hero-pair" style={{ gridTemplateColumns: 'minmax(0,1fr) 260px' }}>
          <Hero src={ART.storage} alt="Isometric board with NVMe drives, a SATA port and a USB drive" spots={spots} selected={sel?.id} onSelect={setSelId} toolbar={<span className="sub">Click a drive</span>} />
          {sel && (
            <Card>
              <div className="row" style={{ justifyContent: 'space-between' }}><span className="label clip">{sel.name}</span><Chip tone={levelChip(lvl(sel))}>{sel.usedPct !== undefined ? `${(100 - sel.usedPct).toFixed(0)}% free` : DASH}</Chip></div>
              <Gauge value={sel.usedPct} label={sel.usedPct?.toFixed(0)} sub="% used" color={levelColor(lvl(sel))} />
              <Rows rows={[
                ['Type', valueOf(sel.primary.kind) ?? DASH],
                ['Read', fmtRate(num(sel.primary.readBytesPerSec))], ['Write', fmtRate(num(sel.primary.writeBytesPerSec))],
                ['Free', `${fmtBytes(sel.freeBytes)} of ${fmtBytes(sel.totalBytes)}`],
                ['Temperature', num(sel.primary.tempC) !== undefined ? `${num(sel.primary.tempC)!.toFixed(0)} °C` : DASH],
                ['Full in', sel.primary.daysUntilFull ? `~${sel.primary.daysUntilFull.toFixed(0)} days` : DASH],
              ]} />
              <div className="label" style={{ marginTop: 14 }}>{plural(sel.volumes.length, 'volume')} on this drive</div>
              {sel.volumes.map((v) => (
                <div key={v.id} className="row" style={{ justifyContent: 'space-between', marginTop: 6, fontSize: 12 }}>
                  <span className="clip" title={v.mount}>{v.name}</span>
                  <span className="mono sub">{v.mount}</span>
                </div>
              ))}
            </Card>
          )}
        </div>
        <Checks title="Storage checks" checks={d.checks} />
      </div>

      <div className={d.drives.length <= 2 ? 'duo' : undefined}>
      <section>
      <div className="section-title">Drives <span className="sub">speed is per physical drive · click to inspect</span></div>
      <div className="cards">
        {d.drives.map((x) => (
          <ItemCard key={x.id} title={x.name} subtitle={`${plural(x.volumes.length, 'volume')} · ${valueOf(x.primary.kind) ?? 'drive'}`} status={status(x)} level={lvl(x)}
            value={fmtRate(ioOf(x))} unit={ioOf(x) !== undefined ? 'read + write' : undefined} pct={x.usedPct} series={series[x.id]}
            foot={`${fmtBytes(x.freeBytes)} free of ${fmtBytes(x.totalBytes)}`} selected={sel?.id === x.id} onClick={() => setSelId(x.id)} />
        ))}
      </div>
      </section>

      <section>
      <div className="section-title">How storage readings move together</div>
      <div className="cards">
        <Correlation title="Read vs write" a={read} b={write} aLabel="Read" bLabel="Write" note="Total traffic across all drives." />
        <Correlation title="Activity vs temperature" a={temps} b={active} aLabel="Hottest drive" bLabel="Active %" note={temps.some((v) => v !== undefined) ? 'Long heavy writes warm NVMe drives.' : 'No drive temperature sensor on this system.'} />
      </div>
      </section>
      </div>

      <div className="section-title">Volumes <span className="sub">volumes on one drive can share the same free space</span></div>
      <Card>
        <table className="table">
          <thead><tr><th>Volume</th><th>Mount</th><th>Drive</th><th>File system</th><th>Size</th><th>Free</th><th>Health</th></tr></thead>
          <tbody>{d.drives.flatMap((dr) => dr.volumes.map((v) => {
            const sharing = d.disks.filter((x) => (x.spaceId ?? x.id) === (v.spaceId ?? v.id)).length;
            return (
              <tr key={v.id}>
                <td>{v.name}</td>
                <td className="mono sub">{v.mount}</td>
                <td>{dr.name}</td>
                <td>{v.fs ?? DASH}</td>
                <td className="mono">{fmtBytes(num(v.totalBytes))}</td>
                <td className="mono">{fmtBytes(num(v.freeBytes))}{sharing > 1 && <span className="sub"> · shared</span>}</td>
                <td title={v.health.state !== 'ok' ? v.health.reason : undefined}>{valueOf(v.health) ?? DASH}</td>
              </tr>
            );
          }))}</tbody>
        </table>
      </Card>
    </Page>
  );
}
