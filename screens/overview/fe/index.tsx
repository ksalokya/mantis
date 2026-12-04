import { useState } from 'react';
import { DASH, fmtBits, fmtBytes, fmtDuration, fmtNum, fmtRate, levelFor } from '@mantis/core';
import {
  ART, Card, Chip, Empty, Hero, Meter, PageSkeleton, Page, Segmented, Sparkline, levelColor, navigate,
  useSettings, useSeries, useSnapshot, type Spot,
} from '@mantis/ui';
import type { OverviewSnapshot } from '../be';
import { meta } from '../meta';

export default function OverviewPage() {
  const { data: d, error } = useSnapshot<OverviewSnapshot>(meta.id, meta.refreshMs);
  const [settings, setSettings] = useSettings();
  const [view, setView] = useState<'overview' | 'focus'>('overview');
  const tick = d;
  const cpuTemp = useSeries(d?.cpu.tempC, 60, tick);
  const cpuLoad = useSeries(d?.cpu.loadPct, 60, tick);
  const memP = useSeries(d ? (d.memory.usedBytes / d.memory.totalBytes) * 100 : undefined, 60, tick);
  const gpuTemp = useSeries(d?.gpu?.tempC, 60, tick);
  const diskR = useSeries(d?.disk.readBps, 60, tick);
  const diskW = useSeries(d?.disk.writeBps, 60, tick);
  const down = useSeries(d?.net.downBps, 60, tick);
  const up = useSeries(d?.net.upBps, 60, tick);
  const watts = useSeries(d?.power.totalW, 60, tick);
  const procN = useSeries(d?.processCount, 60, tick);

  if (error && !d) return <Empty title="Could not read this system">{error}</Empty>;
  if (!d) return <PageSkeleton />;

  const memPct = (d.memory.usedBytes / d.memory.totalBytes) * 100;
  const pos = ART.positions.overview;
  const spots: Spot[] = [
    { id: 'cpu', x: pos.cpu[0], y: pos.cpu[1], label: 'CPU', value: `${d.cpu.loadPct.toFixed(0)}%${d.cpu.tempC !== undefined ? ` · ${d.cpu.tempC.toFixed(0)}°C` : ''}`, level: levelFor(d.cpu.loadPct, 70, 90) },
    { id: 'memory', x: pos.memory[0], y: pos.memory[1], label: 'RAM', value: `${memPct.toFixed(0)}% · ${fmtBytes(d.memory.usedBytes)}`, level: levelFor(memPct, 80, 92) },
    d.gpu && { id: 'gpu', x: pos.gpu[0], y: pos.gpu[1], label: 'GPU', value: `${d.gpu.loadPct !== undefined ? `${d.gpu.loadPct.toFixed(0)}%` : DASH}${d.gpu.tempC !== undefined ? ` · ${d.gpu.tempC.toFixed(0)}°C` : ''}`, level: levelFor(d.gpu.loadPct, 70, 95) },
    { id: 'storage', x: pos.storage[0], y: pos.storage[1], label: 'Storage', value: `R ${fmtRate(d.disk.readBps)}`, level: d.disk.lowSpace && d.disk.lowSpace.pct < settings.thresholds.diskFreePct ? 'busy' : 'healthy' },
    { id: 'network', x: pos.network[0], y: pos.network[1], label: 'Network', value: `↓ ${fmtBits(d.net.downBps)}`, level: d.net.connected ? 'healthy' : 'none' },
    { id: 'power', x: pos.power[0], y: pos.power[1], label: d.power.battery ? 'Battery' : 'Power', value: d.power.battery ? `${d.power.battery.percent}%` : d.power.totalW !== undefined ? `${d.power.totalW.toFixed(0)} W` : 'Not measured', level: d.power.battery || d.power.totalW !== undefined ? 'normal' : 'none' },
  ].filter(Boolean) as Spot[];

  const g = d.glance;
  const osLabel = d.os.name === 'macos' ? 'macOS' : d.os.name === 'windows' ? 'Windows' : 'Linux';

  return (
    <Page
      title="Overview"
      demo={settings.demoTelemetry}
      chips={<>
        <span className="sub mono">{d.os.host} · {d.os.release}</span>
        <Chip tone="green"><span className="dot" /> Live · {(meta.refreshMs / 1000).toFixed(0)} s</Chip>
        <span className="sub mono">Uptime {fmtDuration(d.os.uptimeSec)}</span>
      </>}
      actions={<Segmented label="Theme" value={settings.theme} onChange={(theme) => setSettings({ theme })} options={[{ value: 'light', label: '☀' }, { value: 'dark', label: '☾' }, { value: 'auto', label: `Auto · ${osLabel}` }]} />}
    >
      {/* Three columns on wide screens; below 1180 px the 3D board takes the full width and the columns sit under it. */}
      <style>{`.ov-grid{display:grid;grid-template-columns:minmax(220px,280px) minmax(0,1fr) minmax(220px,280px);gap:14px}
        .ov-grid>*,.ov-grid .card{min-width:0}.ov-grid td{overflow-wrap:anywhere}.ov-sys{table-layout:fixed;width:100%}.ov-sys td{white-space:normal}.ov-sys td:first-child{width:84px}.ov-hero{display:flex;flex-direction:column;gap:14px;min-width:0}.ov-hero>.hero{flex:1;display:flex;flex-direction:column;justify-content:center}
        .ov-glance{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
        @media (max-width:1180px){.ov-grid{grid-template-columns:1fr 1fr}.ov-hero{grid-column:1/-1;order:-1}}
        @media (max-width:700px){.ov-glance{grid-template-columns:1fr}}
        .ov-col{align-content:start}
        /* Large windows: the board takes the spare height first, then the side cards and the trend lines grow with it. */
        @media (min-width:1600px){
          .page-body>.ov-grid{flex:1 0 auto;grid-template-columns:clamp(280px,17vw,400px) minmax(0,1fr) clamp(280px,17vw,400px)}
          .ov-col{align-content:stretch}
          .ov-spark svg{height:clamp(36px,7vh,100px)}.ov-cores{height:clamp(26px,5vh,72px) !important}
          .ov-col .table td{padding-block:clamp(8px,1vh,14px)}.ov-col .sb-item{padding-block:clamp(5px,.8vh,11px) !important}
          .ov-trend svg{height:clamp(40px,8vh,120px)}
        }`}</style>
      <div className="ov-grid">
        <div className="grid ov-col">
          <Card onClick={() => navigate('cpu')}>
            <div className="row" style={{ justifyContent: 'space-between' }}><span className="label">CPU</span>{d.cpu.tempC !== undefined && <span className="mono" style={{ color: levelColor(levelFor(d.cpu.tempC, 80, 90)) }}>{d.cpu.tempC.toFixed(0)} °C</span>}</div>
            <div className="mono big" style={{ color: 'var(--cyan)', marginTop: 6 }}>{d.cpu.loadPct.toFixed(0)}<span className="sub"> %{d.cpu.mhz ? ` · ${(d.cpu.mhz / 1000).toFixed(2)} GHz` : ''}</span></div>
            <div className="ov-spark"><Sparkline values={cpuLoad} min={0} max={100} /></div>
            <div className="ov-cores" style={{ display: 'flex', gap: 2, alignItems: 'flex-end', height: 26, marginTop: 4 }} aria-label="Per-core load">
              {d.cpu.cores.map((c, i) => <div key={i} title={`Core ${i}: ${c.toFixed(0)}%`} style={{ flex: 1, height: `${Math.max(6, c)}%`, borderRadius: 2, background: levelColor(levelFor(c, 70, 90)) }} />)}
            </div>
            <div className="sub" style={{ marginTop: 4 }}>{d.cpu.threads} threads · per-core load</div>
          </Card>
          <Card onClick={() => navigate('memory')}>
            <div className="label">Memory</div>
            <div className="mono big" style={{ marginTop: 6 }}>{fmtBytes(d.memory.usedBytes)}<span className="sub"> / {fmtBytes(d.memory.totalBytes, 0)} · {memPct.toFixed(0)}%</span></div>
            <div style={{ marginTop: 8 }}><Meter pct={memPct} color={levelColor(levelFor(memPct, 80, 92))} /></div>
            <div className="sub" style={{ marginTop: 6 }}>Cached {fmtBytes(d.memory.cachedBytes)}</div>
          </Card>
          {d.gpu && (
            <Card onClick={() => navigate('gpu')}>
              <div className="label">GPU · {d.gpu.name}</div>
              <div className="mono big" style={{ color: 'var(--orange)', marginTop: 6 }}>{d.gpu.loadPct !== undefined ? d.gpu.loadPct.toFixed(0) : DASH}<span className="sub"> %{d.gpu.vramUsed !== undefined ? ` · VRAM ${fmtBytes(d.gpu.vramUsed)}` : ''}</span></div>
            </Card>
          )}
          <Card onClick={() => navigate('processes')}>
            <div className="row" style={{ justifyContent: 'space-between' }}><span className="label">Active processes</span><span className="mono sub">{d.processCount}</span></div>
            <table className="table" style={{ marginTop: 6 }}><tbody>
              {d.top.map((p) => <tr key={p.pid}><td style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</td><td className="mono" style={{ color: 'var(--cyan)' }}>{p.cpuPct.toFixed(1)}%</td><td className="mono sub">{fmtBytes(p.memBytes)}</td></tr>)}
            </tbody></table>
          </Card>
        </div>

        <div className="ov-hero">
          <Hero
            src={settings.theme === 'light' || document.documentElement.dataset.theme === 'light' ? ART.motherboard.light : ART.motherboard.dark}
            alt="Isometric motherboard with CPU, memory, graphics card, storage and network; each part glows by its live load"
            spots={view === 'overview' ? spots : spots.filter((s) => s.level !== 'none')}
            onSelect={navigate}
            toolbar={<>
              <Segmented label="View" value={view} onChange={setView} options={[{ value: 'overview', label: 'Overview' }, { value: 'focus', label: 'Component focus' }]} />
              <span className="sub">Click a part to open it</span>
            </>}
          />
          {/* At-a-glance row under the board, so the middle column is as tall as its neighbours. */}
          <div className="ov-glance">
            <Card onClick={() => navigate('storage')}>
              <div className="label">Main drive</div>
              {g.volume ? <>
                <div className="mono" style={{ fontSize: 15, marginTop: 6 }}>{fmtBytes(g.volume.totalBytes - g.volume.usedBytes)}<span className="sub"> free of {fmtBytes(g.volume.totalBytes, 0)}</span></div>
                <div style={{ marginTop: 8 }}><Meter pct={(g.volume.usedBytes / g.volume.totalBytes) * 100} color={levelColor(levelFor((g.volume.usedBytes / g.volume.totalBytes) * 100, 100 - settings.thresholds.diskFreePct * 2, 100 - settings.thresholds.diskFreePct))} /></div>
                <div className="sub" style={{ marginTop: 6 }}>{g.volume.name}</div>
              </> : <div className="sub" style={{ marginTop: 6 }}>No drive size reported</div>}
            </Card>
            <Card onClick={() => navigate('network')}>
              <div className="label">Connection</div>
              {g.adapter ? <>
                <div className="mono" style={{ fontSize: 15, marginTop: 6 }}>{g.adapter.ip ?? 'No IPv4'}</div>
                <div className="sub" style={{ marginTop: 6 }}>{g.adapter.kind === 'wifi' ? 'Wi-Fi' : g.adapter.kind === 'ethernet' ? 'Ethernet' : g.adapter.name} · {g.adapter.name}</div>
                <div className="sub">{g.adapter.speedMbps !== undefined ? `Link ${g.adapter.speedMbps >= 1000 ? `${(g.adapter.speedMbps / 1000).toFixed(1)} Gb/s` : `${g.adapter.speedMbps.toFixed(0)} Mb/s`}` : 'Link speed not reported'}</div>
              </> : <div className="sub" style={{ marginTop: 6 }}>Offline</div>}
            </Card>
            <Card onClick={() => navigate('power')}>
              <div className="label">{d.power.battery ? 'Battery' : 'Power'}</div>
              <div className="mono" style={{ fontSize: 15, marginTop: 6 }}>{d.power.battery ? `${d.power.battery.percent}%` : d.power.totalW !== undefined ? `${fmtNum(d.power.totalW)} W` : DASH}</div>
              {d.power.battery && <div style={{ marginTop: 8 }}><Meter pct={d.power.battery.percent} color={levelColor(d.power.battery.percent < 20 ? 'busy' : 'healthy')} /></div>}
              <div className="sub" style={{ marginTop: 6 }}>{d.power.battery ? (d.power.battery.charging ? 'Charging' : d.power.totalW !== undefined ? `On battery · ${fmtNum(d.power.totalW)} W` : 'On battery') : d.power.onAc ? 'On AC power' : 'Power not measured'}</div>
            </Card>
          </div>
        </div>

        <div className="grid ov-col">
          <Card>
            <div className="row" style={{ gap: 12 }}>
              <div className="mono" style={{ width: 54, height: 54, borderRadius: 99, display: 'grid', placeItems: 'center', border: `4px solid ${levelColor(d.health > 85 ? 'healthy' : d.health > 60 ? 'busy' : 'critical')}`, fontWeight: 700 }}>{d.health}</div>
              <div><div className="label">System health</div><b>{d.health > 85 ? 'Good' : d.health > 60 ? 'Needs a look' : 'Problems'}</b><div className="sub">{d.alerts.length ? `${d.alerts.length} warning${d.alerts.length > 1 ? 's' : ''} lower the score` : 'No warnings'}</div></div>
            </div>
          </Card>
          <Card>
            <div className="label">Hardware status</div>
            {d.status.map((s) => (
              <button key={s.id} className="row sb-item" style={{ padding: '5px 0', justifyContent: 'space-between' }} onClick={() => navigate(s.id)}>
                <span className="row"><span className="dot" style={{ color: levelColor(s.level) }} />{s.name}</span>
                <span className="sub" style={{ color: levelColor(s.level) }}>{s.state}</span>
              </button>
            ))}
          </Card>
          <Card>
            <div className="row" style={{ justifyContent: 'space-between' }}><span className="label">Active alerts</span><button className="btn" style={{ padding: '2px 8px' }} onClick={() => navigate('diagnostics')}>View all</button></div>
            {d.alerts.length === 0 && <div className="sub" style={{ marginTop: 8 }}>Nothing needs attention.</div>}
            {d.alerts.map((a) => <div key={a.id} style={{ marginTop: 8 }}><div className="row"><span className="dot" style={{ color: levelColor(a.level) }} /><b style={{ fontSize: 12 }}>{a.title}</b></div><div className="sub">{a.detail}</div></div>)}
          </Card>
          <Card>
            <div className="label">This computer</div>
            <table className="table ov-sys" style={{ marginTop: 6 }}><tbody>
              <tr><td className="sub">Processor</td><td style={{ textAlign: 'right' }}>{d.cpu.model}</td></tr>
              <tr><td className="sub">Threads</td><td className="mono" style={{ textAlign: 'right' }}>{g.cores}</td></tr>
              <tr><td className="sub">Memory</td><td className="mono" style={{ textAlign: 'right' }}>{fmtBytes(g.memoryTotal, 0)}</td></tr>
              {d.gpu && <tr><td className="sub">Graphics</td><td style={{ textAlign: 'right' }}>{d.gpu.name}</td></tr>}
              <tr><td className="sub">System</td><td style={{ textAlign: 'right' }}>{d.os.release}</td></tr>
            </tbody></table>
          </Card>
        </div>
      </div>

      <div className="kpis" style={{ marginTop: 14, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        {[
          { l: 'CPU temperature', v: d.cpu.tempC !== undefined ? `${d.cpu.tempC.toFixed(0)} °C` : DASH, s: cpuTemp, c: 'var(--orange)', id: 'thermals' },
          { l: 'Memory', v: `${memPct.toFixed(0)}%`, s: memP, c: 'var(--blue)', id: 'memory' },
          { l: 'GPU temperature', v: d.gpu?.tempC !== undefined ? `${d.gpu.tempC.toFixed(0)} °C` : DASH, s: gpuTemp, c: 'var(--orange)', id: 'gpu' },
          { l: 'Disk read / write', v: `${fmtRate(d.disk.readBps)}`, s: diskR, s2: diskW, c: 'var(--green)', id: 'storage' },
          { l: 'Network', v: `↓ ${fmtBits(d.net.downBps)} ↑ ${fmtBits(d.net.upBps)}`, s: down, s2: up, c: 'var(--green)', id: 'network' },
          { l: 'CPU load', v: `${d.cpu.loadPct.toFixed(0)}%`, s: cpuLoad, c: 'var(--cyan)', id: 'cpu', fallback: true },
          { l: 'Power draw', v: d.power.totalW !== undefined ? `${fmtNum(d.power.totalW)} W` : DASH, s: watts, c: 'var(--purple)', id: 'power' },
          { l: 'Processes', v: fmtNum(d.processCount), s: procN, c: 'var(--blue)', id: 'processes', fallback: true },
        ]
          // Cards with no reading on this computer are left out; spare cards fill the row instead.
          .filter((k) => k.v !== DASH)
          .filter((k, _i, all) => !('fallback' in k) || all.filter((x) => !('fallback' in x)).length < 6)
          .map((k) => (
          <Card key={k.l} onClick={() => navigate(k.id)}>
            <div className="label">{k.l}</div>
            <div className="mono" style={{ fontSize: 15, marginTop: 4, color: k.v === DASH ? 'var(--faint)' : k.c }}>{k.v}</div>
            <div className="ov-trend" style={{ position: 'relative' }}>
              <Sparkline values={k.s} color={k.c} height={40} />
              {k.s2 && <div style={{ position: 'absolute', inset: 0 }}><Sparkline values={k.s2} color={k.c} height={40} dashed /></div>}
            </div>
          </Card>
        ))}
      </div>
    </Page>
  );
}
