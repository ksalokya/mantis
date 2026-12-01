import type { Reading } from './reading';

export const DASH = '—';

export function fmtBytes(bytes: number | undefined, digits = 1): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return DASH;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (Math.abs(v) >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : digits)} ${units[i]}`;
}

export function fmtRate(bytesPerSec: number | undefined): string {
  return bytesPerSec === undefined ? DASH : `${fmtBytes(bytesPerSec)}/s`;
}

export function fmtBits(bytesPerSec: number | undefined): string {
  if (bytesPerSec === undefined) return DASH;
  const mbps = (bytesPerSec * 8) / 1_000_000;
  return mbps >= 1000 ? `${(mbps / 1000).toFixed(2)} Gb/s` : `${mbps.toFixed(1)} Mb/s`;
}

export function fmtPct(v: number | undefined, digits = 0): string {
  return v === undefined ? DASH : `${v.toFixed(digits)}%`;
}

export function fmtNum(v: number | undefined, digits = 0, unit = ''): string {
  if (v === undefined) return DASH;
  const s = v.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
  return unit ? `${s} ${unit}` : s;
}

export function fmtDuration(sec: number | undefined): string {
  if (sec === undefined) return DASH;
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
}

/** Formats a Reading; shows a dash and a reason-tooltip text for anything that is not a real value. */
export function fmtReading<T>(r: Reading<T> | undefined, f: (v: T) => string): { text: string; note?: string } {
  if (!r) return { text: DASH };
  if (r.state === 'ok') return { text: f(r.value) };
  return { text: DASH, note: r.state === 'unsupported' ? `Not supported: ${r.reason}` : `No reading: ${r.reason}` };
}
