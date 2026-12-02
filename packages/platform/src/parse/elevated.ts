/** Pure parsers for the output of the admin-only commands the helper runs. */
import type { ElevatedDisk, ElevatedMemoryModule } from '@mantis/core';
import { asArray } from '../util';

export interface PowermetricsSample {
  cpuPowerW?: number;
  gpuPowerW?: number;
  anePowerW?: number;
  clusters: { name: string; mhz: number }[];
  gpuMhz?: number;
  cpuTempC?: number;
  gpuTempC?: number;
  fans: { name: string; rpm: number }[];
}

const num = (s: string | undefined) => (s === undefined ? undefined : Number.isFinite(Number(s)) ? Number(s) : undefined);

/** `powermetrics --samplers cpu_power,gpu_power[,smc] -n 1` text output (Apple silicon and Intel). */
export function parsePowermetrics(text: string): PowermetricsSample {
  const out: PowermetricsSample = { clusters: [], fans: [] };
  const mw = (re: RegExp) => {
    const v = num(text.match(re)?.[1]);
    return v === undefined ? undefined : v / 1000;
  };
  out.cpuPowerW = mw(/^CPU Power:\s*([\d.]+)\s*mW/m);
  out.gpuPowerW = mw(/^GPU Power:\s*([\d.]+)\s*mW/m);
  out.anePowerW = mw(/^ANE Power:\s*([\d.]+)\s*mW/m);
  // Intel: "Intel energy model derived package power (CPUs+GT+SA): 3.45W"
  if (out.cpuPowerW === undefined) out.cpuPowerW = num(text.match(/package power[^:]*:\s*([\d.]+)\s*W/i)?.[1]);
  for (const m of text.matchAll(/^([A-Z]\d*)-Cluster HW active frequency:\s*([\d.]+)\s*MHz/gm)) {
    out.clusters.push({ name: m[1], mhz: Number(m[2]) });
  }
  // Intel: "CPU Average frequency as fraction of nominal: 75.33% (1732.65 Mhz)"
  const intel = text.match(/CPU Average frequency[^(]*\(([\d.]+)\s*Mhz\)/i)?.[1];
  if (!out.clusters.length && intel) out.clusters.push({ name: 'CPU', mhz: Number(intel) });
  out.gpuMhz = num(text.match(/^GPU (?:HW )?active frequency:\s*([\d.]+)\s*MHz/im)?.[1]);
  out.cpuTempC = num(text.match(/^CPU die temperature:\s*([\d.]+)\s*C/m)?.[1]);
  out.gpuTempC = num(text.match(/^GPU die temperature:\s*([\d.]+)\s*C/m)?.[1]);
  let i = 0;
  for (const m of text.matchAll(/^Fan:\s*([\d.]+)\s*rpm/gm)) out.fans.push({ name: `Fan ${++i}`, rpm: Math.round(Number(m[1])) });
  return out;
}

/** `smartctl -j -a /dev/<dev>` JSON. */
export function parseSmartctl(dev: string, j: any): ElevatedDisk | undefined {
  if (!j || typeof j !== 'object') return undefined;
  const d: ElevatedDisk = { dev };
  if (j.model_name) d.model = String(j.model_name);
  if (typeof j.smart_status?.passed === 'boolean') d.healthy = j.smart_status.passed;
  const t = num(j.temperature?.current) ?? num(j.nvme_smart_health_information_log?.temperature);
  if (t !== undefined && t > 0 && t < 150) d.tempC = t;
  const h = num(j.power_on_time?.hours);
  if (h !== undefined) d.powerOnHours = h;
  const used = num(j.nvme_smart_health_information_log?.percentage_used);
  if (used !== undefined) d.wearPct = Math.min(100, used);
  else {
    // SATA SSDs: normalized "life remaining" attributes start at 100.
    const attr = asArray(j.ata_smart_attributes?.table).find((a: any) => [231, 233, 202, 177].includes(a?.id));
    const v = num(attr?.value);
    if (v !== undefined && v <= 100) d.wearPct = 100 - v;
  }
  return d.healthy === undefined && d.tempC === undefined && d.wearPct === undefined && !d.model ? undefined : d;
}

/** `dmidecode -t 17` text: one block per memory slot. Empty slots are skipped. */
export function parseDmidecodeMemory(text: string): ElevatedMemoryModule[] {
  const out: ElevatedMemoryModule[] = [];
  for (const block of text.split(/^Memory Device\s*$/m).slice(1)) {
    const f = (k: string) => block.match(new RegExp(`^\\s*${k}:\\s*(.+)$`, 'm'))?.[1].trim();
    const size = f('Size');
    const m = size?.match(/^([\d.]+)\s*(GB|MB|TB)/i);
    if (!m) continue;
    const mult = { MB: 2 ** 20, GB: 2 ** 30, TB: 2 ** 40 }[m[2].toUpperCase() as 'MB' | 'GB' | 'TB'];
    const clean = (v?: string) => (!v || /^(unknown|not specified|none|undefined|0+)$/i.test(v) ? undefined : v);
    const speed = f('Configured Memory Speed') ?? f('Speed');
    out.push({
      slot: [clean(f('Locator')), clean(f('Bank Locator'))].filter(Boolean).join(' · ') || `Slot ${out.length + 1}`,
      sizeBytes: Number(m[1]) * mult,
      type: clean(f('Type')),
      speedMTs: num(speed?.match(/(\d+)\s*(MT\/s|MHz)/)?.[1]),
      manufacturer: clean(f('Manufacturer')),
      partNumber: clean(f('Part Number')),
    });
  }
  return out;
}

/** Windows: Get-PhysicalDisk + Get-StorageReliabilityCounter as JSON. Temperature 0 means "not reported". */
export function parseReliability(j: unknown): ElevatedDisk[] {
  return asArray(j as any).map((r: any) => ({
    dev: `pd${r.dev}`,
    model: r.model ?? undefined,
    tempC: num(r.temp) ? Number(r.temp) : undefined,
    wearPct: num(r.wear),
    powerOnHours: num(r.hours),
    healthy: r.health === undefined || r.health === null ? undefined : r.health === 'Healthy' || r.health === 0,
  }));
}
