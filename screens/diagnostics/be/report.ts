/** The health report: gathers the facts once, then writes them as text or as a printable page. */
import { batteryTrend, byVolumeRank, fmtBytes, fmtDuration, primaryGpu, reasonText, summarize, valueOf, type HistorySummary } from '@mantis/core';
import type { ScreenContext } from '@mantis/platform';
import type { Alert } from './index';

export interface Section {
  title: string;
  note?: string;
  rows: [string, string][];
}

export interface Report {
  title: string;
  created: string;
  verdict: string;
  demo: boolean;
  sections: Section[];
}

const at = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export async function buildReport(ctx: ScreenContext, alerts: Alert[], o: { hideNames: boolean }): Promise<Report> {
  const p = ctx.platform;
  const now = Date.now();
  const lim = ctx.settings().thresholds;
  const [os, cpu, mem, gpus, disks, power, startup, batt, day] = await Promise.all([
    p.osInfo(), p.cpu(), p.memory(), p.gpus(), p.disks(), p.power(), p.startupApps().catch(() => undefined), ctx.history.battery(),
    ctx.history.query(['cpu.load', 'cpu.temp', 'mem.used', 'gpu.load'], now - 86_400_000, now, Infinity).then((s) => summarize(s, now - 86_400_000, now, lim)),
  ]);
  const app = (i: number, name: string) => (o.hideNames ? `App ${i + 1}` : name);
  const sections: Section[] = [];

  sections.push({ title: 'This computer', rows: [
    ...(o.hideNames ? [] : [['Name', os.hostname] as [string, string]]),
    ['System', `${os.release} (${os.arch})`],
    ['Processor', `${cpu.model} · ${cpu.logicalCores} threads`],
    ['Memory', fmtBytes(mem.totalBytes, 0)],
    ...(primaryGpu(gpus) ? [['Graphics', primaryGpu(gpus)!.name] as [string, string]] : []),
    ['On for', fmtDuration(os.uptimeSec)],
  ] });

  const temp = valueOf(cpu.packageTempC);
  sections.push({ title: 'Right now', rows: [
    ['CPU use', `${cpu.loadPct.toFixed(0)}%`],
    ['Memory in use', `${fmtBytes(mem.usedBytes)} (${((mem.usedBytes / mem.totalBytes) * 100).toFixed(0)}%)`],
    ['CPU temperature', temp !== undefined ? `${temp.toFixed(0)} °C` : 'Not reported by this computer'],
  ] });

  sections.push({ title: 'Needs attention', rows: alerts.length ? alerts.map((a) => [`${a.title} (${a.severity})`, `${a.measured}. ${a.next}`]) : [['Nothing', 'No active problems.']] });

  sections.push(daySection(day, app));

  const seen = new Set<string>();
  const drives: [string, string][] = [];
  for (const d of byVolumeRank(disks)) {
    if (seen.has(d.spaceId ?? d.id)) continue;
    seen.add(d.spaceId ?? d.id);
    const t = valueOf(d.totalBytes), f = valueOf(d.freeBytes), h = valueOf(d.health);
    drives.push([d.name, `${t && f !== undefined ? `${fmtBytes(f)} free of ${fmtBytes(t)}` : 'Size not reported'} · health ${h ?? 'not reported'}`]);
  }
  if (drives.length) sections.push({ title: 'Drives', rows: drives });

  const b = valueOf(power.battery);
  if (b) {
    const tr = batteryTrend(batt);
    sections.push({ title: 'Battery', rows: [
      ['Charge', `${b.percent}%${b.charging ? ', charging' : ''}`],
      ['Health', b.healthPct !== undefined ? `Holds ${b.healthPct.toFixed(0)}% of its original capacity` : 'Not reported'],
      ...(b.cycles !== undefined ? [['Charge cycles', String(b.cycles)] as [string, string]] : []),
      ...(tr.lossPerMonth !== undefined ? [['Wear', `About ${tr.lossPerMonth.toFixed(1)} points a month, over ${Math.round(tr.days)} days`] as [string, string]] : []),
    ] });
  }

  if (startup) {
    const on = startup.apps.filter((a) => valueOf(a.enabled) !== false);
    sections.push({ title: 'Starts with the computer', rows: [[`${on.length} item${on.length === 1 ? '' : 's'}`, o.hideNames ? 'Names hidden' : on.slice(0, 25).map((a) => a.name).join(', ') + (on.length > 25 ? ` and ${on.length - 25} more` : '') || 'None found']] });
  }

  const bad = alerts.filter((a) => a.severity !== 'info').length;
  return {
    title: 'Computer health report',
    created: new Date(now).toLocaleString(),
    verdict: bad ? `${bad} thing${bad > 1 ? 's need' : ' needs'} attention.` : day.slow.length ? `No active problems. It was at its limit ${day.slow.length} time${day.slow.length > 1 ? 's' : ''} in the last 24 hours.` : 'No problems found.',
    demo: ctx.demo,
    sections,
  };
}

function daySection(s: HistorySummary, app: (i: number, n: string) => string): Section {
  if (!s.samples) return { title: 'Last 24 hours', rows: [['No history', 'Mantis has not recorded anything in this time.']] };
  const rows: [string, string][] = [];
  const add = (label: string, k: string, unit: string) => {
    const m = s.metrics[k];
    if (m) rows.push([label, `average ${m.avg.toFixed(0)}${unit}, highest ${m.peak.toFixed(0)}${unit} (${at(m.peakAt)})`]);
  };
  add('CPU use', 'cpu.load', '%');
  add('Memory use', 'mem.used', '%');
  add('CPU temperature', 'cpu.temp', ' °C');
  // One name per app through the whole report, also when names are hidden.
  const order = [...new Set([...s.apps.map((a) => a.name), ...s.slow.flatMap((m) => m.apps.map((a) => a.name))])];
  const name = (n: string) => app(order.indexOf(n), n);
  if (s.apps.length) rows.push(['Busiest apps', s.apps.slice(0, 5).map((a) => `${name(a.name)} ${a.avgCpu.toFixed(1)}%`).join(', ')]);
  for (const m of [...s.slow].reverse().slice(0, 8)) rows.push([`Slow at ${at(m.from)}`, `${Math.max(1, Math.round((m.to - m.from) / 60_000))} min · ${reasonText(m.reasons)} at the limit${m.apps[0] ? ` · ${name(m.apps[0].name)}` : ''}`]);
  if (!s.slow.length) rows.push(['Slow moments', 'None']);
  return { title: 'Last 24 hours', note: `Mantis was recording for ${fmtDuration(s.recordedMs / 1000)} of this time.`, rows };
}

export function toText(r: Report): string {
  return [
    `${r.title} — ${r.created}${r.demo ? '  [DEMO DATA, not real readings]' : ''}`,
    r.verdict,
    ...r.sections.flatMap((s) => ['', s.title.toUpperCase(), ...(s.note ? [`  ${s.note}`] : []), ...s.rows.map(([k, v]) => `  ${k}: ${v}`)]),
    '',
    'Made by Mantis on this computer. Nothing was sent anywhere.',
  ].join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function toHtml(r: Report): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
body{font:11pt/1.45 -apple-system,"Segoe UI",Roboto,Ubuntu,sans-serif;color:#17202e;margin:0}
h1{font-size:20pt;margin:0}h2{font-size:12.5pt;margin:20px 0 6px;break-after:avoid}
.sub{color:#5a6880;font-size:10pt}.v{margin:14px 0 4px;padding:10px 14px;border-left:4px solid #2f7a57;background:#f1f7f4;font-weight:600}
.demo{color:#a34d00;font-weight:600}table{width:100%;border-collapse:collapse}td{padding:5px 8px 5px 0;border-bottom:1px solid #dde4ee;vertical-align:top;overflow-wrap:anywhere}
td:first-child{width:32%;color:#5a6880}tr{break-inside:avoid}</style></head><body><h1>${esc(r.title)}</h1><div class="sub">${esc(r.created)} · Made by Mantis on this computer. Nothing was sent anywhere.</div>${r.demo ? '<div class="demo">Demo data, not real readings</div>' : ''}<div class="v">${esc(r.verdict)}</div>
${r.sections.map((s) => `<h2>${esc(s.title)}</h2>${s.note ? `<div class="sub">${esc(s.note)}</div>` : ''}<table>${s.rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>`).join('\n')}</body></html>`;
}
