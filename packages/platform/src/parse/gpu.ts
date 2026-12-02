/** Parsers for AMD, Intel and Apple/Intel-Mac graphics readings. Pure, so they can be tested anywhere. */

/** amdgpu pp_dpm_sclk / pp_dpm_mclk: "0: 500Mhz\n1: 1800Mhz *" → 1800 (the line marked with *). */
export function parseDpmActive(text: string | undefined): number | undefined {
  const line = text?.split('\n').find((l) => l.trim().endsWith('*'));
  const m = line?.match(/(\d+)\s*Mhz/i);
  return m ? Number(m[1]) : undefined;
}

/** Friendly PCI vendor names, used when lspci is not installed. */
export const PCI_VENDOR: Record<string, 'amd' | 'intel' | 'nvidia'> = { '0x1002': 'amd', '0x8086': 'intel', '0x10de': 'nvidia' };

/** `lspci -mm -s <slot>` line → device name, e.g. "Navi 31 [Radeon RX 7900 XTX]". */
export function parseLspciName(line: string | undefined): string | undefined {
  if (!line) return undefined;
  const fields = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  // "class" "vendor" "device" ...
  const dev = fields[2];
  const v = fields[1] ?? '';
  const maker = /\bAMD\b|\bATI\b|Advanced Micro/.test(v) ? 'AMD' : /Intel/i.test(v) ? 'Intel' : /NVIDIA/i.test(v) ? 'NVIDIA' : v.replace(/ Corporation| Inc\.|,/g, '').trim();
  if (!dev) return undefined;
  const name = dev.match(/\[([^\]]+)\]/)?.[1] ?? dev;
  return new RegExp(`^${maker}\\b`, 'i').test(name) ? name : `${maker} ${name}`.trim();
}

/** Intel iGPUs sit on PCI bus 00 (e.g. 0000:00:02.0); discrete cards are behind a PCIe bridge. */
export function looksIntegrated(vendor: string, pciSlot: string | undefined): boolean | undefined {
  if (!pciSlot) return undefined;
  if (vendor === 'intel') return /^[0-9a-f]{4}:00:/i.test(pciSlot);
  return undefined;
}

/**
 * Intel GPUs have no load counter in sysfs. The RC6 counter says how long the GPU slept,
 * so busy% = 100 − (slept time / elapsed time).
 */
export function busyFromRc6(prev: { rc6Ms: number; t: number } | undefined, rc6Ms: number, t: number): number | undefined {
  if (!prev || t <= prev.t || rc6Ms < prev.rc6Ms) return undefined;
  const slept = (rc6Ms - prev.rc6Ms) / (t - prev.t);
  return Math.max(0, Math.min(100, (1 - slept) * 100));
}

export interface MacAccelerator {
  className: string;
  vendor: 'apple' | 'amd' | 'intel' | 'nvidia' | 'other';
  utilizationPct?: number;
  inUseBytes?: number;
}

/** Splits `ioreg -r -d 1 -c IOAccelerator` output into one entry per GPU (Intel Macs can have Intel + AMD). */
export function parseIoregAccelerators(text: string): MacAccelerator[] {
  return text
    .split(/\n(?=\+-o )/)
    .filter((b) => b.includes('+-o '))
    .map((b) => {
      const className = b.match(/<class ([A-Za-z0-9_]+)/)?.[1] ?? b.match(/\+-o ([A-Za-z0-9_]+)/)?.[1] ?? 'IOAccelerator';
      const util = b.match(/"Device Utilization %"=(\d+)/)?.[1];
      const used = b.match(/"In use system memory"=(\d+)/)?.[1] ?? b.match(/"vramUsedBytes"=(\d+)/)?.[1];
      const vendor = /AGX|Apple/i.test(className) ? 'apple' : /AMD|Radeon|ATI/i.test(className) ? 'amd' : /Intel/i.test(className) ? 'intel' : /NV|nvidia/i.test(className) ? 'nvidia' : 'other';
      return { className, vendor, utilizationPct: util !== undefined ? Number(util) : undefined, inUseBytes: used !== undefined ? Number(used) : undefined } as MacAccelerator;
    });
}
