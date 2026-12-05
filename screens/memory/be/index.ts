import { fmtBytes, valueOf, type Check, type MemoryInfo } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export interface MemoryUser {
  pid: number;
  name: string;
  memBytes: number;
  /** Bytes per hour, from this session's samples. Undefined until there is enough history. */
  growthPerHour?: number;
}

export interface MemorySnapshot {
  mem: MemoryInfo;
  usedPct: number;
  checks: Check[];
  users: MemoryUser[];
}

/** Per-process memory samples kept in memory for leak detection (last 30 minutes). */
const samples = new Map<number, { t: number; b: number }[]>();
const WINDOW = 30 * 60_000;

function growth(pid: number, bytes: number, now: number): number | undefined {
  const list = (samples.get(pid) ?? []).filter((s) => now - s.t < WINDOW);
  list.push({ t: now, b: bytes });
  samples.set(pid, list);
  if (list.length < 10 || now - list[0].t < 5 * 60_000) return undefined;
  return ((bytes - list[0].b) / (now - list[0].t)) * 3_600_000;
}

export default defineBackend<MemorySnapshot>({
  meta,
  async snapshot(ctx) {
    const t = ctx.settings().thresholds;
    const [mem, procs] = await Promise.all([ctx.platform.memory(), ctx.platform.processes()]);
    const now = Date.now();
    const alive = new Set(procs.map((p) => p.pid));
    for (const pid of samples.keys()) if (!alive.has(pid)) samples.delete(pid);

    // Group by name so a browser with 20 processes shows as one row.
    const byName = new Map<string, MemoryUser>();
    for (const p of procs) {
      const g = byName.get(p.name) ?? { pid: p.pid, name: p.name, memBytes: 0 };
      g.memBytes += p.memBytes;
      byName.set(p.name, g);
    }
    const users = [...byName.values()].sort((a, b) => b.memBytes - a.memBytes).slice(0, 8);
    for (const u of users) u.growthPerHour = growth(u.pid, u.memBytes, now);

    const usedPct = (mem.usedBytes / mem.totalBytes) * 100;
    const checks: Check[] = [];
    const leak = users.find((u) => (u.growthPerHour ?? 0) > 512 * 2 ** 20);
    checks.push(
      leak
        ? { id: 'leak', level: 'busy', title: `Possible leak: ${leak.name}`, detail: `Growing about ${fmtBytes(leak.growthPerHour)} per hour and not giving memory back.` }
        : { id: 'leak', level: 'healthy', title: 'No runaway processes', detail: 'No app has grown steadily over the last 30 minutes.' },
    );
    const pressure = valueOf(mem.pressurePct);
    checks.push(
      usedPct >= t.memPct
        ? { id: 'full', level: 'critical', title: 'Memory nearly full', detail: `${usedPct.toFixed(0)}% in use. Close apps or the system will page to disk.` }
        : { id: 'full', level: 'healthy', title: 'Plenty of room', detail: `${fmtBytes(mem.availableBytes)} available.` },
    );
    if (pressure !== undefined) checks.push({ id: 'pressure', level: pressure > 40 ? 'busy' : 'healthy', title: `Pressure ${pressure > 40 ? 'high' : 'low'}`, detail: `${pressure.toFixed(0)}% — how hard the system works to find free memory.` });
    const pages = valueOf(mem.pagesInPerSec);
    if (pages !== undefined) checks.push({ id: 'paging', level: pages > 200 ? 'busy' : 'healthy', title: pages > 200 ? 'Heavy paging' : 'Paging normal', detail: `${pages.toFixed(0)} pages/s read back from disk.` });
    const swapUsed = valueOf(mem.swapUsedBytes);
    const swapTotal = valueOf(mem.swapTotalBytes);
    if (swapTotal) checks.push({ id: 'swap', level: swapUsed! / swapTotal > 0.5 ? 'busy' : 'healthy', title: 'Swap / page file', detail: `${fmtBytes(swapUsed)} of ${fmtBytes(swapTotal)} used.` });
    const mods = valueOf(mem.modules);
    if (mods && mods.length >= 2) {
      const speeds = new Set(mods.map((m) => m.speedMTs));
      checks.push({ id: 'mods', level: speeds.size > 1 ? 'busy' : 'healthy', title: speeds.size > 1 ? 'Modules run at different speeds' : 'Modules matched', detail: `${mods.length} modules${mods[0].speedMTs ? ` at ${[...speeds].join(' / ')} MT/s` : ''}.` });
    }
    return { mem, usedPct, checks, users };
  },
});
