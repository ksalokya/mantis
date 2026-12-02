/**
 * What the admin helper reads. Every command here is fixed and read-only;
 * nothing comes from outside the helper.
 */
import { promises as fs } from 'node:fs';
import type { ElevatedData, ElevatedDisk } from '@mantis/core';
import { parseDmidecodeMemory, parsePowermetrics, parseReliability, parseSmartctl } from '../parse/elevated';
import { powershellJson, run } from '../util';

const why = (e: unknown) => (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'not installed' : String((e as Error)?.message ?? e).split('\n')[0].slice(0, 120);

export async function collectMac(): Promise<Partial<ElevatedData>> {
  const samplers = process.arch === 'x64' ? 'cpu_power,gpu_power,smc' : 'cpu_power,gpu_power';
  const text = await run('/usr/bin/powermetrics', ['--samplers', samplers, '-i', '1000', '-n', '1'], 8000);
  const p = parsePowermetrics(text);
  return {
    cpuPowerW: p.cpuPowerW,
    gpuPowerW: p.gpuPowerW,
    anePowerW: p.anePowerW,
    clusters: p.clusters.length ? p.clusters : undefined,
    gpuMhz: p.gpuMhz,
    cpuTempC: p.cpuTempC,
    gpuTempC: p.gpuTempC,
    fans: p.fans.length ? p.fans : undefined,
  };
}

/** Linux RAPL needs two readings; the helper keeps the previous one between samples. */
let rapl: { uj: number; t: number } | undefined;

export async function collectLinux(memoryCache: { done?: boolean; value?: ElevatedData['memory'] }): Promise<Partial<ElevatedData>> {
  const out: Partial<ElevatedData> = {};
  const notes: string[] = [];

  const uj = Number(await fs.readFile('/sys/class/powercap/intel-rapl:0/energy_uj', 'utf8').catch(() => NaN));
  if (Number.isFinite(uj)) {
    const t = Date.now();
    if (rapl && uj >= rapl.uj && t > rapl.t) out.cpuPowerW = (uj - rapl.uj) / 1e6 / ((t - rapl.t) / 1000);
    rapl = { uj, t };
  }

  const blocks = (await fs.readdir('/sys/block').catch(() => [] as string[])).filter((b) => /^(sd[a-z]+|nvme\d+n\d+|vd[a-z]+|hd[a-z]+|mmcblk\d+)$/.test(b));
  const disks: ElevatedDisk[] = [];
  for (const b of blocks) {
    try {
      // smartctl exits non-zero when a drive reports problems, so read stdout either way.
      const raw = await run('smartctl', ['-j', '-a', `/dev/${b}`], 8000).catch((e: any) => {
        if (e?.code === 'ENOENT') throw e;
        return String(e?.stdout ?? '');
      });
      const d = raw ? parseSmartctl(b, JSON.parse(raw)) : undefined;
      if (d) disks.push(d);
    } catch (e) {
      notes.push(`smartctl: ${why(e)}`);
      break;
    }
  }
  if (disks.length) out.disks = disks;

  // Memory modules do not change while running — read once.
  if (!memoryCache.done) {
    memoryCache.done = true;
    try {
      memoryCache.value = parseDmidecodeMemory(await run('dmidecode', ['-t', '17'], 6000));
    } catch (e) {
      notes.push(`dmidecode: ${why(e)}`);
    }
  }
  if (memoryCache.value?.length) out.memory = memoryCache.value;
  if (notes.length) out.notes = notes;
  return out;
}

const WIN_RELIABILITY = `Get-PhysicalDisk | ForEach-Object { $r = $_ | Get-StorageReliabilityCounter
  [pscustomobject]@{ dev=$_.DeviceId; model=$_.FriendlyName; health=[string]$_.HealthStatus; temp=$r.Temperature; wear=$r.Wear; hours=$r.PowerOnHours } } | ConvertTo-Json -Compress`;

export async function collectWindows(): Promise<Partial<ElevatedData>> {
  return { disks: parseReliability((await powershellJson(WIN_RELIABILITY, 15000)) ?? []) };
}
