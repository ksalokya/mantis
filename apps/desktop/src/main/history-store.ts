import { app } from 'electron';
import { createReadStream, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { byVolumeRank, diskTotals, valueOf, primaryGpu, type BatteryDay, type PowerInfo, type ProcessInfo, type TopApp } from '@mantis/core';
import type { HistorySample, HistoryStore, PlatformAdapter } from '@mantis/platform';

/**
 * Local performance history: one JSON-lines file per day in the app-data folder.
 * Nothing leaves the machine. Old days are deleted after the retention period.
 */
export class FileHistoryStore implements HistoryStore {
  private dir = join(app.getPath('userData'), 'history');
  private pending: string[] = [];
  /** True while the readings are demo data: events then are not this computer's and are not kept. */
  isDemo: () => boolean = () => false;

  private fileFor(t: number) {
    return join(this.dir, `${new Date(t).toISOString().slice(0, 10)}.jsonl`);
  }

  async append(sample: HistorySample) {
    if (this.pending.length) sample.events = [...(sample.events ?? []), ...this.pending.splice(0)];
    await fs.mkdir(this.dir, { recursive: true });
    await fs.appendFile(this.fileFor(sample.t), JSON.stringify(sample) + '\n');
  }

  mark(event: string) {
    if (this.isDemo()) return;
    this.pending.push(event);
  }

  async query(metrics: string[], fromMs: number, toMs: number, maxPoints = 600): Promise<HistorySample[]> {
    const out: HistorySample[] = [];
    for (let day = new Date(new Date(fromMs).toISOString().slice(0, 10)).getTime(); day <= toMs; day += 86_400_000) {
      const file = this.fileFor(day);
      try {
        await fs.access(file);
      } catch {
        continue;
      }
      const rl = createInterface({ input: createReadStream(file) });
      for await (const line of rl) {
        if (!line) continue;
        let s: HistorySample;
        try {
          s = JSON.parse(line) as HistorySample;
        } catch {
          continue; // a line cut short by a crash or power loss
        }
        if (s.t < fromMs || s.t > toMs) continue;
        const v: Record<string, number> = {};
        for (const m of metrics) if (s.v[m] !== undefined) v[m] = s.v[m];
        out.push({ t: s.t, v, events: s.events, top: s.top });
      }
    }
    if (out.length <= maxPoints) return out;
    // Downsample by averaging buckets; events are kept.
    const size = Math.ceil(out.length / maxPoints);
    const buckets: HistorySample[] = [];
    for (let i = 0; i < out.length; i += size) {
      const chunk = out.slice(i, i + size);
      const v: Record<string, number> = {};
      for (const m of metrics) {
        const vals = chunk.map((c) => c.v[m]).filter((x) => x !== undefined);
        if (vals.length) v[m] = vals.reduce((a, b) => a + b, 0) / vals.length;
      }
      // Keep the app list from the busiest moment of the bucket — that is the one worth explaining.
      const top = chunk.filter((c) => c.top).sort((a, b) => (b.v['cpu.load'] ?? 0) - (a.v['cpu.load'] ?? 0))[0]?.top;
      buckets.push({ t: chunk[0].t, v, events: chunk.flatMap((c) => c.events ?? []), top });
    }
    return buckets;
  }

  private batteryFile = join(app.getPath('userData'), 'battery-log.json');
  private batteryLog: Promise<BatteryDay[]> | undefined;

  battery(): Promise<BatteryDay[]> {
    return (this.batteryLog ??= fs.readFile(this.batteryFile, 'utf8').then((x) => JSON.parse(x) as BatteryDay[]).catch(() => []));
  }

  /** Saves one reading per day (the latest). Days are tiny, so they are kept for good. */
  async logBattery(b: NonNullable<ReturnType<typeof batteryOf>>) {
    if (b.healthPct === undefined) return;
    const log = await this.battery();
    const n = new Date();
    const d = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
    const row: BatteryDay = { d, healthPct: Math.round(b.healthPct * 10) / 10, fullWh: b.fullWh, cycles: b.cycles };
    const last = log[log.length - 1];
    if (last?.d === d) {
      if (last.healthPct === row.healthPct && last.cycles === row.cycles) return;
      log[log.length - 1] = row;
    } else log.push(row);
    await fs.writeFile(this.batteryFile, JSON.stringify(log));
  }

  async sizeBytes() {
    let total = 0;
    for (const f of await fs.readdir(this.dir).catch(() => [] as string[])) total += (await fs.stat(join(this.dir, f))).size;
    return total;
  }

  async prune(days: number) {
    const cutoff = Date.now() - days * 86_400_000;
    for (const f of await fs.readdir(this.dir).catch(() => [] as string[])) {
      const t = Date.parse(f.replace('.jsonl', ''));
      if (Number.isFinite(t) && t < cutoff - 86_400_000) await fs.unlink(join(this.dir, f));
    }
  }
}

export const batteryOf = (p: PowerInfo) => valueOf(p.battery);

/** The five busiest apps, with processes of the same name added together. */
export function topApps(procs: ProcessInfo[], limit = 5): TopApp[] {
  const by = new Map<string, TopApp>();
  for (const p of procs) {
    const a = by.get(p.name) ?? { n: p.name, c: 0, m: 0 };
    a.c += p.cpuPct;
    a.m += p.memBytes / 2 ** 20;
    by.set(p.name, a);
  }
  return [...by.values()].filter((a) => a.c >= 0.5).sort((a, b) => b.c - a.c).slice(0, limit).map((a) => ({ n: a.n.slice(0, 60), c: Math.round(a.c * 10) / 10, m: Math.round(a.m) }));
}

let lastTop = 0;

/** Reads the metrics the History screen can chart. Only real readings are stored. */
export async function collectSample(p: PlatformAdapter): Promise<HistorySample> {
  const [cpu, mem, gpus, disks, nets, temps, power] = await Promise.all([
    p.cpu(), p.memory(), p.gpus(), p.disks(), p.network(), p.temperatures(), p.power(),
  ]);
  const v: Record<string, number> = {};
  const put = (k: string, x: number | undefined) => {
    if (x !== undefined && Number.isFinite(x)) v[k] = Math.round(x * 100) / 100;
  };
  put('cpu.load', cpu.loadPct);
  put('cpu.temp', valueOf(cpu.packageTempC));
  put('cpu.power', valueOf(cpu.packagePowerW));
  put('mem.used', (mem.usedBytes / mem.totalBytes) * 100);
  const g = primaryGpu(gpus);
  if (g) {
    put('gpu.load', valueOf(g.loadPct));
    put('gpu.temp', valueOf(g.tempC));
    put('gpu.vram', valueOf(g.vramUsedBytes) !== undefined ? (valueOf(g.vramUsedBytes)! / 2 ** 30) : undefined);
  }
  const dt = diskTotals(disks); // each physical drive once
  put('disk.read', dt.readBps !== undefined ? dt.readBps / 1e6 : undefined);
  put('disk.write', dt.writeBps !== undefined ? dt.writeBps / 1e6 : undefined);
  const real = nets.filter((n) => n.kind !== 'loopback' && n.kind !== 'virtual');
  put('net.down', real.reduce((a, n) => a + (valueOf(n.rxBytesPerSec) ?? 0), 0) * 8 / 1e6);
  put('net.up', real.reduce((a, n) => a + (valueOf(n.txBytesPerSec) ?? 0), 0) * 8 / 1e6);
  const hottest = Math.max(...temps.map((t) => valueOf(t.tempC) ?? -Infinity));
  put('temp.max', Number.isFinite(hottest) ? hottest : undefined);
  const b = valueOf(power.battery);
  put('battery.pct', b?.percent);
  if (b) put('battery.on', valueOf(power.onAc) === false ? 1 : 0);
  put('power.draw', valueOf(power.systemDrawW));
  // The main drive only: mounted disk images are always "full" and would set off rules.
  const main = byVolumeRank(disks)[0];
  const [total, free] = main ? [valueOf(main.totalBytes), valueOf(main.freeBytes)] : [];
  put('disk.free', total && free !== undefined ? (free / total) * 100 : undefined);

  // Listing processes costs more than the rest together, so: every 15 s, or every sample while busy.
  const now = Date.now();
  let top: TopApp[] | undefined;
  if (now - lastTop >= 14_000 || cpu.loadPct >= 60 || (v['mem.used'] ?? 0) >= 90) {
    lastTop = now;
    top = topApps(await p.processes().catch(() => []));
  }
  return { t: now, v, ...(top?.length ? { top } : {}) };
}
