import { valueOf, type Check, type CpuInfo } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export interface CpuGroup {
  id: string;
  label: string;
  kind: 'performance' | 'efficiency' | 'ccd' | 'cluster' | 'half';
  cpus: number[];
  loadPct: number;
  tempC?: number;
}

export interface CpuSnapshot {
  cpu: CpuInfo;
  /** Cores split into two halves for the 3D view (labelled by core range, not invented chiplets). */
  /** Real core groups (Intel P/E cores, AMD CCDs, Apple clusters) or, if unknown, two halves. */
  groups: CpuGroup[];
  hottestCore?: { index: number; loadPct: number };
  checks: Check[];
  top: { pid: number; name: string; cpuPct: number; threads?: number; priority?: string }[];
  processCount: number;
  threadCount?: number;
  maxMhzSeen?: number;
}

let maxMhz = 0;

export default defineBackend<CpuSnapshot>({
  meta,
  async snapshot(ctx) {
    const t = ctx.settings().thresholds;
    const [cpu, procs] = await Promise.all([ctx.platform.cpu(), ctx.platform.processes()]);
    const n = cpu.cores.length;
    const half = Math.ceil(n / 2);
    const avgOf = (cpus: number[]) => cpus.reduce((s, i) => s + (cpu.cores[i]?.loadPct ?? 0), 0) / Math.max(1, cpus.length);
    const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
    const name = (cpus: number[]) => (cpus.length === 1 ? `Core ${cpus[0]}` : `Cores ${cpus[0]}–${cpus[cpus.length - 1]}`);
    // Real groups when the OS tells us (Intel P/E cores, AMD CCDs, Apple clusters); otherwise two plain halves.
    const real = valueOf(cpu.groups);
    const groups: CpuGroup[] = real
      ? real.map((g) => ({ id: g.id, label: g.label, kind: g.kind, cpus: g.cpus, loadPct: avgOf(g.cpus), tempC: valueOf(g.tempC) }))
      : [range(0, half), range(half, n)].filter((c) => c.length).map((cpus, i) => ({ id: `g${i}`, label: name(cpus), kind: 'half' as const, cpus, loadPct: avgOf(cpus) }));
    const hottest = [...cpu.cores].sort((a, b) => b.loadPct - a.loadPct)[0];
    const mhz = valueOf(cpu.mhz);
    if (mhz) maxMhz = Math.max(maxMhz, mhz);

    const checks: Check[] = [];
    if (hottest && hottest.loadPct > 90 && cpu.loadPct < 50) {
      checks.push({ id: 'thread', level: 'busy', title: 'One core is doing most of the work', detail: `Core ${hottest.index} is at ${hottest.loadPct.toFixed(0)}% while the average is ${cpu.loadPct.toFixed(0)}%. The app in front is limited by single-core speed, not core count.` });
    } else {
      checks.push({ id: 'thread', level: 'healthy', title: 'Work is spread across cores', detail: `Busiest core ${hottest ? hottest.loadPct.toFixed(0) : 0}%, average ${cpu.loadPct.toFixed(0)}%.` });
    }
    checks.push(
      cpu.loadPct >= t.cpuPct
        ? { id: 'load', level: 'busy', title: 'CPU is very busy', detail: `${cpu.loadPct.toFixed(0)}% overall, above your ${t.cpuPct}% alert level.` }
        : { id: 'load', level: 'healthy', title: 'Load is fine', detail: `${cpu.loadPct.toFixed(0)}% overall.` },
    );
    const pG = groups.find((g) => g.kind === 'performance');
    const eG = groups.find((g) => g.kind === 'efficiency');
    if (pG && eG) {
      checks.push(eG.loadPct > 80 && pG.loadPct < 30
        ? { id: 'hybrid', level: 'busy', title: 'Work is on the efficiency cores', detail: `Efficiency cores ${eG.loadPct.toFixed(0)}%, performance cores ${pG.loadPct.toFixed(0)}%. A power-saving plan or a background app can cause this.` }
        : { id: 'hybrid', level: 'healthy', title: 'Performance and efficiency cores', detail: `P-cores ${pG.loadPct.toFixed(0)}% · E-cores ${eG.loadPct.toFixed(0)}%.` });
    }
    const ccds = groups.filter((g) => g.kind === 'ccd');
    if (ccds.length > 1) {
      checks.push({ id: 'ccd', level: 'normal', title: `${ccds.length} CCDs`, detail: ccds.map((g) => `${g.label.split(' (')[0]} ${g.loadPct.toFixed(0)}%${g.tempC !== undefined ? ` · ${g.tempC.toFixed(0)} °C` : ''}`).join(' · ') });
    }
    const temp = valueOf(cpu.packageTempC);
    checks.push(
      temp === undefined
        ? { id: 'temp', level: 'none', title: 'No temperature reading', detail: cpu.packageTempC.state !== 'ok' ? cpu.packageTempC.reason : '' }
        : temp >= t.cpuTempC
          ? { id: 'temp', level: 'critical', title: 'Running hot', detail: `${temp.toFixed(0)} °C — the CPU may slow itself down to cool off.` }
          : { id: 'temp', level: 'healthy', title: 'No thermal throttling risk', detail: `${temp.toFixed(0)} °C, ${(t.cpuTempC - temp).toFixed(0)} °C below your limit.` },
    );
    if (mhz && maxMhz && mhz < maxMhz * 0.7 && cpu.loadPct > 60) {
      checks.push({ id: 'clock', level: 'busy', title: 'Clock speed dropped under load', detail: `${(mhz / 1000).toFixed(2)} GHz now vs ${(maxMhz / 1000).toFixed(2)} GHz peak this session. Check temperature and power plan.` });
    }
    const la = valueOf(cpu.loadAvg);
    if (la) checks.push({ id: 'queue', level: la[0] > cpu.logicalCores ? 'busy' : 'healthy', title: 'Run queue', detail: `Load average ${la.map((x) => x.toFixed(2)).join(' / ')} for ${cpu.logicalCores} threads.` });

    const top = [...procs].sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 6);
    const threads = procs.reduce((a, p) => a + (valueOf(p.threads) ?? 0), 0);
    return {
      cpu,
      groups,
      hottestCore: hottest && { index: hottest.index, loadPct: hottest.loadPct },
      checks,
      top: top.map((p) => ({ pid: p.pid, name: p.name, cpuPct: p.cpuPct, threads: valueOf(p.threads), priority: valueOf(p.priority) })),
      processCount: procs.length,
      threadCount: threads || undefined,
      maxMhzSeen: maxMhz || undefined,
    };
  },
});
