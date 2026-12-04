import { byVolumeRank, diskTotals, fmtBytes, levelFor, valueOf, type Check, type Level, primaryGpu } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export interface OverviewSnapshot {
  os: { name: string; release: string; host: string; uptimeSec: number };
  cpu: { model: string; loadPct: number; cores: number[]; mhz?: number; tempC?: number; threads: number };
  memory: { usedBytes: number; totalBytes: number; cachedBytes?: number; pressurePct?: number };
  gpu?: { name: string; loadPct?: number; tempC?: number; vramUsed?: number; vramTotal?: number };
  disk: { readBps?: number; writeBps?: number; lowSpace?: { name: string; freeBytes: number; pct: number } };
  net: { downBps?: number; upBps?: number; connected: boolean };
  power: { totalW?: number; cpuW?: number; gpuW?: number; battery?: { percent: number; charging: boolean }; onAc?: boolean };
  hotspotC?: number;
  status: { id: string; name: string; level: Level; state: string }[];
  alerts: Check[];
  health: number;
  top: { name: string; pid: number; cpuPct: number; memBytes: number }[];
  processCount: number;
  /** Small "at a glance" cards under the board. */
  glance: {
    volume?: { name: string; usedBytes: number; totalBytes: number };
    adapter?: { name: string; kind: string; ip?: string; speedMbps?: number };
    memoryTotal: number;
    cores: number;
  };
}

export default defineBackend<OverviewSnapshot>({
  meta,
  async snapshot(ctx) {
    const p = ctx.platform;
    const t = ctx.settings().thresholds;
    const [osi, cpu, mem, gpus, disks, nets, power, temps, procs] = await Promise.all([
      p.osInfo(), p.cpu(), p.memory(), p.gpus(), p.disks(), p.network(), p.power(), p.temperatures(), p.processes(),
    ]);
    const g = primaryGpu(gpus);
    const real = nets.filter((n) => n.kind !== 'loopback' && n.kind !== 'virtual');
    const sum = (xs: (number | undefined)[]) => (xs.some((x) => x !== undefined) ? xs.reduce<number>((a, x) => a + (x ?? 0), 0) : undefined);
    const memPct = (mem.usedBytes / mem.totalBytes) * 100;
    // One entry per shared space, named after its main volume (Macintosh HD rather than /nix).
    const spaceSeen = new Set<string>();
    const low = byVolumeRank(disks)
      .filter((d) => !spaceSeen.has(d.spaceId ?? d.id) && !!spaceSeen.add(d.spaceId ?? d.id))
      .map((d) => ({ name: d.name, free: valueOf(d.freeBytes), total: valueOf(d.totalBytes) }))
      .filter((d) => d.free !== undefined && d.total)
      .map((d) => ({ name: d.name, freeBytes: d.free!, pct: (d.free! / d.total!) * 100 }))
      .sort((a, b) => a.pct - b.pct)[0];
    const cpuTemp = valueOf(cpu.packageTempC);
    const gpuTemp = g ? valueOf(g.tempC) : undefined;
    const hottest = Math.max(...temps.map((x) => valueOf(x.tempC) ?? -Infinity));

    const alerts: Check[] = [];
    if (cpu.loadPct >= t.cpuPct) alerts.push({ id: 'cpu-load', level: 'busy', title: 'CPU is very busy', detail: `${cpu.loadPct.toFixed(0)}% across all cores.` });
    if (cpuTemp !== undefined && cpuTemp >= t.cpuTempC) alerts.push({ id: 'cpu-temp', level: 'critical', title: 'CPU is hot', detail: `${cpuTemp.toFixed(0)} °C, limit ${t.cpuTempC} °C.` });
    if (gpuTemp !== undefined && gpuTemp >= t.gpuTempC) alerts.push({ id: 'gpu-temp', level: 'busy', title: 'GPU is hot', detail: `${gpuTemp.toFixed(0)} °C.` });
    if (memPct >= t.memPct) alerts.push({ id: 'mem', level: 'busy', title: 'Memory nearly full', detail: `${memPct.toFixed(0)}% in use.` });
    if (low && low.pct < t.diskFreePct) alerts.push({ id: 'disk', level: 'busy', title: `Low space on ${low.name}`, detail: `${fmtBytes(low.freeBytes)} free (${low.pct.toFixed(0)}%).` });

    const cpuLevel = levelFor(Math.max(cpu.loadPct, cpuTemp !== undefined ? (cpuTemp / t.cpuTempC) * 90 : 0), t.cpuPct * 0.85, t.cpuPct);
    const status = [
      { id: 'cpu', name: 'Processor', level: cpuLevel, state: cpuLevel === 'normal' ? 'Normal' : 'High load' },
      // One level decides both the dot colour and the word, so they always agree.
      ((lv) => ({ id: 'memory', name: 'Memory', level: lv, state: lv === 'critical' ? 'Nearly full' : lv === 'busy' ? 'High' : 'Normal' }))(levelFor(memPct, t.memPct * 0.85, t.memPct)),
      { id: 'gpu', name: 'Graphics', level: g ? levelFor(valueOf(g.loadPct), 70, 95) : ('none' as Level), state: g ? (valueOf(g.loadPct) !== undefined ? `${valueOf(g.loadPct)!.toFixed(0)}% load` : 'No load reading') : 'Not detected' },
      { id: 'storage', name: 'Storage', level: low && low.pct < t.diskFreePct ? ('busy' as Level) : ('normal' as Level), state: low && low.pct < t.diskFreePct ? 'Low space' : 'Normal' },
      { id: 'thermals', name: 'Cooling', level: Number.isFinite(hottest) ? levelFor(hottest, 80, 90) : ('none' as Level), state: Number.isFinite(hottest) ? `Hottest ${hottest.toFixed(0)} °C` : 'No sensors' },
      { id: 'network', name: 'Network', level: real.some((n) => n.up) ? ('healthy' as Level) : ('none' as Level), state: real.some((n) => n.up) ? 'Connected' : 'Offline' },
    ];
    const health = Math.max(0, 100 - alerts.reduce((a, x) => a + (x.level === 'critical' ? 25 : 7), 0));

    return {
      os: { name: osi.os, release: osi.release, host: osi.hostname, uptimeSec: osi.uptimeSec },
      cpu: { model: cpu.model, loadPct: cpu.loadPct, cores: cpu.cores.map((c) => c.loadPct), mhz: valueOf(cpu.mhz), tempC: cpuTemp, threads: cpu.logicalCores },
      memory: { usedBytes: mem.usedBytes, totalBytes: mem.totalBytes, cachedBytes: valueOf(mem.cachedBytes), pressurePct: valueOf(mem.pressurePct) },
      gpu: g && { name: g.name, loadPct: valueOf(g.loadPct), tempC: gpuTemp, vramUsed: valueOf(g.vramUsedBytes), vramTotal: valueOf(g.vramTotalBytes) },
      disk: { readBps: diskTotals(disks).readBps, writeBps: diskTotals(disks).writeBps, lowSpace: low },
      net: { downBps: sum(real.map((n) => valueOf(n.rxBytesPerSec))), upBps: sum(real.map((n) => valueOf(n.txBytesPerSec))), connected: real.some((n) => n.up) },
      power: { totalW: valueOf(power.systemDrawW) ?? valueOf(power.measuredTotalW), cpuW: valueOf(power.cpuPowerW), gpuW: valueOf(power.gpuPowerW), battery: valueOf(power.battery), onAc: valueOf(power.onAc) },
      hotspotC: Number.isFinite(hottest) ? hottest : undefined,
      status,
      alerts,
      health,
      top: procs.sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 5).map((x) => ({ name: x.name, pid: x.pid, cpuPct: x.cpuPct, memBytes: x.memBytes })),
      processCount: procs.length,
      glance: {
        volume: ((v) => (v && valueOf(v.totalBytes) && valueOf(v.freeBytes) !== undefined ? { name: v.name, totalBytes: valueOf(v.totalBytes)!, usedBytes: valueOf(v.totalBytes)! - valueOf(v.freeBytes)! } : undefined))(byVolumeRank(disks)[0]),
        adapter: ((n) => (n ? { name: n.name, kind: n.kind, ip: n.ipv4[0], speedMbps: valueOf(n.speedMbps) } : undefined))(real.find((n) => n.up && n.ipv4.length) ?? real.find((n) => n.up)),
        memoryTotal: mem.totalBytes,
        cores: cpu.logicalCores,
      },
    };
  },
});
