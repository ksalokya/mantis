import { useState } from 'react';
import { DASH, fmtBits, fmtBytes, valueOf } from '@mantis/core';
import {
  ART, Card, Checks, Chip, Correlation, Empty, Gauge, Hero, ItemCard, Kpi, Page, PageSkeleton, Rows,
  useSeries, useSeriesMap, useSettings, useSnapshot, type Spot,
} from '@mantis/ui';
import type { NetworkSnapshot } from '../be';
import { meta } from '../meta';

const SPOT_BY_KIND: Record<string, string> = { ethernet: 'eth', wifi: 'wifi', bluetooth: 'bt', virtual: 'veth' };

export default function NetworkPage() {
  const { data: d, error } = useSnapshot<NetworkSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const [selId, setSelId] = useState<string>();
  const down = useSeries(d?.downBps, 60, d);
  const up = useSeries(d?.upBps, 60, d);
  const lat = useSeries(d?.gateway?.latencyMs, 60, d);
  const jit = useSeries(d?.gateway?.jitterMs, 60, d);
  const conns = useSeries(d?.connections?.established, 60, d);
  const per = useSeriesMap(Object.fromEntries((d?.adapters ?? []).map((a) => [a.id, valueOf(a.rxBytesPerSec)])), 40, d);

  if (error && !d) return <Empty title="Could not read network adapters">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const sel = d.adapters.find((a) => a.id === selId) ?? d.primary ?? d.adapters[0];
  const pos = ART.positions.network3d;
  const used = new Set<string>();
  const spots: Spot[] = [];
  for (const a of d.adapters) {
    const key = SPOT_BY_KIND[a.kind];
    if (!key || used.has(key)) continue;
    used.add(key);
    spots.push({ id: a.id, x: pos[key][0], y: pos[key][1], label: a.name, value: a.up ? `${fmtBits(valueOf(a.rxBytesPerSec))} down` : 'not connected', level: a.up ? 'healthy' : 'none' });
  }
  if (d.gateway) spots.push({ id: 'router', x: pos.router[0], y: pos.router[1], label: 'Router', value: d.gateway.latencyMs !== undefined ? `${d.gateway.latencyMs.toFixed(1)} ms ping` : 'no reply', level: d.gateway.latencyMs !== undefined ? 'healthy' : 'busy' });

  return (
    <Page crumb="Monitor" title="Network" demo={settings.demoTelemetry}
      chips={<>{d.primary && <Chip>{d.primary.name}{valueOf(d.primary.speedMbps) ? ` · ${valueOf(d.primary.speedMbps)! >= 1000 ? `${valueOf(d.primary.speedMbps)! / 1000} Gbps` : `${valueOf(d.primary.speedMbps)} Mbps`}` : ''}</Chip>}<Chip tone="green"><span className="dot" /> Live</Chip></>}>
      <div className="kpis">
        <Kpi label="Download" series={down} value={fmtBits(d.downBps)} tone="healthy" />
        <Kpi label="Upload" series={up} value={fmtBits(d.upBps)} />
        <Kpi label="Router latency" series={lat} value={d.gateway?.latencyMs !== undefined ? `${d.gateway.latencyMs.toFixed(1)} ms` : DASH} sub={d.gateway ? `to ${d.gateway.ip} on ${d.gateway.iface}` : d.latencyNote ?? 'Measuring'} />
        <Kpi label="Packet loss" value={d.gateway ? `${d.gateway.lossPct.toFixed(1)}%` : DASH} tone={d.gateway && d.gateway.lossPct > 5 ? 'busy' : undefined} sub={d.gateway?.jitterMs !== undefined ? `Jitter ${d.gateway.jitterMs.toFixed(1)} ms` : undefined} />
        <Kpi label="Connections" series={conns} value={d.connections ? `${d.connections.established} TCP` : DASH} sub={d.connections ? `${d.connections.listening} listening` : undefined} />
        <Kpi label="Since boot" value={fmtBytes(d.todayDown)} sub={`↑ ${fmtBytes(d.todayUp)}`} />
      </div>

      <div className="split hero-row" style={{ marginTop: 14 }}>
        <div className="grid hero-pair" style={{ gridTemplateColumns: 'minmax(0,1fr) 240px' }}>
          <Hero src={ART.network} alt="Isometric network card, Wi-Fi module, Bluetooth and router" spots={spots} selected={sel?.id} onSelect={(id) => id !== 'router' && setSelId(id)} toolbar={<span className="sub">Click an adapter</span>} />
          {sel && (
            <Card>
              <div className="row" style={{ justifyContent: 'space-between' }}><span className="label">{sel.name}</span><Chip tone={sel.up ? 'green' : 'muted'}>{sel.up ? 'Connected' : 'Down'}</Chip></div>
              <Gauge value={valueOf(sel.rxBytesPerSec) !== undefined && valueOf(sel.speedMbps) ? ((valueOf(sel.rxBytesPerSec)! * 8) / 1e6 / valueOf(sel.speedMbps)!) * 100 : undefined}
                label={valueOf(sel.rxBytesPerSec) !== undefined ? ((valueOf(sel.rxBytesPerSec)! * 8) / 1e6).toFixed(1) : undefined} sub={`Mb/s down · ↑ ${fmtBits(valueOf(sel.txBytesPerSec))}`} color="var(--green)" />
              <Rows rows={[['Type', sel.kind], ['IPv4', sel.ipv4.join(', ') || DASH], ['IPv6', sel.ipv6[0] ? `${sel.ipv6[0].slice(0, 18)}…` : DASH], ['MAC', sel.mac ?? DASH], ['Link', valueOf(sel.speedMbps) ? `${valueOf(sel.speedMbps)} Mb/s` : DASH], ['Errors', String(valueOf(sel.errors) ?? DASH)]]} />
            </Card>
          )}
        </div>
        <Checks title="Network checks" checks={d.checks} />
      </div>

      <div className="section-title">Adapters <span className="sub">click to inspect</span></div>
      <div className="cards">
        {d.adapters.map((a) => (
          <ItemCard key={a.id} title={a.name} subtitle={a.kind} status={a.up ? 'Connected' : 'Not connected'} level={a.up ? 'healthy' : 'none'} value={a.up ? fmtBits(valueOf(a.rxBytesPerSec)) : DASH} unit={a.up ? 'down' : undefined}
            series={per[a.id]} foot={a.up ? `↑ ${fmtBits(valueOf(a.txBytesPerSec))} · ${valueOf(a.errors) ?? 0} errors` : a.ipv4[0] ?? ''} selected={sel?.id === a.id} onClick={() => setSelId(a.id)} />
        ))}
      </div>

      <div className="section-title">How network readings move together</div>
      <div className="cards">
        <Correlation title="Download vs latency" a={lat} b={down} aLabel="Latency" bLabel="Download" note="Latency that climbs with downloads means the link is saturated." />
        <Correlation title="Upload vs download" a={up} b={down} aLabel="Upload" bLabel="Download" note="Both directions on all physical adapters." />
        <Correlation title="Jitter vs connections" a={jit} b={conns} aLabel="Jitter" bLabel="Connections" note="Many open connections can add jitter." />
      </div>
      <div className="sub" style={{ marginTop: 12 }}>Mantis only pings your own router to measure latency. It does not contact anything on the internet.</div>
    </Page>
  );
}
