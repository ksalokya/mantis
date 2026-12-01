/**
 * Pure logic over recorded history: slow moments, summaries, "yesterday"-style time questions
 * and battery wear. No file or OS access, so every rule here is unit-tested.
 */

/** One of the busiest apps at the time of a sample. Same-named processes are added together. */
export interface TopApp {
  /** Name. */
  n: string;
  /** CPU % of the whole computer. */
  c: number;
  /** Memory in MB. */
  m: number;
}

/** One history sample, written by the main process every few seconds. */
export interface HistorySample {
  t: number;
  /** metric id -> value. Missing readings are simply absent, never 0. */
  v: Record<string, number>;
  events?: string[];
  /** Busiest apps. Recorded every 15 s, and on every sample while the computer is busy. */
  top?: TopApp[];
}

export interface AppUse {
  name: string;
  /** Average CPU % over the samples that listed any apps (0 when this app was not among the busiest). */
  avgCpu: number;
  peakCpu: number;
  peakMemMB: number;
}

export interface SlowMoment {
  from: number;
  to: number;
  /** What was at its limit. */
  reasons: ('cpu' | 'memory' | 'heat')[];
  peakCpu?: number;
  peakMem?: number;
  peakTemp?: number;
  apps: AppUse[];
}

export const REASON_LABEL: Record<SlowMoment['reasons'][number], string> = { cpu: 'CPU', memory: 'Memory', heat: 'Heat' };
export const reasonText = (r: SlowMoment['reasons']) => r.map((x, i) => (i && x !== 'cpu' ? REASON_LABEL[x].toLowerCase() : REASON_LABEL[x])).join(' and ');

export interface SlowLimits {
  cpuPct: number;
  memPct: number;
  cpuTempC: number;
}

/** History is written every 5 s; a longer silence than this means Mantis was not running. */
export const HISTORY_GAP_MS = 60_000;

const max = (xs: number[]) => (xs.length ? xs.reduce((a, b) => (b > a ? b : a)) : undefined);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
const vals = (s: HistorySample[], k: string) => s.map((x) => x.v[k]).filter((x): x is number => x !== undefined);

/** Adds up the busiest apps over a set of samples, heaviest first. */
export function appsIn(samples: HistorySample[], limit = 5): AppUse[] {
  const listed = samples.filter((s) => s.top?.length);
  const by = new Map<string, { sum: number; peak: number; mem: number }>();
  for (const s of listed) {
    for (const a of s.top!) {
      const e = by.get(a.n) ?? { sum: 0, peak: 0, mem: 0 };
      e.sum += a.c;
      e.peak = Math.max(e.peak, a.c);
      e.mem = Math.max(e.mem, a.m);
      by.set(a.n, e);
    }
  }
  return [...by].map(([name, e]) => ({ name, avgCpu: e.sum / listed.length, peakCpu: e.peak, peakMemMB: e.mem })).sort((a, b) => b.avgCpu - a.avgCpu).slice(0, limit);
}

/**
 * Finds stretches where the computer was probably slow: CPU, memory or heat at the limit for
 * at least 10 s. Dips shorter than 30 s do not split one stretch in two.
 */
export function findSlowMoments(samples: HistorySample[], lim: SlowLimits, minMs = 10_000): SlowMoment[] {
  // Whole-computer CPU rarely sits at 90 % on many cores; apps already feel slow a bit below the alert limit.
  const cpuLim = Math.max(50, lim.cpuPct - 20);
  const why = (s: HistorySample) => {
    const r: SlowMoment['reasons'] = [];
    if ((s.v['cpu.load'] ?? 0) >= cpuLim) r.push('cpu');
    if ((s.v['mem.used'] ?? 0) >= lim.memPct) r.push('memory');
    if ((s.v['cpu.temp'] ?? 0) >= lim.cpuTempC) r.push('heat');
    return r;
  };
  const groups: HistorySample[][] = [];
  let cur: HistorySample[] | undefined;
  let lastT = 0;
  for (const s of samples) {
    if (!why(s).length) continue;
    if (cur && s.t - lastT <= 30_000) cur.push(s);
    else groups.push((cur = [s]));
    lastT = s.t;
  }
  return groups
    .filter((g) => g[g.length - 1].t - g[0].t >= minMs)
    .map((g) => {
      const from = g[0].t;
      const to = g[g.length - 1].t;
      return {
        from,
        to,
        reasons: (['cpu', 'memory', 'heat'] as const).filter((r) => g.some((s) => why(s).includes(r))),
        peakCpu: max(vals(g, 'cpu.load')),
        peakMem: max(vals(g, 'mem.used')),
        peakTemp: max(vals(g, 'cpu.temp')),
        apps: appsIn(g, 4),
      };
    });
}

export interface HistorySummary {
  from: number;
  to: number;
  samples: number;
  /** How long Mantis was actually recording inside the window. */
  recordedMs: number;
  metrics: Record<string, { avg: number; peak: number; peakAt: number }>;
  apps: AppUse[];
  slow: SlowMoment[];
}

export function recordedMs(samples: HistorySample[]): number {
  let ms = 0;
  for (let i = 1; i < samples.length; i++) {
    const d = samples[i].t - samples[i - 1].t;
    if (d <= HISTORY_GAP_MS) ms += d;
  }
  return ms;
}

export function summarize(samples: HistorySample[], from: number, to: number, lim: SlowLimits): HistorySummary {
  const metrics: HistorySummary['metrics'] = {};
  for (const s of samples) {
    for (const [k, v] of Object.entries(s.v)) {
      const m = metrics[k];
      if (!m || v > m.peak) metrics[k] = { avg: 0, peak: v, peakAt: s.t };
    }
  }
  for (const k of Object.keys(metrics)) metrics[k].avg = mean(vals(samples, k))!;
  return { from, to, samples: samples.length, recordedMs: recordedMs(samples), metrics, apps: appsIn(samples, 6), slow: findSlowMoments(samples, lim) };
}

export interface TimeWindow {
  from: number;
  to: number;
  label: string;
}

const HOUR = 3_600_000;

/**
 * Understands plain time words in a question: "yesterday", "last night", "2 hours ago",
 * "at 3 pm", "this morning", "last week". Undefined when the question is about right now.
 * All times are the computer's local time.
 */
export function parseWhen(question: string, now = Date.now()): TimeWindow | undefined {
  const q = question.toLowerCase();
  const at = (dayOffset: number, h: number, m = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(h, m, 0, 0);
    return d.getTime();
  };
  const win = (from: number, to: number, label: string): TimeWindow | undefined => (from < now ? { from, to: Math.min(to, now), label } : undefined);

  const ago = q.match(/\b(\d+|an?|one|two|three|a few|few)\s*(min(?:ute)?s?|h(?:ou)?rs?|days?)\s+ago\b/);
  if (ago) {
    const n = ({ a: 1, an: 1, one: 1, two: 2, three: 3, few: 3, 'a few': 3 } as Record<string, number>)[ago[1]] ?? Number(ago[1]);
    if (ago[2].startsWith('d')) return win(at(-n, 0), at(-n + 1, 0), n === 1 ? 'yesterday' : `${n} days ago`);
    const unit = ago[2].startsWith('h') ? HOUR : 60_000;
    const mid = now - n * unit;
    const half = unit === HOUR ? HOUR / 2 : 5 * 60_000;
    return win(mid - half, mid + half, `around ${n} ${unit === HOUR ? 'hour' : 'minute'}${n === 1 ? '' : 's'} ago`);
  }
  const last = q.match(/\b(?:last|past)\s+(?:(\d+)\s*)?(min(?:ute)?s?|h(?:ou)?rs?|days?|weeks?)\b/);
  if (last) {
    const n = Number(last[1] ?? 1);
    const [unit, name] = last[2].startsWith('m') ? [60_000, 'minute'] : last[2].startsWith('h') ? [HOUR, 'hour'] : last[2].startsWith('d') ? [24 * HOUR, 'day'] : [7 * 24 * HOUR, 'week'];
    return win(now - n * (unit as number), now, `the last ${n === 1 ? '' : `${n} `}${name}${n === 1 ? '' : 's'}`);
  }

  const day = /\byesterday\b/.test(q) ? -1 : 0;
  const dayName = day ? 'yesterday' : 'today';
  const clock = q.match(/\b(?:at|around|about|near)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/) ?? q.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/);
  if (clock) {
    let h = Number(clock[1]);
    const m = Number(clock[2] ?? 0);
    const ap = clock[3]?.[0];
    if (h <= 23 && m < 60 && !(ap && (h < 1 || h > 12))) {
      if (ap === 'p' && h < 12) h += 12;
      if (ap === 'a' && h === 12) h = 0;
      // "at 3" with no am/pm: the most recent one that has passed.
      if (!ap && h >= 1 && h < 12 && (day === -1 ? h < 7 : at(0, h + 12) <= now)) h += 12;
      let d = day;
      if (!day && at(0, h, m) > now) d = -1; // 11 pm asked in the morning means last night
      const mid = at(d, h, m);
      return win(mid - HOUR / 2, mid + HOUR / 2, `around ${new Date(mid).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} ${d === -1 ? 'yesterday' : 'today'}`);
    }
  }
  if (/\b(last night|overnight)\b/.test(q)) return win(at(-1, 20), at(0, 6), 'last night');
  if (/\bmorning\b/.test(q)) return win(at(day, 5), at(day, 12), day ? 'yesterday morning' : 'this morning') ?? win(at(-1, 5), at(-1, 12), 'yesterday morning');
  if (/\bafternoon\b/.test(q)) return win(at(day, 12), at(day, 18), day ? 'yesterday afternoon' : 'this afternoon') ?? win(at(-1, 12), at(-1, 18), 'yesterday afternoon');
  if (/\bevening\b/.test(q)) return win(at(day, 17), at(day, 23), day ? 'yesterday evening' : 'this evening') ?? win(at(-1, 17), at(-1, 23), 'yesterday evening');
  if (day) return win(at(-1, 0), at(0, 0), 'yesterday');
  if (/\btoday\b/.test(q)) return win(at(0, 0), now, dayName);
  if (/\bthis week\b/.test(q)) return win(now - 7 * 24 * HOUR, now, 'the last 7 days');
  if (/\b(earlier|recently|history|previously|before)\b/.test(q)) return win(now - 24 * HOUR, now, 'the last 24 hours');
  return undefined;
}

/** One battery reading per day, kept for good so wear can be seen over months. */
export interface BatteryDay {
  /** Local date, YYYY-MM-DD. */
  d: string;
  healthPct?: number;
  fullWh?: number;
  cycles?: number;
}

export interface BatteryTrend {
  /** One point per month (the last reading of that month). */
  months: BatteryDay[];
  /** Points of health lost per month. Only given after 30 days of readings — a shorter span is mostly noise. */
  lossPerMonth?: number;
  days: number;
}

export function batteryTrend(log: BatteryDay[]): BatteryTrend {
  const rows = log.filter((x) => x.healthPct !== undefined).sort((a, b) => a.d.localeCompare(b.d));
  const months = [...new Map(rows.map((r) => [r.d.slice(0, 7), r])).values()];
  if (rows.length < 2) return { months, days: rows.length ? 1 : 0 };
  const day = (r: BatteryDay) => Date.parse(`${r.d}T00:00:00Z`) / 86_400_000;
  const days = day(rows[rows.length - 1]) - day(rows[0]);
  if (days < 30) return { months, days };
  // Least-squares slope: one odd reading does not swing the answer.
  const mx = mean(rows.map(day))!;
  const my = mean(rows.map((r) => r.healthPct!))!;
  const den = rows.reduce((a, r) => a + (day(r) - mx) ** 2, 0);
  const slope = rows.reduce((a, r) => a + (day(r) - mx) * (r.healthPct! - my), 0) / den;
  return { months, days, lossPerMonth: Math.max(0, -slope * 30.4) };
}

/** Share of CPU work each app did while on battery. An estimate: the screen and radios are not counted. */
export function batteryUsers(samples: HistorySample[], limit = 6): { name: string; sharePct: number }[] {
  const on = samples.filter((s) => s.v['battery.on'] === 1 && s.top?.length);
  const sums = new Map<string, number>();
  let total = 0;
  for (const s of on) {
    for (const a of s.top!) sums.set(a.n, (sums.get(a.n) ?? 0) + a.c);
    // Work by apps outside the top list still counts toward the total.
    total += Math.max(s.v['cpu.load'] ?? 0, s.top!.reduce((x, a) => x + a.c, 0));
  }
  if (!total) return [];
  return [...sums].map(([name, c]) => ({ name, sharePct: (c / total) * 100 })).sort((a, b) => b.sharePct - a.sharePct).slice(0, limit);
}
