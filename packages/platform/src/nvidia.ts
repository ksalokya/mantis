import { ok, unavailable, type GpuInfo, type Reading } from '@mantis/core';
import { run } from './util';

const FIELDS = [
  'index', 'name', 'utilization.gpu', 'temperature.gpu', 'memory.used', 'memory.total',
  'power.draw', 'power.limit', 'clocks.gr', 'fan.speed', 'driver_version',
];

/** Reads NVIDIA GPUs through nvidia-smi (ships with the driver on Windows and Linux). */
export async function nvidiaGpus(): Promise<GpuInfo[] | undefined> {
  let out: string;
  try {
    out = await run('nvidia-smi', [`--query-gpu=${FIELDS.join(',')}`, '--format=csv,noheader,nounits'], 3000);
  } catch {
    return undefined; // no NVIDIA driver — caller falls back
  }
  const num = (s: string | undefined, scale = 1): Reading<number> => {
    const n = Number(s?.trim());
    return s && Number.isFinite(n) ? ok(n * scale, 'vendor') : unavailable('Not reported by nvidia-smi');
  };
  return out
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const c = line.split(',').map((x) => x.trim());
      const mib = 1024 * 1024;
      return {
        id: `nvidia-${c[0]}`,
        name: c[1],
        vendor: 'nvidia' as const,
        loadPct: num(c[2]),
        tempC: num(c[3]),
        hotspotC: unavailable('nvidia-smi does not report the hotspot sensor'),
        vramUsedBytes: num(c[4], mib),
        vramTotalBytes: num(c[5], mib),
        powerW: num(c[6]),
        powerLimitW: num(c[7]),
        clockMHz: num(c[8]),
        fanPct: num(c[9]),
        driver: c[10] ? ok(c[10], 'vendor') : unavailable('Not reported'),
      };
    });
}
