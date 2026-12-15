/** Metrics written by the main process every 5 s (see apps/desktop/src/main/history-store.ts). */
export const METRICS: { id: string; label: string; unit: string; color: string }[] = [
  { id: 'cpu.load', label: 'CPU utilization', unit: '%', color: 'var(--cyan)' },
  { id: 'cpu.temp', label: 'CPU temperature', unit: '°C', color: 'var(--orange)' },
  { id: 'cpu.power', label: 'CPU power', unit: 'W', color: 'var(--purple)' },
  { id: 'mem.used', label: 'RAM utilization', unit: '%', color: 'var(--blue)' },
  { id: 'gpu.load', label: 'GPU utilization', unit: '%', color: 'var(--orange)' },
  { id: 'gpu.temp', label: 'GPU temperature', unit: '°C', color: 'var(--red)' },
  { id: 'gpu.vram', label: 'VRAM usage', unit: 'GB', color: 'var(--purple)' },
  { id: 'disk.read', label: 'Disk read', unit: 'MB/s', color: 'var(--green)' },
  { id: 'disk.write', label: 'Disk write', unit: 'MB/s', color: 'var(--green)' },
  { id: 'net.down', label: 'Network down', unit: 'Mb/s', color: 'var(--cyan)' },
  { id: 'net.up', label: 'Network up', unit: 'Mb/s', color: 'var(--blue)' },
  { id: 'temp.max', label: 'Hottest sensor', unit: '°C', color: 'var(--red)' },
  { id: 'battery.pct', label: 'Battery', unit: '%', color: 'var(--green)' },
  { id: 'power.draw', label: 'Power draw', unit: 'W', color: 'var(--purple)' },
  { id: 'disk.free', label: 'Free disk space', unit: '%', color: 'var(--blue)' },
];

export const RANGES = { '5m': 5 * 60_000, '15m': 15 * 60_000, '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000 } as const;
export type RangeKey = keyof typeof RANGES;
