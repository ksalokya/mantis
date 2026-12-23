/** Answers about the past, from the history recorded on this computer. */
import { fmtDuration, reasonText, summarize, type HistorySummary, type TimeWindow } from '@mantis/core';
import type { ScreenContext } from '@mantis/platform';
import type { Answer } from './analyze';

const METRICS = ['cpu.load', 'cpu.temp', 'mem.used', 'gpu.load', 'gpu.temp', 'disk.read', 'disk.write', 'net.down', 'net.up', 'battery.pct', 'power.draw'];
const LABEL: Record<string, [string, string]> = {
  'cpu.load': ['CPU use', '%'], 'cpu.temp': ['CPU temperature', ' °C'], 'mem.used': ['Memory use', '%'], 'gpu.load': ['GPU use', '%'], 'gpu.temp': ['GPU temperature', ' °C'],
  'disk.read': ['Disk read', ' MB/s'], 'disk.write': ['Disk write', ' MB/s'], 'net.down': ['Download', ' Mb/s'], 'net.up': ['Upload', ' Mb/s'], 'battery.pct': ['Battery level', '%'], 'power.draw': ['Power draw', ' W'],
};
const time = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

export async function historyFor(ctx: ScreenContext, w: { from: number; to: number }): Promise<HistorySummary> {
  return summarize(await ctx.history.query(METRICS, w.from, w.to, Infinity), w.from, w.to, ctx.settings().thresholds);
}

/** The recorded history as plain lines for an AI model. App names are left out unless the user allows them. */
export function historyLines(s: HistorySummary, label: string, names: boolean): string[] {
  if (!s.samples) return [`History for ${label}: nothing was recorded (Mantis was not running).`];
  const out = [`History for ${label} (Mantis was recording for ${fmtDuration(s.recordedMs / 1000)} of it):`];
  for (const [k, m] of Object.entries(s.metrics)) if (LABEL[k]) out.push(`- ${LABEL[k][0]}: average ${m.avg.toFixed(0)}${LABEL[k][1]}, highest ${m.peak.toFixed(0)}${LABEL[k][1]} at ${time(m.peakAt)}`);
  if (names && s.apps.length) out.push(`- Busiest apps by average CPU: ${s.apps.map((a) => `${a.name} ${a.avgCpu.toFixed(1)}% (highest ${a.peakCpu.toFixed(0)}%, up to ${a.peakMemMB} MB memory)`).join('; ')}`);
  if (!names) out.push('- App names were recorded but the user has not shared them. If they matter, say the user can allow app names below the chat.');
  for (const m of s.slow.slice(-10)) out.push(`- Slow from ${time(m.from)} for ${Math.max(1, Math.round((m.to - m.from) / 60_000))} min (${m.reasons.join(', ')} at the limit)${names && m.apps[0] ? `, mostly ${m.apps[0].name}` : ''}`);
  if (!s.slow.length) out.push('- No slow moments in this time.');
  return out;
}

/** The built-in answer, with no AI model. */
export async function answerHistory(ctx: ScreenContext, question: string, w: TimeWindow, names: boolean): Promise<Answer> {
  const s = await historyFor(ctx, w);
  const base = { question, topic: 'history' as const, ruledOut: [], basedOn: `Recorded history, ${w.label}` };
  const open = { label: 'See it on the timeline', screen: 'history', kind: 'review' as const };
  if (!s.samples) return { ...base, summary: `Nothing was recorded for ${w.label}. Mantis can only look back at times it was running.`, confidence: 'low', measurements: [], causes: [], actions: [open] };

  const q = question.toLowerCase();
  const about = /memory|\bram\b/.test(q) ? 'mem' : /hot|temp|heat/.test(q) ? 'temp' : /gpu|graphics/.test(q) ? 'gpu' : 'cpu';
  const cap = w.label[0].toUpperCase() + w.label.slice(1);
  const top = s.apps[0];
  const m = s.metrics;
  let summary: string;
  if (about === 'mem' && m['mem.used']) {
    const big = names ? [...s.apps].sort((a, b) => b.peakMemMB - a.peakMemMB)[0] : undefined;
    summary = `${cap}, memory use was ${m['mem.used'].avg.toFixed(0)}% on average and reached ${m['mem.used'].peak.toFixed(0)}% at ${time(m['mem.used'].peakAt)}.${big ? ` Of the busiest apps, ${big.name} held the most (up to ${(big.peakMemMB / 1024).toFixed(1)} GB).` : ''}`;
  } else if (about === 'temp') {
    summary = m['cpu.temp'] ? `${cap}, the CPU was ${m['cpu.temp'].avg.toFixed(0)} °C on average and reached ${m['cpu.temp'].peak.toFixed(0)} °C at ${time(m['cpu.temp'].peakAt)}.` : `${cap}, no temperature was recorded: this computer does not report one.`;
  } else if (about === 'gpu') {
    summary = m['gpu.load'] ? `${cap}, the GPU was ${m['gpu.load'].avg.toFixed(0)}% busy on average and reached ${m['gpu.load'].peak.toFixed(0)}% at ${time(m['gpu.load'].peakAt)}. Mantis does not record which app used it.` : `${cap}, no GPU reading was recorded.`;
  } else {
    summary = `${cap}, ${!names ? 'app names are hidden by your settings.' : top ? `${top.name} used the most CPU: ${top.avgCpu.toFixed(1)}% on average, ${top.peakCpu.toFixed(0)}% at its highest.` : 'no app list was recorded.'}${m['cpu.load'] ? ` The whole CPU averaged ${m['cpu.load'].avg.toFixed(0)}%.` : ''}`;
  }
  return {
    ...base,
    summary,
    confidence: s.recordedMs > (w.to - w.from) * 0.5 ? 'high' : 'medium',
    measurements: [
      ...['cpu.load', 'mem.used', 'cpu.temp', 'gpu.load'].filter((k) => m[k]).map((k) => ({ label: LABEL[k][0], value: `avg ${m[k].avg.toFixed(0)}${LABEL[k][1]} · max ${m[k].peak.toFixed(0)}${LABEL[k][1]}` })),
      ...(names ? s.apps : []).slice(0, 4).map((a) => ({ label: a.name, value: `${a.avgCpu.toFixed(1)}% CPU · ${(a.peakMemMB / 1024).toFixed(1)} GB` })),
      { label: 'Recorded', value: fmtDuration(s.recordedMs / 1000) },
    ],
    causes: s.slow.slice(-5).reverse().map((x) => `Slow at ${time(x.from)} for ${Math.max(1, Math.round((x.to - x.from) / 60_000))} min: ${reasonText(x.reasons)} at the limit${names && x.apps[0] ? `, mostly ${x.apps[0].name}` : ''}.`),
    actions: [open],
  };
}
