import { byVolumeRank, diskTotals, fmtBytes, groupDrives, valueOf, type Check, type DiskInfo } from '@mantis/core';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export type Volume = DiskInfo & { usedPct?: number; daysUntilFull?: number };

/** One physical drive: its speed once, its space once per shared pool, and its volumes. */
export interface Drive {
  id: string;
  name: string;
  primary: Volume;
  volumes: Volume[];
  totalBytes?: number;
  freeBytes?: number;
  usedPct?: number;
}

export interface StorageSnapshot {
  disks: Volume[];
  drives: Drive[];
  totals: { readBps?: number; writeBps?: number; totalBytes: number; freeBytes: number; drives: number };
  checks: Check[];
}

/** Free-space samples per disk (this session) to estimate when a drive fills up. */
const freeHist = new Map<string, { t: number; b: number }[]>();

function daysUntilFull(id: string, free: number | undefined): number | undefined {
  if (free === undefined) return undefined;
  const now = Date.now();
  const list = (freeHist.get(id) ?? []).filter((s) => now - s.t < 24 * 3_600_000);
  if (!list.length || now - list[list.length - 1].t > 60_000) list.push({ t: now, b: free });
  freeHist.set(id, list);
  if (list.length < 30) return undefined;
  const perMs = (list[0].b - free) / (now - list[0].t);
  return perMs > 0 ? free / perMs / 86_400_000 : undefined;
}

export default defineBackend<StorageSnapshot>({
  meta,
  async snapshot(ctx) {
    const t = ctx.settings().thresholds;
    const raw = await ctx.platform.disks();
    const disks = raw.map((d) => {
      const total = valueOf(d.totalBytes);
      const free = valueOf(d.freeBytes);
      return { ...d, usedPct: total && free !== undefined ? ((total - free) / total) * 100 : undefined, daysUntilFull: daysUntilFull(d.id, free) };
    });
    const checks: Check[] = [];
    // Volumes sharing one APFS container warn once, named after the main volume (Macintosh HD, not /nix).
    const spaceSeen = new Set<string>();
    const shared = (d: Volume) => disks.filter((x) => (x.spaceId ?? x.id) === (d.spaceId ?? d.id)).length;
    for (const d of byVolumeRank(disks)) {
      if (spaceSeen.has(d.spaceId ?? d.id)) continue;
      spaceSeen.add(d.spaceId ?? d.id);
      if (d.usedPct !== undefined && 100 - d.usedPct < t.diskFreePct) {
        checks.push({ id: `space-${d.id}`, level: 'busy', title: `Low space on ${d.name}`, detail: `${fmtBytes(valueOf(d.freeBytes))} free of ${fmtBytes(valueOf(d.totalBytes))} (${(100 - d.usedPct).toFixed(0)}%)${shared(d) > 1 ? `, shared by ${shared(d)} volumes` : ''}.${d.daysUntilFull ? ` Full in about ${d.daysUntilFull.toFixed(0)} days at today's rate.` : ''}` });
      }
      const h = valueOf(d.health);
      if (h && h !== 'good') checks.push({ id: `health-${d.id}`, level: h === 'bad' ? 'critical' : 'busy', title: `${d.name} reports ${h === 'bad' ? 'failing' : 'caution'} health`, detail: 'Back up this drive soon.' });
      const temp = valueOf(d.tempC);
      if (temp !== undefined && temp > 70) checks.push({ id: `temp-${d.id}`, level: 'busy', title: `${d.name} is warm`, detail: `${temp.toFixed(0)} °C. NVMe drives slow down near 80 °C.` });
    }
    if (!checks.some((c) => c.id.startsWith('space'))) checks.push({ id: 'space', level: 'healthy', title: 'Enough free space', detail: `Every drive has more than ${t.diskFreePct}% free.` });
    if (!disks.some((d) => d.health.state === 'ok')) checks.push({ id: 'health', level: 'none', title: 'Drive health not read', detail: disks[0]?.health.state !== 'ok' ? disks[0]?.health.reason ?? '' : '' });
    else if (!checks.some((c) => c.id.startsWith('health'))) checks.push({ id: 'health', level: 'healthy', title: 'Drive health good', detail: 'No drive reports a problem.' });
    const busy = disks.find((d) => (valueOf(d.activePct) ?? 0) > 90);
    checks.push(busy ? { id: 'busy', level: 'busy', title: `${busy.name} is saturated`, detail: 'Active over 90% of the time. Apps reading from it will feel slow.' } : { id: 'busy', level: 'healthy', title: 'No drive is saturated', detail: 'Queues are short.' });
    const drives: Drive[] = groupDrives(disks).map((g) => ({
      id: g.id,
      name: g.primary.name,
      primary: g.primary,
      volumes: g.volumes,
      totalBytes: g.totalBytes,
      freeBytes: g.freeBytes,
      usedPct: g.totalBytes && g.freeBytes !== undefined ? ((g.totalBytes - g.freeBytes) / g.totalBytes) * 100 : undefined,
    }));
    return {
      disks,
      drives,
      // Volumes sharing one APFS container or one physical drive are counted once.
      totals: (() => {
        const x = diskTotals(raw);
        return { readBps: x.readBps, writeBps: x.writeBps, totalBytes: x.totalBytes ?? 0, freeBytes: x.freeBytes ?? 0, drives: x.devices };
      })(),
      checks,
    };
  },
});
