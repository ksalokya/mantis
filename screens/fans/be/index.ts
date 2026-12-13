import { valueOf, type Check, type FanControlCapability, type FanSensor, type Level, primaryGpu } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';
import { fanStateLabel, type FanState } from '../shared';

export type { FanState } from '../shared';

export interface FanRow extends FanSensor {
  state: FanState;
  level: Level;
  expectedRpm?: [number, number];
  writable: boolean;
}

export interface FansSnapshot {
  fans: FanRow[];
  control: FanControlCapability;
  temps: { cpu?: number; gpu?: number; gpuHot?: number; board?: number; liquid?: number };
  counts: { detected: number; spinning: number; stopped: number; noReading: number; warnings: number };
  checks: Check[];
}

const rpmHist = new Map<string, number[]>();

function classify(f: FanSensor, belowPct: number): { state: FanState; level: Level; expected?: [number, number] } {
  if (f.rpm.state === 'unsupported') return { state: 'unsupported', level: 'none' };
  if (f.connected.state === 'ok' && f.connected.value === false) return { state: 'not-connected', level: 'none' };
  if (f.rpm.state !== 'ok') return { state: 'no-reading', level: 'none' };
  const rpm = f.rpm.value;
  const duty = valueOf(f.dutyPct);
  const list = [...(rpmHist.get(f.id) ?? []), rpm].slice(-60);
  rpmHist.set(f.id, list);
  if (rpm === 0) return duty !== undefined && duty > 20 ? { state: 'not-spinning', level: 'critical' } : { state: 'stopped', level: 'healthy' };
  let expected: [number, number] | undefined;
  if (duty !== undefined && f.maxRpm) {
    const mid = (duty / 100) * f.maxRpm;
    expected = [Math.round(mid * 0.92), Math.round(mid * 1.08)];
    if (rpm < mid * (belowPct / 100)) return { state: 'below-expected', level: 'busy', expected };
  }
  if (list.length >= 20) {
    const mean = list.reduce((a, b) => a + b, 0) / list.length;
    const sd = Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / list.length);
    if (mean > 0 && sd / mean > 0.12) return { state: 'unstable', level: 'busy', expected };
  }
  return { state: 'normal', level: 'normal', expected };
}

export default defineBackend<FansSnapshot>({
  meta,
  async snapshot(ctx) {
    const th = ctx.settings().thresholds;
    const [raw, control, temps, gpus] = await Promise.all([ctx.platform.fans(), ctx.platform.fanControl(), ctx.platform.temperatures(), ctx.platform.gpus()]);
    const fans: FanRow[] = raw.map((f) => {
      const c = classify(f, th.fanBelowCurvePct);
      return { ...f, state: c.state, level: c.level, expectedRpm: c.expected, writable: control.available && control.writableFans.includes(f.id) };
    });

    // Peer check: a GPU fan far slower than its siblings at the same duty is "below expected" even without a max RPM.
    const gpuFans = fans.filter((f) => f.type === 'gpu' && f.state === 'normal');
    const gpuMax = Math.max(0, ...gpuFans.map((f) => valueOf(f.rpm) ?? 0));
    for (const f of gpuFans) if ((valueOf(f.rpm) ?? gpuMax) < gpuMax * (th.fanBelowCurvePct / 100)) { f.state = 'below-expected'; f.level = 'busy'; f.expectedRpm ??= [Math.round(gpuMax * 0.95), Math.round(gpuMax * 1.05)]; }

    const maxOf = (g: string, re?: RegExp) => {
      const v = temps.filter((t) => t.group === g && (!re || re.test(t.label))).map((t) => valueOf(t.tempC)).filter((x): x is number => x !== undefined);
      return v.length ? Math.max(...v) : undefined;
    };
    const g0 = primaryGpu(gpus);
    const t = {
      cpu: maxOf('cpu'),
      gpu: maxOf('gpu', /core|edge|gpu$/i) ?? (g0 ? valueOf(g0.tempC) : undefined),
      gpuHot: maxOf('gpu', /hot|junction/i) ?? (g0 ? valueOf(g0.hotspotC) : undefined),
      board: maxOf('board'),
      liquid: maxOf('liquid'),
    };

    const checks: Check[] = [];
    for (const f of fans) {
      if (f.state === 'below-expected') checks.push({ id: `below-${f.id}`, level: 'busy', title: `${f.label} below expected speed`, detail: `${valueOf(f.rpm)!.toFixed(0)} RPM${f.expectedRpm ? ` vs ${f.expectedRpm[0]}–${f.expectedRpm[1]}` : ''}${valueOf(f.dutyPct) !== undefined ? ` at ${valueOf(f.dutyPct)!.toFixed(0)}% duty` : ''}. Possible causes: dust, a worn bearing or a loose cable.` });
      if (f.state === 'not-spinning') checks.push({ id: `stop-${f.id}`, level: 'critical', title: `${f.label} is not spinning`, detail: `Asked for ${valueOf(f.dutyPct)!.toFixed(0)}% but reports 0 RPM. Check that it is plugged in and not blocked.` });
      if (f.state === 'unstable') checks.push({ id: `unstable-${f.id}`, level: 'busy', title: `${f.label} speed is unstable`, detail: 'RPM swings more than 12% at a steady setting.' });
    }
    if (t.gpuHot !== undefined && t.gpuHot > th.gpuTempC - 5 && fans.some((f) => f.type === 'gpu' && f.state === 'below-expected')) {
      checks.push({ id: 'gpu-hot', level: 'busy', title: 'High GPU hotspot while a GPU fan lags', detail: `${t.gpuHot.toFixed(0)} °C. The slow fan is the likely cause.` });
    }
    const pump = fans.find((f) => f.type === 'pump');
    if (pump) checks.push(pump.state === 'normal' ? { id: 'pump', level: 'healthy', title: 'Pump healthy', detail: `${valueOf(pump.rpm)!.toFixed(0)} RPM steady${t.liquid !== undefined ? `, liquid ${t.liquid.toFixed(1)} °C` : ''}.` } : { id: 'pump', level: 'critical', title: `Pump: ${fanStateLabel(pump.state)}`, detail: 'A stopped pump overheats the CPU within minutes. Check it now.' });
    const missing = fans.filter((f) => ['unsupported', 'no-reading', 'not-connected'].includes(f.state));
    if (missing.length) checks.push({ id: 'missing', level: 'none', title: 'Missing sensors', detail: missing.map((f) => `${f.label}: ${fanStateLabel(f.state).toLowerCase()}`).join(' · ') });
    if (!fans.length) checks.push({ id: 'none', level: 'none', title: 'No fan sensors', detail: control.reason ?? 'This system does not expose fan speeds.' });
    if (!checks.some((c) => c.level === 'busy' || c.level === 'critical') && fans.length) checks.unshift({ id: 'ok', level: 'healthy', title: 'All fans behaving', detail: 'Every readable fan matches its setting.' });

    return {
      fans,
      control,
      temps: t,
      counts: {
        detected: fans.length,
        spinning: fans.filter((f) => (valueOf(f.rpm) ?? 0) > 0).length,
        stopped: fans.filter((f) => f.state === 'stopped').length,
        noReading: missing.length,
        warnings: checks.filter((c) => c.level === 'busy' || c.level === 'critical').length,
      },
      checks,
    };
  },
});
