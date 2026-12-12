import { valueOf, type Check, type TempSensor } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export interface ThermalSensor extends TempSensor {
  /** °C per minute, after enough samples. */
  ratePerMin?: number;
  peakC?: number;
  limit: number;
}

export interface ThrottleEvent {
  t: number;
  sensor: string;
  peakC: number;
  seconds: number;
}

export interface ThermalsSnapshot {
  sensors: ThermalSensor[];
  hottest?: ThermalSensor;
  events: ThrottleEvent[];
  checks: Check[];
  /** Why the list may be empty on this OS. */
  note?: string;
}

const hist = new Map<string, { t: number; v: number }[]>();
const peaks = new Map<string, number>();
const over = new Map<string, { since: number; peak: number }>();
const events: ThrottleEvent[] = [];

const defaultLimit = (s: TempSensor, cpu: number, gpu: number) =>
  s.limitC ?? s.criticalC ?? (s.group === 'cpu' ? cpu : s.group === 'gpu' ? gpu : s.group === 'storage' ? 70 : s.group === 'liquid' ? 45 : 85);

export default defineBackend<ThermalsSnapshot>({
  meta,
  async snapshot(ctx) {
    const th = ctx.settings().thresholds;
    const now = Date.now();
    const [raw, gpus, osi] = await Promise.all([ctx.platform.temperatures(), ctx.platform.gpus(), ctx.platform.osInfo()]);
    // GPUs read through vendor tools add their sensors here too.
    for (const g of gpus) {
      if (!raw.some((s) => s.group === 'gpu')) {
        if (g.tempC.state === 'ok') raw.push({ id: `${g.id}:core`, label: `${g.name} core`, group: 'gpu', tempC: g.tempC });
        if (g.hotspotC.state === 'ok') raw.push({ id: `${g.id}:hot`, label: `${g.name} hotspot`, group: 'gpu', tempC: g.hotspotC });
      }
    }
    const sensors: ThermalSensor[] = raw.map((s) => {
      const v = valueOf(s.tempC);
      const limit = defaultLimit(s, th.cpuTempC, th.gpuTempC);
      let ratePerMin: number | undefined;
      if (v !== undefined) {
        const list = (hist.get(s.id) ?? []).filter((x) => now - x.t < 4 * 60_000);
        list.push({ t: now, v });
        hist.set(s.id, list);
        if (list.length >= 20) ratePerMin = ((v - list[0].v) / (now - list[0].t)) * 60_000;
        peaks.set(s.id, Math.max(peaks.get(s.id) ?? -Infinity, v));
        // A sensor at or above its limit for 3+ seconds counts as a throttle event when it cools down again.
        const o = over.get(s.id);
        if (v >= limit) over.set(s.id, { since: o?.since ?? now, peak: Math.max(o?.peak ?? v, v) });
        else if (o) {
          if (now - o.since >= 3000) events.unshift({ t: o.since, sensor: s.label, peakC: o.peak, seconds: Math.round((now - o.since) / 1000) });
          over.delete(s.id);
          if (events.length > 50) events.pop();
        }
      }
      return { ...s, ratePerMin, peakC: peaks.get(s.id), limit };
    });
    const withVal = sensors.filter((s) => valueOf(s.tempC) !== undefined);
    const hottest = [...withVal].sort((a, b) => valueOf(b.tempC)! - valueOf(a.tempC)!)[0];
    const byHeadroom = [...withVal].sort((a, b) => a.limit - valueOf(a.tempC)! - (b.limit - valueOf(b.tempC)!));

    const checks: Check[] = [];
    if (!sensors.length) {
      checks.push({ id: 'none', level: 'none', title: 'No temperature sensors', detail: osi.os === 'macos' ? 'macOS keeps sensors behind the SMC, which apps cannot read without a signed helper.' : osi.os === 'windows' ? 'Windows has no built-in sensor API. Start LibreHardwareMonitor and Mantis will read it.' : 'Load a hwmon driver for your board (e.g. sensors-detect from lm-sensors).' });
    } else {
      const tight = byHeadroom[0];
      if (tight) {
        const head = tight.limit - valueOf(tight.tempC)!;
        checks.push(head <= 0 ? { id: 'limit', level: 'critical', title: `${tight.label} at its limit`, detail: `${valueOf(tight.tempC)!.toFixed(0)} °C, limit ${tight.limit} °C. Expect throttling.` } : { id: 'limit', level: head < 8 ? 'busy' : 'healthy', title: head < 8 ? `${tight.label} close to its limit` : 'Plenty of headroom', detail: `${tight.label}: ${head.toFixed(0)} °C below ${tight.limit} °C.` });
      }
      const rising = withVal.find((s) => (s.ratePerMin ?? 0) > 1);
      checks.push(rising ? { id: 'rising', level: 'busy', title: `${rising.label} rising`, detail: `+${rising.ratePerMin!.toFixed(1)} °C/min.` } : { id: 'rising', level: 'healthy', title: 'Temperatures steady', detail: 'No sensor is climbing quickly.' });
      const missing = sensors.filter((s) => s.tempC.state !== 'ok');
      if (missing.length) checks.push({ id: 'missing', level: 'none', title: `${missing.length} sensor${missing.length > 1 ? 's' : ''} not reporting`, detail: 'Shown as “—”, never as 0 °C.' });
    }
    if (events.length) checks.push({ id: 'events', level: 'busy', title: `${events.length} throttle event${events.length > 1 ? 's' : ''} this session`, detail: `Last: ${events[0].sensor}, ${events[0].seconds} s at up to ${events[0].peakC.toFixed(0)} °C.` });

    return {
      sensors,
      hottest,
      events,
      checks,
      note: !sensors.length ? checks[0].detail : undefined,
    };
  },
});
