import { batteryTrend, batteryUsers, recordedMs, valueOf, type BatteryTrend, type Check, type PowerInfo } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';

export interface PowerSnapshot {
  power: PowerInfo;
  /** Energy of measured parts since Mantis started, in Wh. */
  sessionWh?: number;
  /** CPU power split by each process's share of CPU time — an estimate, labelled as such. */
  estimatedUsers?: { name: string; watts: number; sharePct: number }[];
  checks: Check[];
  /** Laptops only. */
  battery?: {
    trend: BatteryTrend;
    /** CPU work while on battery, last 7 days. */
    users: { name: string; sharePct: number }[];
    onBatteryMs: number;
  };
}

let battCache: { at: number; value: Promise<PowerSnapshot['battery']> } | undefined;

/** A week of samples is a lot to read, and this changes slowly: once every 5 minutes is plenty. */
function batteryPart(ctx: ScreenContext): Promise<PowerSnapshot['battery']> {
  if (battCache && Date.now() - battCache.at < 300_000) return battCache.value;
  const now = Date.now();
  const value = Promise.all([ctx.history.battery(), ctx.history.query(['cpu.load', 'battery.on'], now - 7 * 86_400_000, now, Infinity)]).then(([log, samples]) => ({
    trend: batteryTrend(log),
    users: batteryUsers(samples),
    onBatteryMs: recordedMs(samples.filter((s) => s.v['battery.on'] === 1)),
  }));
  value.catch(() => (battCache = undefined));
  battCache = { at: now, value };
  return value;
}

let energyWh = 0;
let lastT = 0;

export default defineBackend<PowerSnapshot>({
  meta,
  async snapshot(ctx) {
    const t = ctx.settings().thresholds;
    const [power, procs] = await Promise.all([ctx.platform.power(), ctx.platform.processes()]);
    // Whole-system draw (on battery) beats the sum of the parts that have sensors.
    const total = valueOf(power.systemDrawW) ?? valueOf(power.measuredTotalW);
    const now = Date.now();
    if (total !== undefined && lastT) energyWh += (total * (now - lastT)) / 3_600_000;
    lastT = now;

    const cpuW = valueOf(power.cpuPowerW);
    let estimatedUsers: PowerSnapshot['estimatedUsers'];
    if (cpuW !== undefined) {
      const busy = procs.filter((p) => p.cpuPct > 0.1);
      const sum = busy.reduce((a, p) => a + p.cpuPct, 0) || 1;
      estimatedUsers = busy.sort((a, b) => b.cpuPct - a.cpuPct).slice(0, 6).map((p) => ({ name: p.name, watts: (p.cpuPct / sum) * cpuW, sharePct: (p.cpuPct / sum) * 100 }));
    }

    const checks: Check[] = [];
    const b = valueOf(power.battery);
    if (b) {
      checks.push({ id: 'batt', level: b.percent < 15 && !b.charging ? 'critical' : 'healthy', title: b.charging ? 'Charging' : `On battery · ${b.percent}%`, detail: b.timeRemainingMin ? `About ${Math.floor(b.timeRemainingMin / 60)} h ${b.timeRemainingMin % 60} min left.` : 'Time remaining not reported.' });
      if (b.healthPct !== undefined) checks.push({ id: 'health', level: b.healthPct < t.batteryHealthPct ? 'busy' : 'healthy', title: b.healthPct < t.batteryHealthPct ? 'Battery has worn down' : 'Battery health good', detail: `Holds ${b.healthPct.toFixed(0)}% of its design capacity${b.cycles ? ` after ${b.cycles} cycles` : ''}.` });
    } else {
      checks.push({ id: 'batt', level: 'none', title: 'No battery', detail: power.battery.state !== 'ok' ? power.battery.reason : '' });
    }
    const gpuW = valueOf(power.gpuPowerW);
    if (cpuW !== undefined || gpuW !== undefined) {
      const top = (gpuW ?? 0) > (cpuW ?? 0) ? ['GPU', gpuW] : ['CPU', cpuW];
      checks.push({ id: 'top', level: 'normal', title: `${top[0]} draws the most measured power`, detail: `${(top[1] as number).toFixed(0)} W of ${total?.toFixed(0)} W measured.` });
    }
    const sys = valueOf(power.systemDrawW);
    checks.push(
      sys !== undefined
        ? { id: 'partial', level: 'normal', title: `Whole system draws ${sys.toFixed(1)} W`, detail: 'Measured at the battery, so it includes the screen, drives and everything else.' }
        : { id: 'partial', level: 'none', title: 'Total is partial', detail: 'Only parts with power sensors are added up. Drives, fans, RAM and the board are not measured, so wall power is higher.' },
    );
    const plan = valueOf(power.plan);
    if (plan) checks.push({ id: 'plan', level: 'normal', title: `Power plan: ${plan}`, detail: 'Set by the operating system.' });
    return { power, sessionWh: total !== undefined ? energyWh : undefined, estimatedUsers, checks, battery: b ? await batteryPart(ctx) : undefined };
  },
});
