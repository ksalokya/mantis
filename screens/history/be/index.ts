import { findSlowMoments, type HistorySample, type SlowMoment } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';
import { METRICS, RANGES, type RangeKey } from '../metrics';

export interface HistorySnapshot {
  range: RangeKey;
  from: number;
  to: number;
  samples: HistorySample[];
  events: { t: number; label: string }[];
  /** Average of each metric before and after the last snapshot mark (or first vs second half of the range). */
  compare: { metric: string; before?: number; after?: number }[];
  compareLabel: string;
  /** Stretches when the computer was at its limit, newest first. */
  slow: SlowMoment[];
  slowSpan: '24h' | '7d';
  storageBytes: number;
  retentionDays: number;
}

const avg = (xs: (number | undefined)[]) => {
  const v = xs.filter((x): x is number => x !== undefined);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined;
};

let snapCount = 0;

/** Reading a day of samples takes a moment, so the list is refreshed at most every 30 s. */
let slowCache: { key: string; at: number; value: Promise<SlowMoment[]> } | undefined;
function slowMoments(ctx: ScreenContext, span: '24h' | '7d'): Promise<SlowMoment[]> {
  const lim = ctx.settings().thresholds;
  const key = `${span}|${lim.cpuPct}|${lim.memPct}|${lim.cpuTempC}`;
  if (slowCache?.key === key && Date.now() - slowCache.at < 30_000) return slowCache.value;
  const now = Date.now();
  const value = ctx.history.query(['cpu.load', 'mem.used', 'cpu.temp'], now - RANGES[span], now, Infinity).then((s) => findSlowMoments(s, lim).reverse().slice(0, 50));
  value.catch(() => (slowCache = undefined));
  slowCache = { key, at: now, value };
  return value;
}

export default defineBackend<HistorySnapshot>({
  meta,
  async snapshot(ctx, params) {
    const range = (params?.range as RangeKey) in RANGES ? (params!.range as RangeKey) : '1h';
    // A window in the past (scrolled back, or a slow moment that was opened), else "until now".
    const now = Date.now();
    const pf = Number(params?.from), pt = Number(params?.to);
    const fixed = Number.isFinite(pf) && Number.isFinite(pt) && pt > pf && pt - pf <= RANGES['7d'];
    const to = fixed ? Math.min(pt, now) : now;
    const from = fixed ? pf : to - RANGES[range];
    const slowSpan = range === '7d' ? '7d' : '24h';
    const ids = METRICS.map((m) => m.id);
    const samples = await ctx.history.query(ids, from, to, 600);
    const events = samples.flatMap((s) => (s.events ?? []).map((label) => ({ t: s.t, label })));
    const snaps = events.filter((e) => e.label.startsWith('Snapshot'));
    const pivot = snaps.length ? snaps[snaps.length - 1].t : from + (to - from) / 2;
    const compare = ids.map((m) => ({
      metric: m,
      before: avg(samples.filter((s) => s.t < pivot).map((s) => s.v[m])),
      after: avg(samples.filter((s) => s.t >= pivot).map((s) => s.v[m])),
    })).filter((c) => c.before !== undefined || c.after !== undefined);
    return {
      range, from, to, samples, events, compare, slowSpan,
      slow: await slowMoments(ctx, slowSpan),
      compareLabel: snaps.length ? `Before vs after “${snaps[snaps.length - 1].label}”` : 'First half vs second half of the range',
      storageBytes: await ctx.history.sizeBytes(),
      retentionDays: ctx.settings().historyDays,
    };
  },
  actions: {
    snapshot: {
      async run(ctx, a: { note?: string }) {
        snapCount += 1;
        const label = `Snapshot ${String.fromCharCode(64 + snapCount)}${a?.note ? ` — ${a.note}` : ''}`;
        ctx.history.mark(label);
        return { ok: true, message: `${label} marked. Compare before and after in the table below.` };
      },
    },
    exportCsv: {
      // Exports the window on screen: the same rules as the snapshot, so a window in the past exports that window.
      async run(ctx, a: { range: RangeKey; from?: number; to?: number }) {
        const range = (a?.range as RangeKey) in RANGES ? a.range : '1h';
        const now = Date.now();
        const pf = Number(a?.from), pt = Number(a?.to);
        const fixed = Number.isFinite(pf) && Number.isFinite(pt) && pt > pf && pt - pf <= RANGES['7d'];
        const to = fixed ? Math.min(pt, now) : now;
        const from = fixed ? pf : to - RANGES[range];
        const ids = METRICS.map((m) => m.id);
        const samples = await ctx.history.query(ids, from, to, 100_000);
        const csv = ['time,' + ids.join(','), ...samples.map((s) => [new Date(s.t).toISOString(), ...ids.map((m) => s.v[m] ?? '')].join(','))].join('\n');
        const stamp = (t: number) => new Date(t).toISOString().slice(0, 16).replace(':', '');
        const file = await ctx.saveFile(fixed ? `mantis-history-${stamp(from)}-to-${stamp(to)}.csv` : `mantis-history-${range}.csv`, csv);
        return file ? { ok: true, message: `Saved to ${file}` } : { ok: false, message: 'Export cancelled.' };
      },
    },
  },
});
