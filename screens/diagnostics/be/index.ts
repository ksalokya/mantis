import { byVolumeRank, cleanRule, fmtBytes, valueOf, type AlertRule, type Fired, type RuleStatus, type Thresholds } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';
import { buildReport, toHtml, toText } from './report';

export type { Report } from './report';

export type Severity = 'info' | 'warning' | 'critical';

export interface Alert {
  id: string;
  severity: Severity;
  category: string;
  title: string;
  detail: string;
  measured: string;
  cause: string;
  next: string;
  screen: string;
  firstSeen: number;
  acknowledged: boolean;
}

export interface DiagnosticsSnapshot {
  alerts: Alert[];
  history: (Alert & { resolvedAt: number })[];
  thresholds: Thresholds;
  lastScan: number;
  rules: { rule: AlertRule; status: RuleStatus }[];
  fired: Fired[];
  /** Everything the last scan looked at, so a calm computer still shows what was checked. */
  checks: Check[];
}

export interface Check {
  label: string;
  value: string;
  /** true = fine, false = past the limit, undefined = this computer does not report it. */
  ok?: boolean;
  limit?: string;
  screen: string;
  /** The reading as a number, with its limit, so the page can draw it. Missing when nothing was read. */
  num?: { value: number; limit: number; unit: '%' | '°C'; /** The limit is a floor (free space, battery health). */ floor?: boolean };
  /** Saved readings of the last hour, oldest first: [time, value]. */
  trend?: [number, number][];
}

const HOUR = 3_600_000;
const TRENDS: Record<string, string> = { 'CPU load': 'cpu.load', 'CPU temperature': 'cpu.temp', Memory: 'mem.used', 'GPU temperature': 'gpu.temp' };

/** The scan runs every few seconds; the saved hour is read at most every 30 s. */
let hour: { at: number; value: Promise<Record<string, [number, number][]>> } | undefined;
function lastHour(ctx: ScreenContext) {
  const now = Date.now();
  if (hour && now - hour.at < 30_000) return hour.value;
  const value = ctx.history.query(Object.values(TRENDS), now - HOUR, now, 90).then((rows) => {
    const out: Record<string, [number, number][]> = {};
    for (const id of Object.values(TRENDS)) out[id] = rows.filter((r) => r.v[id] !== undefined).map((r) => [r.t, r.v[id]!]);
    return out;
  }).catch((): Record<string, [number, number][]> => ({}));
  hour = { at: now, value };
  return value;
}

const since = new Map<string, number>();
const active = new Map<string, Alert>();
const acked = new Set<string>();
const dismissed = new Set<string>();
const past: (Alert & { resolvedAt: number })[] = [];

/** True once a condition has held for holdMs — so a one-second spike does not raise an alert. */
function held(key: string, cond: boolean, holdMs: number): boolean {
  if (!cond) {
    since.delete(key);
    return false;
  }
  if (!since.has(key)) since.set(key, Date.now());
  return Date.now() - since.get(key)! >= holdMs;
}

type Draft = Omit<Alert, 'firstSeen' | 'acknowledged'>;

async function scan(ctx: ScreenContext): Promise<{ out: Draft[]; checks: Check[] }> {
  const t = ctx.settings().thresholds;
  const p = ctx.platform;
  const [cpu, mem, gpus, disks, fans, power] = await Promise.all([p.cpu(), p.memory(), p.gpus(), p.disks(), p.fans(), p.power()]);
  const out: Draft[] = [];

  if (held('cpu-load', cpu.loadPct >= t.cpuPct, 60_000)) out.push({ id: 'cpu-load', severity: 'warning', category: 'CPU', title: 'CPU busy for over a minute', detail: `${cpu.loadPct.toFixed(0)}% across all cores.`, measured: `${cpu.loadPct.toFixed(0)}% for 60 s+`, cause: 'A heavy app or background task', next: 'Open Processes and sort by CPU.', screen: 'processes' });
  const ct = valueOf(cpu.packageTempC);
  if (held('cpu-temp', ct !== undefined && ct >= t.cpuTempC, 10_000)) out.push({ id: 'cpu-temp', severity: 'critical', category: 'CPU', title: 'CPU temperature high', detail: `${ct!.toFixed(0)} °C.`, measured: `${ct!.toFixed(0)} °C (limit ${t.cpuTempC} °C)`, cause: 'Cooler, fan or paste problem, or a very heavy load', next: 'Check Fans & Cooling and the CPU cooler.', screen: 'thermals' });
  const memPct = (mem.usedBytes / mem.totalBytes) * 100;
  if (held('mem', memPct >= t.memPct, 30_000)) out.push({ id: 'mem', severity: 'warning', category: 'Memory', title: 'Memory nearly full', detail: `${memPct.toFixed(0)}% in use.`, measured: `${fmtBytes(mem.usedBytes)} of ${fmtBytes(mem.totalBytes)}`, cause: 'Many apps open, or one app leaking', next: 'Open Memory and look at growth per hour.', screen: 'memory' });
  for (const g of gpus) {
    const gt = valueOf(g.hotspotC) ?? valueOf(g.tempC);
    if (held(`gpu-${g.id}`, gt !== undefined && gt >= t.gpuTempC, 15_000)) out.push({ id: `gpu-temp-${g.id}`, severity: 'warning', category: 'GPU', title: 'GPU running hot', detail: `${g.name} at ${gt!.toFixed(0)} °C.`, measured: `${gt!.toFixed(0)} °C (limit ${t.gpuTempC} °C)`, cause: 'Fan slowing, dust, or a demanding game', next: 'Check the GPU fans.', screen: 'gpu' });
  }
  const spaceSeen = new Set<string>(); // volumes sharing one APFS container warn once
  for (const d of byVolumeRank(disks)) {
    if (spaceSeen.has(d.spaceId ?? d.id)) continue;
    spaceSeen.add(d.spaceId ?? d.id);
    const free = valueOf(d.freeBytes);
    const total = valueOf(d.totalBytes);
    if (free !== undefined && total && total > 2e9 /* small helper volumes are often full by design */ && (free / total) * 100 < t.diskFreePct) out.push({ id: `disk-${d.id}`, severity: 'warning', category: 'Storage', title: `Low space on ${d.name}`, detail: `${fmtBytes(free)} free.`, measured: `${fmtBytes(free)} free of ${fmtBytes(total)} (${((free / total) * 100).toFixed(0)}%)`, cause: 'Downloads, updates or large files filling the drive', next: `Free up space; keep at least ${t.diskFreePct}% free.`, screen: 'storage' });
    const h = valueOf(d.health);
    if (h === 'bad' || h === 'caution') out.push({ id: `health-${d.id}`, severity: h === 'bad' ? 'critical' : 'warning', category: 'Storage', title: `${d.name} health ${h === 'bad' ? 'failing' : 'caution'}`, detail: 'The drive reports a problem.', measured: `Self-report: ${h}`, cause: 'Wear or failing sectors', next: 'Back up this drive now.', screen: 'storage' });
  }
  for (const f of fans) {
    const rpm = valueOf(f.rpm);
    const duty = valueOf(f.dutyPct);
    // held() resets its own timer when the condition stops holding.
    if (held(`fan0-${f.id}`, rpm === 0 && duty !== undefined && duty > 20, 10_000)) out.push({ id: `fan-stop-${f.id}`, severity: f.type === 'pump' ? 'critical' : 'warning', category: 'Cooling', title: `${f.label} not spinning`, detail: `0 RPM at ${duty!.toFixed(0)}% duty.`, measured: `0 RPM at ${duty!.toFixed(0)}% duty`, cause: 'Unplugged, blocked or failed fan', next: 'Check the cable and that nothing blocks the blades.', screen: 'fans' });
    if (rpm && duty !== undefined && f.maxRpm && held(`fanlow-${f.id}`, rpm < (duty / 100) * f.maxRpm * (t.fanBelowCurvePct / 100), 60_000)) out.push({ id: `fan-low-${f.id}`, severity: 'warning', category: 'Cooling', title: `${f.label} below expected speed`, detail: `${rpm.toFixed(0)} RPM at ${duty.toFixed(0)}% duty.`, measured: `${rpm.toFixed(0)} RPM, expected about ${((duty / 100) * f.maxRpm).toFixed(0)}`, cause: 'Dust build-up, a worn bearing or a loose fan cable', next: 'Clean the fan; if it stays low, replace it.', screen: 'fans' });
  }
  const b = valueOf(power.battery);
  if (b?.healthPct !== undefined && b.healthPct < t.batteryHealthPct) out.push({ id: 'battery', severity: 'info', category: 'Battery', title: 'Battery has worn down', detail: `Holds ${b.healthPct.toFixed(0)}% of its design capacity.`, measured: `${b.healthPct.toFixed(0)}% health${b.cycles ? `, ${b.cycles} cycles` : ''}`, cause: 'Normal ageing', next: 'Consider a replacement if runtime is too short.', screen: 'power' });
  const checks: Check[] = [];
  checks.push({ label: 'CPU load', value: `${cpu.loadPct.toFixed(0)}%`, ok: cpu.loadPct < t.cpuPct, limit: `${t.cpuPct}%`, screen: 'cpu', num: { value: cpu.loadPct, limit: t.cpuPct, unit: '%' } });
  checks.push({ label: 'CPU temperature', value: ct !== undefined ? `${ct.toFixed(0)} °C` : 'Not reported', ok: ct === undefined ? undefined : ct < t.cpuTempC, limit: `${t.cpuTempC} °C`, screen: 'thermals', num: ct === undefined ? undefined : { value: ct, limit: t.cpuTempC, unit: '°C' } });
  checks.push({ label: 'Memory', value: `${memPct.toFixed(0)}% used`, ok: memPct < t.memPct, limit: `${t.memPct}%`, screen: 'memory', num: { value: memPct, limit: t.memPct, unit: '%' } });
  const gts = gpus.map((g) => valueOf(g.hotspotC) ?? valueOf(g.tempC)).filter((x): x is number => x !== undefined);
  const gmax = gts.length ? Math.max(...gts) : undefined;
  checks.push({ label: 'GPU temperature', value: gmax !== undefined ? `${gmax.toFixed(0)} °C` : gpus.length ? 'Not reported' : 'No GPU', ok: gmax === undefined ? undefined : gmax < t.gpuTempC, limit: `${t.gpuTempC} °C`, screen: 'gpu', num: gmax === undefined ? undefined : { value: gmax, limit: t.gpuTempC, unit: '°C' } });
  const frees = byVolumeRank(disks).map((d) => { const f = valueOf(d.freeBytes), tot = valueOf(d.totalBytes); return f !== undefined && tot && tot > 2e9 ? (f / tot) * 100 : undefined; }).filter((x): x is number => x !== undefined);
  const minFree = frees.length ? Math.min(...frees) : undefined;
  checks.push({ label: 'Disk space', value: minFree !== undefined ? `${minFree.toFixed(0)}% free` : 'Not reported', ok: minFree === undefined ? undefined : minFree >= t.diskFreePct, limit: `${t.diskFreePct}% free`, screen: 'storage', num: minFree === undefined ? undefined : { value: minFree, limit: t.diskFreePct, unit: '%', floor: true } });
  const healths = disks.map((d) => valueOf(d.health)).filter((h) => h !== undefined);
  const badDisk = healths.some((h) => h === 'bad' || h === 'caution');
  checks.push({ label: 'Drive health', value: healths.length ? (badDisk ? 'Problem reported' : 'Good') : 'Needs admin to read', ok: healths.length ? !badDisk : undefined, screen: 'storage' });
  const spinning = fans.filter((f) => (valueOf(f.rpm) ?? 0) > 0).length;
  checks.push({ label: 'Fans', value: fans.length ? `${spinning} of ${fans.length} spinning` : 'No fan sensors', ok: fans.length ? !out.some((a) => a.category === 'Cooling') : undefined, screen: 'fans' });
  checks.push({ label: 'Battery health', value: b?.healthPct !== undefined ? `${b.healthPct.toFixed(0)}%` : b ? 'Not reported' : 'No battery', ok: b?.healthPct === undefined ? undefined : b.healthPct >= t.batteryHealthPct, limit: `${t.batteryHealthPct}%`, screen: 'power', num: b?.healthPct === undefined ? undefined : { value: b.healthPct, limit: t.batteryHealthPct, unit: '%', floor: true } });
  const saved = await lastHour(ctx);
  for (const c of checks) if (c.num && TRENDS[c.label]) c.trend = saved[TRENDS[c.label]];
  return { out, checks };
}

async function update(ctx: ScreenContext): Promise<DiagnosticsSnapshot> {
  const { out: found, checks } = await scan(ctx);
  const now = Date.now();
  const ids = new Set(found.map((f) => f.id));
  for (const [id, a] of active) {
    if (!ids.has(id)) {
      past.unshift({ ...a, resolvedAt: now });
      active.delete(id);
      acked.delete(id);
      dismissed.delete(id);
    }
  }
  past.splice(200);
  for (const f of found) {
    const prev = active.get(f.id);
    active.set(f.id, { ...f, firstSeen: prev?.firstSeen ?? now, acknowledged: acked.has(f.id) });
  }
  const alerts = [...active.values()].filter((a) => !dismissed.has(a.id)).sort((a, b) => (a.severity === b.severity ? b.firstSeen - a.firstSeen : a.severity === 'critical' ? -1 : b.severity === 'critical' ? 1 : a.severity === 'warning' ? -1 : 1));
  const status = ctx.shared.get('rules:status') as ((id: string) => RuleStatus) | undefined;
  const log = ctx.shared.get('rules:log') as (() => Fired[]) | undefined;
  return {
    alerts, history: past, thresholds: ctx.settings().thresholds, lastScan: now,
    rules: ctx.settings().alertRules.map((rule) => ({ rule, status: status?.(rule.id) ?? { state: 'new' } })),
    fired: log?.() ?? [],
    checks,
  };
}

export default defineBackend<DiagnosticsSnapshot>({
  meta,
  snapshot: update,
  actions: {
    acknowledge: {
      async run(_ctx, a: { id: string }) {
        acked.add(a.id);
        return { ok: true, message: 'Acknowledged. It stays listed until the problem clears.' };
      },
    },
    dismiss: {
      async run(_ctx, a: { id: string }) {
        dismissed.add(a.id);
        return { ok: true, message: 'Dismissed until it clears and comes back.' };
      },
    },
    report: {
      async run(ctx, a: { format: 'pdf' | 'text' | 'preview' | 'copy'; hideNames?: boolean }) {
        const { alerts } = await update(ctx);
        const r = await buildReport(ctx, alerts, { hideNames: !!a?.hideNames });
        if (a?.format === 'preview') return { ok: true, message: '', data: r };
        if (a?.format === 'copy') {
          ctx.copyText(toText(r));
          return { ok: true, message: 'Report copied.' };
        }
        const base = `mantis-report-${new Date().toISOString().slice(0, 10)}`;
        const file = a?.format === 'pdf' ? await ctx.desktop.savePdf(`${base}.pdf`, toHtml(r)) : await ctx.saveFile(`${base}.txt`, toText(r));
        return file ? { ok: true, message: `Saved to ${file}` } : { ok: false, message: 'Not saved.' };
      },
    },
    saveRule: {
      async run(ctx, a: { rule: Partial<AlertRule> }) {
        const rule = cleanRule(a?.rule ?? {});
        if (!rule) return { ok: false, message: 'Pick what to watch and a number.' };
        const all = ctx.settings().alertRules;
        const known = all.some((r) => r.id === rule.id);
        if (!known && all.length >= 20) return { ok: false, message: 'You can have up to 20 rules.' };
        await ctx.updateSettings({ alertRules: known ? all.map((r) => (r.id === rule.id ? rule : r)) : [...all, rule] });
        return { ok: true, message: known ? '' : 'Rule added.' };
      },
    },
    deleteRule: {
      async run(ctx, a: { id: string }) {
        await ctx.updateSettings({ alertRules: ctx.settings().alertRules.filter((r) => r.id !== a?.id) });
        return { ok: true, message: 'Rule deleted.' };
      },
    },
    testNotification: {
      async run(ctx) {
        return ctx.desktop.notify('Mantis · Test', 'Notifications work. Your rules will look like this.')
          ? { ok: true, message: 'Sent. If nothing appeared, allow notifications for Mantis in your system settings.' }
          : { ok: false, message: 'This system does not support notifications.' };
      },
    },
  },
});
