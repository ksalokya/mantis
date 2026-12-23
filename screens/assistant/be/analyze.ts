import { fmtBytes, valueOf, primaryGpu, parseWhen } from '@mantis/core';
import type { ScreenContext } from '@mantis/platform';
import { answerHistory } from './history';

export type Topic = 'stutter' | 'cpu' | 'memory' | 'storage' | 'thermal' | 'general' | 'history';

export interface Answer {
  question: string;
  topic: Topic;
  summary: string;
  confidence: 'high' | 'medium' | 'low';
  measurements: { label: string; value: string; warn?: boolean }[];
  causes: string[];
  ruledOut: string[];
  actions: { label: string; screen: string; kind: 'review' | 'manual' }[];
  basedOn: string;
}

export function topicOf(q: string): Topic {
  const s = q.toLowerCase();
  if (/stutter|lag|fps|frame|choppy|game/.test(s)) return 'stutter';
  if (/hot|temp|thermal|throttl|fan/.test(s)) return 'thermal';
  if (/memory|ram|leak|swap|page/.test(s)) return 'memory';
  if (/ssd|disk|drive|storage|slow load|space/.test(s)) return 'storage';
  if (/cpu|processor|using|slow|busy/.test(s)) return 'cpu';
  return 'general';
}

/**
 * Explains what the readings show. It runs entirely on this computer, reads metrics only,
 * and can never change anything: every suggested action opens the screen where you decide.
 */
export async function analyze(ctx: ScreenContext, question: string, names: boolean): Promise<Answer> {
  const when = parseWhen(question);
  return when ? answerHistory(ctx, question, when, names) : liveAnswer(ctx, question, names);
}

/** The state right now, whatever time the question mentions. App names appear only when `names` is true. */
export async function liveAnswer(ctx: ScreenContext, question: string, names: boolean): Promise<Answer> {
  const topic = topicOf(question);
  const p = ctx.platform;
  const th = ctx.settings().thresholds;
  const [cpu, mem, gpus, disks, fans, procs] = await Promise.all([p.cpu(), p.memory(), p.gpus(), p.disks(), p.fans(), p.processes()]);
  const since = Date.now() - 10 * 60_000;
  const hist = await ctx.history.query(['cpu.load', 'cpu.temp', 'gpu.temp', 'gpu.load', 'mem.used', 'disk.read', 'temp.max'], since, Date.now(), 120);
  const peak = (m: string) => Math.max(...hist.map((s) => s.v[m] ?? -Infinity));
  const g = primaryGpu(gpus);
  const memPct = (mem.usedBytes / mem.totalBytes) * 100;
  const top = [...procs].sort((a, b) => b.cpuPct - a.cpuPct)[0];
  const busiestCore = Math.max(...cpu.cores.map((c) => c.loadPct));
  const cpuT = valueOf(cpu.packageTempC);
  const gT = g ? valueOf(g.hotspotC) ?? valueOf(g.tempC) : undefined;
  const slowFan = fans.find((f) => {
    const r = valueOf(f.rpm), d = valueOf(f.dutyPct);
    return r !== undefined && d !== undefined && f.maxRpm && r < (d / 100) * f.maxRpm * (th.fanBelowCurvePct / 100);
  });
  const lowDisk = disks.find((d) => valueOf(d.freeBytes) !== undefined && valueOf(d.totalBytes) && (valueOf(d.freeBytes)! / valueOf(d.totalBytes)!) * 100 < th.diskFreePct);

  const m: Answer['measurements'] = [
    { label: 'CPU now', value: `${cpu.loadPct.toFixed(0)}% · busiest core ${busiestCore.toFixed(0)}%`, warn: busiestCore > 90 },
    { label: 'CPU temp', value: cpuT !== undefined ? `${cpuT.toFixed(0)} °C` : 'not reported', warn: cpuT !== undefined && cpuT >= th.cpuTempC },
    { label: 'Memory', value: `${memPct.toFixed(0)}% · ${fmtBytes(mem.availableBytes)} free`, warn: memPct >= th.memPct },
  ];
  if (g) m.push({ label: 'GPU', value: `${valueOf(g.loadPct)?.toFixed(0) ?? '—'}% · ${gT !== undefined ? `${gT.toFixed(0)} °C` : 'no temp'}`, warn: gT !== undefined && gT >= th.gpuTempC });
  if (slowFan) m.push({ label: slowFan.label, value: `${valueOf(slowFan.rpm)!.toFixed(0)} RPM at ${valueOf(slowFan.dutyPct)!.toFixed(0)}%`, warn: true });
  if (hist.length) m.push({ label: 'Last 10 min peak', value: `CPU ${Number.isFinite(peak('cpu.load')) ? peak('cpu.load').toFixed(0) : '—'}% · hottest ${Number.isFinite(peak('temp.max')) ? `${peak('temp.max').toFixed(0)} °C` : '—'}` });

  const causes: string[] = [];
  const ruled: string[] = [];
  const actions: Answer['actions'] = [];
  const addCause = (cond: boolean, yes: string, no: string, action?: Answer['actions'][number]) => {
    if (cond) {
      causes.push(yes);
      if (action) actions.push(action);
    } else ruled.push(no);
  };

  addCause(!!slowFan, `${slowFan?.label} is spinning slower than its setting asks (dust or a worn bearing).`, 'fans (all at expected speed)', { label: `Check ${slowFan?.label ?? 'the fan'} and its curve`, screen: 'fans', kind: 'review' });
  addCause(gT !== undefined && gT >= th.gpuTempC - 5, `GPU is near its temperature limit (${gT?.toFixed(0)} °C), so it may lower clocks.`, 'GPU temperature', { label: 'Switch GPU fans to the Performance curve', screen: 'fan-control', kind: 'review' });
  addCause(cpuT !== undefined && cpuT >= th.cpuTempC - 5, `CPU is near its limit (${cpuT?.toFixed(0)} °C) and may throttle.`, 'CPU temperature', { label: 'Look at CPU cooling', screen: 'thermals', kind: 'review' });
  addCause(busiestCore > 90 && cpu.loadPct < 60, `One core is maxed (${busiestCore.toFixed(0)}%) — the app is limited by single-core speed.`, `CPU (${cpu.loadPct.toFixed(0)}%, no core maxed)`, { label: 'See which app owns the busy core', screen: 'cpu', kind: 'review' });
  addCause(cpu.loadPct >= th.cpuPct, `CPU is busy overall (${cpu.loadPct.toFixed(0)}%).${names && top ? ` Top: ${top.name} at ${top.cpuPct.toFixed(0)}%.` : ''}`, '', { label: `Review ${(names && top?.name) || 'the top process'}`, screen: 'processes', kind: 'review' });
  addCause(memPct >= th.memPct, `Memory is nearly full (${memPct.toFixed(0)}%), so the system pages to disk.`, `memory (${memPct.toFixed(0)}% used)`, { label: 'Find what is using memory', screen: 'memory', kind: 'review' });
  addCause(!!lowDisk, `${lowDisk?.name} is low on space, which slows writes and updates.`, 'storage space', { label: 'Free up space on the drive', screen: 'storage', kind: 'manual' });
  if (slowFan) actions.push({ label: 'Clean the fan with compressed air', screen: 'fans', kind: 'manual' });

  const focus = { stutter: 'stutter', cpu: 'CPU use', memory: 'memory', storage: 'storage', thermal: 'temperatures', general: 'system health', history: 'the past' }[topic];
  const summary = causes.length
    ? `Looking at ${focus}: ${causes[0]}${causes.length > 1 ? ` ${causes.length - 1} more thing${causes.length > 2 ? 's' : ''} could add to it.` : ''}`
    : `Looking at ${focus}: nothing stands out right now. Everything is within your limits.`;

  return {
    question,
    topic,
    summary,
    confidence: causes.length && (slowFan || (gT ?? 0) >= th.gpuTempC - 5) ? 'high' : causes.length ? 'medium' : 'low',
    measurements: m,
    causes,
    ruledOut: ruled.filter(Boolean),
    actions,
    basedOn: `Live readings${hist.length ? ` and ${hist.length} history samples from the last 10 minutes` : ''}${ctx.demo ? ' (demo data)' : ''}.`,
  };
}
