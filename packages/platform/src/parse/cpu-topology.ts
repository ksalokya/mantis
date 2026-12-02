/**
 * Turns the OS's core layout into real core groups:
 *  - Intel hybrid chips (12th gen and later): performance cores and efficiency cores
 *  - AMD Ryzen / EPYC: one group per CCD (the cores that share one L3 cache)
 * Pure functions, so they can be tested with sample data from any machine.
 */
import { unavailable, type CoreGroup, type CpuVendor, type Reading } from '@mantis/core';

/** "0-3,8,10-11" → [0,1,2,3,8,10,11] (Linux cpulist format). */
export function parseCpuList(s: string | undefined): number[] {
  if (!s) return [];
  return s
    .trim()
    .split(',')
    .filter(Boolean)
    .flatMap((part) => {
      const [a, b] = part.split('-').map(Number);
      if (!Number.isFinite(a)) return [];
      return b === undefined ? [a] : Array.from({ length: b - a + 1 }, (_, i) => a + i);
    });
}

const span = (cpus: number[]) => {
  const s = [...cpus].sort((a, b) => a - b);
  return s.length === 1 ? `${s[0]}` : `${s[0]}–${s[s.length - 1]}`;
};

export interface TopologyInput {
  vendor: CpuVendor;
  logicalCpus: number;
  /** Intel hybrid: /sys/devices/cpu_core/cpus and /sys/devices/cpu_atom/cpus. */
  hybrid?: { performance: number[]; efficiency: number[] };
  /** Per logical CPU: the cpulist that shares its L3 cache. */
  l3SharedLists?: (string | undefined)[];
}

const NO_TEMP: Reading<number> = unavailable('No per-group temperature sensor');

export function coreGroups(t: TopologyInput): CoreGroup[] | undefined {
  if (t.hybrid && t.hybrid.performance.length && t.hybrid.efficiency.length) {
    return [
      { id: 'p', label: `Performance cores (CPU ${span(t.hybrid.performance)})`, kind: 'performance', cpus: t.hybrid.performance, tempC: NO_TEMP },
      { id: 'e', label: `Efficiency cores (CPU ${span(t.hybrid.efficiency)})`, kind: 'efficiency', cpus: t.hybrid.efficiency, tempC: NO_TEMP },
    ];
  }
  if (t.l3SharedLists?.length) {
    const seen = new Map<string, number[]>();
    t.l3SharedLists.forEach((list, cpu) => {
      if (!list) return;
      const key = parseCpuList(list).join(',');
      if (!seen.has(key)) seen.set(key, parseCpuList(list));
      void cpu;
    });
    // One L3 for the whole chip is not interesting to show as a "group".
    if (seen.size > 1) {
      const label = t.vendor === 'amd' ? 'CCD' : 'L3 cluster';
      return [...seen.values()]
        .sort((a, b) => a[0] - b[0])
        .map((cpus, i) => ({ id: `ccd${i}`, label: `${label} ${i} (CPU ${span(cpus)})`, kind: 'ccd' as const, cpus, tempC: NO_TEMP }));
    }
  }
  return undefined;
}

/**
 * Intel coretemp reports "Core N" where N is the physical core id, not the logical CPU number.
 * With Hyper-Threading two logical CPUs share one core id, so both get the same temperature.
 */
export function logicalCpusForCoreId(coreIds: (number | undefined)[], coreId: number, packageIds?: (number | undefined)[], pkg = 0): number[] {
  return coreIds.flatMap((id, cpu) => (id === coreId && (packageIds?.[cpu] ?? 0) === pkg ? [cpu] : []));
}
