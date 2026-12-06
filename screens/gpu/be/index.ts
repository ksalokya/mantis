import { fmtBytes, valueOf, type Check, type FanSensor, type GpuInfo, primaryGpu } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export interface GpuSnapshot {
  gpus: GpuInfo[];
  selected?: GpuInfo;
  fans: FanSensor[];
  /** °C per minute over the last few minutes, from real samples only. */
  hotspotTrend?: number;
  checks: Check[];
}

const hist = new Map<string, { t: number; v: number }[]>();

function trend(id: string, v: number | undefined): number | undefined {
  if (v === undefined) return undefined;
  const now = Date.now();
  const list = (hist.get(id) ?? []).filter((s) => now - s.t < 5 * 60_000);
  list.push({ t: now, v });
  hist.set(id, list);
  if (list.length < 20) return undefined;
  return ((v - list[0].v) / (now - list[0].t)) * 60_000;
}

export default defineBackend<GpuSnapshot>({
  meta,
  async snapshot(ctx, params) {
    const t = ctx.settings().thresholds;
    const [gpus, fans] = await Promise.all([ctx.platform.gpus(), ctx.platform.fans()]);
    const g = gpus.find((x) => x.id === params?.gpu) ?? primaryGpu(gpus);
    const checks: Check[] = [];
    if (!g) return { gpus, fans: [], checks };

    const hot = valueOf(g.hotspotC) ?? valueOf(g.tempC);
    const slope = trend(g.id, hot);
    const load = valueOf(g.loadPct);
    if (hot !== undefined) {
      if (hot >= t.gpuTempC) checks.push({ id: 'hot', level: 'critical', title: 'GPU is hot', detail: `${hot.toFixed(0)} °C, alert at ${t.gpuTempC} °C. Clocks may drop.` });
      else if (slope !== undefined && slope > 0.3 && (load ?? 0) > 50) checks.push({ id: 'hot', level: 'busy', title: 'Temperature rising', detail: `+${slope.toFixed(1)} °C/min under steady load. Check the GPU fans.` });
      else checks.push({ id: 'hot', level: 'healthy', title: 'Temperature fine', detail: `${hot.toFixed(0)} °C.` });
    } else {
      checks.push({ id: 'hot', level: 'none', title: 'No temperature reading', detail: g.tempC.state !== 'ok' ? g.tempC.reason : '' });
    }
    const p = valueOf(g.powerW);
    const pl = valueOf(g.powerLimitW);
    if (p !== undefined && pl) checks.push({ id: 'power', level: p / pl > 0.97 ? 'busy' : 'healthy', title: p / pl > 0.97 ? 'At its power limit' : 'Power headroom', detail: `${p.toFixed(0)} of ${pl.toFixed(0)} W.` });
    const vu = valueOf(g.vramUsedBytes);
    const vt = valueOf(g.vramTotalBytes);
    if (vu !== undefined && vt) checks.push({ id: 'vram', level: vu / vt > 0.92 ? 'busy' : 'healthy', title: vu / vt > 0.92 ? 'Video memory nearly full' : 'Video memory fine', detail: `${fmtBytes(vu)} of ${fmtBytes(vt)} in use.` });
    const gpuFans = fans.filter((f) => f.type === 'gpu');
    const rpms = gpuFans.map((f) => valueOf(f.rpm)).filter((x): x is number => x !== undefined && x > 0);
    if (rpms.length > 1) {
      const max = Math.max(...rpms);
      const slow = gpuFans.find((f) => (valueOf(f.rpm) ?? max) < max * 0.8 && (valueOf(f.rpm) ?? 0) > 0);
      checks.push(slow ? { id: 'fans', level: 'busy', title: `${slow.label} below expected speed`, detail: `${valueOf(slow.rpm)!.toFixed(0)} RPM while the others run near ${max.toFixed(0)} RPM.` } : { id: 'fans', level: 'healthy', title: 'GPU fans in step', detail: `${rpms.length} fans within 20% of each other.` });
    }
    checks.push({ id: 'load', level: (load ?? 0) > 95 ? 'busy' : 'healthy', title: load === undefined ? 'Load not reported' : (load ?? 0) > 95 ? 'GPU fully loaded' : 'Load', detail: load === undefined ? (g.loadPct.state !== 'ok' ? g.loadPct.reason : '') : `${load.toFixed(0)}%.` });
    return { gpus, selected: g, fans: gpuFans, hotspotTrend: slope, checks };
  },
});
