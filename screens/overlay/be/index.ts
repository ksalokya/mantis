import { diskTotals, fmtBits, fmtNum, fmtRate, valueOf, primaryGpu } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export type WidgetLevel = 'normal' | 'busy' | 'critical';

export interface WidgetValue {
  /** Number for gauges and graphs. */
  n?: number;
  /** Text shown on the widget. Undefined = not measured on this computer. */
  text?: string;
  sub?: string;
  level: WidgetLevel;
}

export interface OverlaySnapshot {
  values: Record<string, WidgetValue>;
  cores: number[];
  top: { name: string; cpuPct: number }[];
  open: boolean;
}

export default defineBackend<OverlaySnapshot>({
  meta,
  async snapshot(ctx) {
    const s = ctx.settings();
    const th = s.thresholds;
    const p = ctx.platform;
    const want = new Set(s.overlay.widgets.map((w) => w.metric));
    const [cpu, mem, gpus, nets, disks, power, procs] = await Promise.all([
      p.cpu(), p.memory(), p.gpus(), p.network(),
      want.has('disk') ? p.disks() : Promise.resolve([]),
      want.has('battery') || want.has('power') ? p.power() : Promise.resolve(undefined),
      want.has('top') ? p.processes() : Promise.resolve([]),
    ]);
    const g = primaryGpu(gpus);
    const real = nets.filter((n) => n.kind !== 'loopback' && n.kind !== 'virtual');
    const sum = (k: 'rxBytesPerSec' | 'txBytesPerSec') => {
      const v = real.map((n) => valueOf(n[k])).filter((x): x is number => x !== undefined);
      return v.length ? v.reduce((a, b) => a + b, 0) : undefined;
    };
    const lv = (v: number | undefined, warn: number, crit: number): WidgetLevel => (v === undefined ? 'normal' : v >= crit ? 'critical' : v >= warn ? 'busy' : 'normal');
    const pct = (v: number | undefined, warn: number, crit: number, sub?: string): WidgetValue => ({ n: v, text: v === undefined ? undefined : `${v.toFixed(0)}%`, sub, level: lv(v, warn, crit) });
    const temp = (v: number | undefined, crit: number): WidgetValue => ({ n: v, text: v === undefined ? undefined : `${v.toFixed(0)}°`, level: lv(v, crit - 10, crit) });
    const memPct = (mem.usedBytes / mem.totalBytes) * 100;
    const down = sum('rxBytesPerSec'), up = sum('txBytesPerSec');
    const dt = diskTotals(disks);
    const bat = power ? valueOf(power.battery) : undefined;
    const watts = power ? valueOf(power.systemDrawW) ?? valueOf(power.measuredTotalW) : undefined;
    const mhz = valueOf(cpu.mhz);

    return {
      values: {
        cpu: pct(cpu.loadPct, 80, th.cpuPct, mhz ? `${(mhz / 1000).toFixed(2)} GHz` : undefined),
        ram: pct(memPct, 85, th.memPct, `${(mem.usedBytes / 2 ** 30).toFixed(1)} GB`),
        gpu: pct(g ? valueOf(g.loadPct) : undefined, 85, 97, g?.name),
        cpuTemp: temp(valueOf(cpu.packageTempC), th.cpuTempC),
        gpuTemp: temp(g ? valueOf(g.tempC) : undefined, th.gpuTempC),
        down: { n: down, text: down === undefined ? undefined : fmtBits(down), level: 'normal' },
        up: { n: up, text: up === undefined ? undefined : fmtBits(up), level: 'normal' },
        disk: { n: dt.readBps !== undefined || dt.writeBps !== undefined ? (dt.readBps ?? 0) + (dt.writeBps ?? 0) : undefined, text: dt.readBps !== undefined ? fmtRate((dt.readBps ?? 0) + (dt.writeBps ?? 0)) : undefined, sub: dt.readBps !== undefined ? `R ${fmtRate(dt.readBps)} · W ${fmtRate(dt.writeBps ?? 0)}` : undefined, level: 'normal' },
        battery: { n: bat?.percent, text: bat ? `${bat.percent}%` : undefined, sub: bat ? (bat.charging ? 'Charging' : 'On battery') : undefined, level: bat && bat.percent < 15 && !bat.charging ? 'critical' : 'normal' },
        power: { n: watts, text: watts === undefined ? undefined : `${fmtNum(watts)} W`, level: 'normal' },
      },
      cores: cpu.cores.map((c) => c.loadPct),
      top: procs.sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 5).map((x) => ({ name: x.name, cpuPct: x.cpuPct })),
      open: ctx.shared.get('overlay:open') === true,
    };
  },
  actions: {
    toggle: {
      // Showing or hiding a window on your own screen needs no confirmation.
      async run(ctx) {
        const open = await ctx.toggleOverlay();
        return { ok: true, message: open ? 'Overlay shown. Ctrl+Shift+M toggles it.' : 'Overlay hidden.' };
      },
    },
  },
});
