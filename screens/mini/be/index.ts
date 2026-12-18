import { byVolumeRank, fmtBits, fmtBytes, primaryGpu, valueOf, type Level } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export interface MiniSnapshot {
  rows: { id: string; label: string; value: string; pct?: number; level: Level; screen: string }[];
  net?: { down: string; up: string };
  battery?: { percent: number; charging: boolean };
  top: { name: string; cpuPct: number; memBytes: number }[];
  overlayOpen: boolean;
}

export default defineBackend<MiniSnapshot>({
  meta,
  async snapshot(ctx) {
    const p = ctx.platform;
    const t = ctx.settings().thresholds;
    const [cpu, mem, gpus, disks, nets, power, procs] = await Promise.all([p.cpu(), p.memory(), p.gpus(), p.disks(), p.network(), p.power(), p.processes()]);
    const lv = (v: number, limit: number): Level => (v >= limit ? 'critical' : v >= limit - 15 ? 'busy' : 'normal');
    const memPct = (mem.usedBytes / mem.totalBytes) * 100;
    const rows: MiniSnapshot['rows'] = [
      { id: 'cpu', label: 'CPU', value: `${cpu.loadPct.toFixed(0)}%`, pct: cpu.loadPct, level: lv(cpu.loadPct, t.cpuPct), screen: 'cpu' },
      { id: 'mem', label: 'Memory', value: `${fmtBytes(mem.usedBytes)} · ${memPct.toFixed(0)}%`, pct: memPct, level: lv(memPct, t.memPct), screen: 'memory' },
    ];
    const g = primaryGpu(gpus);
    const gl = g ? valueOf(g.loadPct) : undefined;
    if (gl !== undefined) rows.push({ id: 'gpu', label: 'GPU', value: `${gl.toFixed(0)}%`, pct: gl, level: 'normal', screen: 'gpu' });
    const d = byVolumeRank(disks)[0];
    const total = d && valueOf(d.totalBytes), free = d && valueOf(d.freeBytes);
    if (total && free !== undefined) rows.push({ id: 'disk', label: 'Disk', value: `${fmtBytes(free, 0)} free`, pct: ((total - free) / total) * 100, level: (free / total) * 100 < t.diskFreePct ? 'critical' : 'normal', screen: 'storage' });
    const real = nets.filter((n) => n.kind !== 'loopback' && n.kind !== 'virtual');
    const sum = (k: 'rxBytesPerSec' | 'txBytesPerSec') => {
      const v = real.map((n) => valueOf(n[k])).filter((x): x is number => x !== undefined);
      return v.length ? v.reduce((a, b) => a + b, 0) : undefined;
    };
    const b = valueOf(power.battery);
    // A browser runs dozens of processes; people think of it as one app.
    const byName = new Map<string, MiniSnapshot['top'][number]>();
    for (const x of procs) {
      const a = byName.get(x.name) ?? { name: x.name, cpuPct: 0, memBytes: 0 };
      a.cpuPct += x.cpuPct;
      a.memBytes += x.memBytes;
      byName.set(x.name, a);
    }
    return {
      rows,
      net: real.length ? { down: fmtBits(sum('rxBytesPerSec')), up: fmtBits(sum('txBytesPerSec')) } : undefined,
      battery: b && { percent: b.percent, charging: b.charging },
      top: [...byName.values()].sort((x, y) => y.cpuPct - x.cpuPct).slice(0, 4),
      overlayOpen: ctx.shared.get('overlay:open') === true,
    };
  },
  actions: {
    open: {
      async run(ctx, a: { screen?: string }) {
        ctx.desktop.openMain(a?.screen);
        return { ok: true, message: '' };
      },
    },
    overlay: {
      async run(ctx) {
        await ctx.toggleOverlay();
        return { ok: true, message: '' };
      },
    },
  },
});
