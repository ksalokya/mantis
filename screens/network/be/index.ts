import { valueOf, type Check, type NetAdapter } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';
import { connectionCounts, defaultGateway, pingMs } from './gateway';

export interface NetworkSnapshot {
  /** Why latency is not measured, when it is not. */
  latencyNote?: string;
  adapters: NetAdapter[];
  primary?: NetAdapter;
  downBps?: number;
  upBps?: number;
  todayDown?: number;
  todayUp?: number;
  gateway?: { ip: string; iface: string; vpn?: string; latencyMs?: number; jitterMs?: number; lossPct: number };
  connections?: { established: number; listening: number; total: number };
  checks: Check[];
}

const pings: (number | undefined)[] = [];
let lastPing = 0;
let noTool = false;
let lastGw: string | undefined;
/** Some routers never answer ping; that is a setting on the router, not packet loss. */
let everAnswered = false;

export default defineBackend<NetworkSnapshot>({
  meta,
  async snapshot(ctx) {
    const adapters = (await ctx.platform.network()).filter((a) => a.kind !== 'loopback');
    const real = adapters.filter((a) => a.kind !== 'virtual');
    const primary = [...real].filter((a) => a.up).sort((a, b) => (valueOf(b.rxTotalBytes) ?? 0) - (valueOf(a.rxTotalBytes) ?? 0))[0];
    const sum = (k: 'rxBytesPerSec' | 'txBytesPerSec') => {
      const v = real.map((a) => valueOf(a[k])).filter((x): x is number => x !== undefined);
      return v.length ? v.reduce((a, b) => a + b, 0) : undefined;
    };

    // Gateway latency: one ping every 5 s, kept as a rolling window of 12.
    const router = ctx.demo ? { ip: '192.168.1.1', iface: 'eth0' } : await defaultGateway();
    const gw = router?.ip;
    if (gw !== lastGw) {
      pings.length = 0; // new network → start counting again
      everAnswered = false;
      lastGw = gw;
    }
    if (gw && !noTool && Date.now() - lastPing > 5000) {
      lastPing = Date.now();
      const r = ctx.demo ? 1 + Math.random() : await pingMs(gw);
      if (r === 'no-tool') noTool = true;
      else {
        pings.push(r === 'lost' ? undefined : r);
        if (r !== 'lost') everAnswered = true;
        if (pings.length > 12) pings.shift();
      }
    }
    const ok = pings.filter((x): x is number => x !== undefined);
    const latency = ok.length ? ok[ok.length - 1] : undefined;
    const jitter = ok.length > 1 ? ok.slice(1).reduce((a, x, i) => a + Math.abs(x - ok[i]), 0) / (ok.length - 1) : undefined;
    const loss = pings.length ? ((pings.length - ok.length) / pings.length) * 100 : 0;
    const connections = await connectionCounts();

    const checks: Check[] = [];
    checks.push(primary ? { id: 'link', level: 'healthy', title: `Connected via ${primary.name}`, detail: `${primary.kind}${valueOf(primary.speedMbps) ? ` · ${valueOf(primary.speedMbps)} Mb/s link` : ''}.` } : { id: 'link', level: 'critical', title: 'No active connection', detail: 'No physical adapter is up.' });
    if (gw && noTool) {
      checks.push({ id: 'gw', level: 'none', title: 'Latency not measured', detail: 'The system ping tool is not available.' });
    } else if (gw && pings.length && !everAnswered) {
      checks.push({ id: 'gw', level: 'none', title: 'Router does not answer ping', detail: `${gw} on ${router!.iface} has not replied yet. Many routers block ping, so latency is not measured.` });
    } else if (gw && pings.length) {
      checks.push(loss > 10 ? { id: 'loss', level: 'busy', title: 'Packets lost to the router', detail: `${loss.toFixed(0)}% of the last ${pings.length} pings failed.` } : { id: 'loss', level: 'healthy', title: 'No packet loss', detail: `To your router (${gw} on ${router!.iface}).` });
      if (latency !== undefined) checks.push({ id: 'lat', level: latency > 20 ? 'busy' : 'healthy', title: latency > 20 ? 'Slow local network' : 'Router latency steady', detail: `${latency.toFixed(1)} ms${jitter !== undefined ? `, jitter ${jitter.toFixed(1)} ms` : ''}.` });
    } else if (!gw) {
      checks.push({ id: 'gw', level: 'none', title: 'Router not found', detail: 'No default gateway — latency is not measured.' });
    }
    if (router && 'vpn' in router && router.vpn) checks.push({ id: 'vpn', level: 'normal', title: `VPN active on ${router.vpn}`, detail: `Latency is measured to your local router on ${router.iface}, not through the VPN.` });
    const errs = real.reduce((a, x) => a + (valueOf(x.errors) ?? 0), 0);
    checks.push({ id: 'errs', level: errs > 100 ? 'busy' : 'healthy', title: errs > 100 ? 'Interface errors' : 'No interface errors', detail: `${errs} errors since boot.` });
    const wifi = real.find((a) => a.kind === 'wifi');
    if (wifi && !wifi.up && primary) checks.push({ id: 'wifi', level: 'idle', title: 'Wi-Fi idle', detail: 'Enabled but not connected.' });

    return {
      adapters,
      primary,
      downBps: sum('rxBytesPerSec'),
      upBps: sum('txBytesPerSec'),
      todayDown: primary ? valueOf(primary.rxTotalBytes) : undefined,
      todayUp: primary ? valueOf(primary.txTotalBytes) : undefined,
      gateway: gw && !noTool && pings.length && everAnswered ? { ip: gw, iface: router!.iface, vpn: router!.vpn, latencyMs: latency, jitterMs: jitter, lossPct: loss } : undefined,
      latencyNote: noTool ? 'The system ping tool is not available' : !gw ? 'No default gateway' : !everAnswered && pings.length ? 'Router does not answer ping' : undefined,
      connections,
      checks,
    };
  },
});
