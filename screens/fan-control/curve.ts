/** Curve math shared by the fan-control BE and FE. No Node or DOM imports. */
import type { CurvePoint, FanGroup } from '@mantis/core';

export const PRESETS: Record<'silent' | 'balanced' | 'performance', CurvePoint[]> = {
  silent: [[30, 30], [55, 32], [70, 50], [82, 80], [90, 100]],
  balanced: [[30, 30], [50, 40], [65, 60], [80, 85], [90, 100]],
  performance: [[30, 40], [45, 55], [60, 75], [72, 92], [85, 100]],
};

export const PRESET_NOTES: Record<keyof typeof PRESETS, string> = {
  silent: 'Quiet until 60 °C. Best for light work.',
  balanced: 'Default. Steady ramp for mixed use.',
  performance: 'Cools early. Louder under load.',
};

export const GROUP_LABEL: Record<FanGroup, string> = { cpu: 'CPU', gpu: 'GPU', chassis: 'Chassis' };

/** Sorts, de-duplicates and clamps points to the safe range. */
export function normalize(points: CurvePoint[], minDuty: number): CurvePoint[] {
  const sorted = [...points]
    .map(([t, d]) => [Math.max(20, Math.min(100, Math.round(t))), Math.max(minDuty, Math.min(100, Math.round(d)))] as CurvePoint)
    .sort((a, b) => a[0] - b[0]);
  const out: CurvePoint[] = [];
  for (const p of sorted) if (!out.length || p[0] > out[out.length - 1][0]) out.push(p);
  // Duty must never go down as temperature rises.
  for (let i = 1; i < out.length; i++) out[i][1] = Math.max(out[i][1], out[i - 1][1]);
  return out;
}

/** Duty for a temperature: linear between points, flat outside them. */
export function dutyAt(points: CurvePoint[], temp: number): number {
  if (!points.length) return 100;
  if (temp <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [t1, d1] = points[i];
    const [t0, d0] = points[i - 1];
    if (temp <= t1) return d0 + ((d1 - d0) * (temp - t0)) / (t1 - t0);
  }
  return points[points.length - 1][1];
}
