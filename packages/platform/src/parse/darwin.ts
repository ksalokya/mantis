/** Parsers for macOS tool output. Pure, so they are tested with real sample output. */

/** "disk3s1s1" → "disk3", "/dev/disk0s2" → "disk0". */
export const wholeDisk = (dev: string) => dev.replace('/dev/', '').match(/^(disk\d+)/)?.[1] ?? dev;

/**
 * `diskutil apfs list`: APFS volumes live on a synthesized disk (disk3) inside a container
 * whose real storage is a physical disk (disk0s2 → disk0). I/O counters exist only for the physical disk.
 * Returns container → physical whole disk.
 */
export function parseApfsContainers(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let container: string | undefined;
  for (const line of text.split('\n')) {
    const c = line.match(/Container (disk\d+)\b/) ?? line.match(/APFS Container Reference:\s+(disk\d+)/);
    if (c) container = c[1];
    const p = line.match(/APFS Physical Store Disk:\s+(disk\d+)/) ?? line.match(/Physical Store (disk\d+)/);
    if (p && container && !out.has(container)) out.set(container, p[1]);
  }
  return out;
}

/**
 * `ioreg -r -c IOBlockStorageDriver -w0 -l`: each storage driver carries cumulative
 * "Bytes (Read)" and "Bytes (Write)" and, deeper in its subtree, the BSD name of its disk.
 */
export function parseIoregBlockStats(text: string): Map<string, { read: number; write: number }> {
  const out = new Map<string, { read: number; write: number }>();
  for (const block of text.split(/\+-o IOBlockStorageDriver/).slice(1)) {
    const read = block.match(/"Bytes \(Read\)"\s*=\s*(\d+)/i)?.[1];
    const write = block.match(/"Bytes \(Write\)"\s*=\s*(\d+)/i)?.[1];
    const bsd = block.match(/"BSD Name"\s*=\s*"(disk\d+)"/)?.[1];
    if (bsd && read !== undefined && write !== undefined && !out.has(bsd)) out.set(bsd, { read: Number(read), write: Number(write) });
  }
  return out;
}

/** `iostat -Id -c 1`: disk names on line 1, then "KB/t xfrs MB" per disk; returns cumulative MB per disk. */
export function parseIostatMb(text: string): Map<string, number> {
  const lines = text.trim().split('\n');
  const names = (lines[0] ?? '').trim().split(/\s+/).filter(Boolean);
  const vals = (lines[2] ?? '').trim().split(/\s+/).map(Number);
  const out = new Map<string, number>();
  names.forEach((d, i) => {
    const mb = vals[i * 3 + 2];
    if (Number.isFinite(mb)) out.set(d, mb);
  });
  return out;
}

/** system_profiler "proc 10:8:2:0" → "10 (8 performance + 2 efficiency)". */
export function formatMacCores(v: unknown): string | undefined {
  const s = String(v ?? '');
  const m = s.match(/^proc (\d+):(\d+):(\d+)/);
  if (m) return Number(m[3]) > 0 ? `${m[1]} (${m[2]} performance + ${m[3]} efficiency)` : m[1];
  return s || undefined;
}

/** "spdisplays_metal4" → "Metal 4", "spdisplays_mtlgpufamilymac2" → "Metal (Mac family 2)". */
export function formatMetal(v: unknown): string | undefined {
  const s = String(v ?? '');
  if (!s) return undefined;
  const n = s.match(/metal(\d+)$/i)?.[1];
  if (n) return `Metal ${n}`;
  const fam = s.match(/mtlgpufamilymac(\d+)$/i)?.[1];
  if (fam) return `Metal (Mac family ${fam})`;
  return s.replace(/^spdisplays_/i, '');
}

/** netstat marks interfaces that are down with a trailing "*" (gif0*, stf0*). */
export const cleanIfName = (name: string) => name.replace(/\*$/, '');

/** ioreg numbers above 2^63 are negative values in two's complement (e.g. Amperage while discharging). */
export function ioregSigned(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = BigInt(raw);
  return Number(n >= 2n ** 63n ? n - 2n ** 64n : n);
}

/**
 * `ioreg -r -c AppleSmartBattery`: Voltage (mV) × Amperage (mA). While discharging the battery
 * powers the whole Mac, so V × |A| is the real whole-system draw — no admin needed.
 */
export function parseBatteryDraw(text: string): { volts: number; amps: number; watts?: number; discharging: boolean } | undefined {
  const v = text.match(/"Voltage"\s*=\s*(\d+)/)?.[1];
  const a = text.match(/"InstantAmperage"\s*=\s*(\d+)/)?.[1] ?? text.match(/"Amperage"\s*=\s*(\d+)/)?.[1];
  if (v === undefined || a === undefined) return undefined;
  const volts = Number(v) / 1000;
  const amps = ioregSigned(a)! / 1000;
  const discharging = amps < 0;
  return { volts, amps, discharging, watts: discharging ? volts * -amps : undefined };
}

/** `diskutil info diskN`: SMART status, model and bus. */
export function parseDiskutilInfo(text: string): { smart?: 'good' | 'bad'; smartNote?: string; model?: string; protocol?: string; solidState?: boolean } {
  const get = (k: string) => text.match(new RegExp(`^\\s*${k}:\\s*(.+)$`, 'm'))?.[1]?.trim();
  const smart = get('SMART Status');
  return {
    smart: smart === 'Verified' ? 'good' : smart === 'Failing' ? 'bad' : undefined,
    smartNote: smart && smart !== 'Verified' && smart !== 'Failing' ? `SMART: ${smart}` : undefined,
    model: get('Device / Media Name'),
    protocol: get('Protocol'),
    solidState: get('Solid State') === undefined ? undefined : get('Solid State') === 'Yes',
  };
}

/** `mount`: "/dev/disk3s1s1 on / (apfs, sealed, local, …)" → mount point → file system. */
export function parseMountFs(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = line.match(/^\S+ on (.+) \(([^,)]+)/);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

export interface MacMemoryModule {
  slot: string;
  sizeBytes: number;
  type?: string;
  speedMTs?: number;
  manufacturer?: string;
  partNumber?: string;
}

const sizeOf = (s: unknown) => {
  const m = String(s ?? '').match(/([\d.]+)\s*(GB|MB|TB)/i);
  return m ? Number(m[1]) * (m[2].toUpperCase() === 'TB' ? 2 ** 40 : m[2].toUpperCase() === 'GB' ? 2 ** 30 : 2 ** 20) : 0;
};

/**
 * `system_profiler SPMemoryDataType -json`. Apple silicon reports one unified package
 * (type and maker, no slots or speed); Intel Macs list each DIMM.
 */
export function parseSpMemory(json: any): MacMemoryModule[] {
  const top = json?.SPMemoryDataType ?? [];
  const out: MacMemoryModule[] = [];
  for (const entry of top) {
    const items = entry?._items;
    if (Array.isArray(items) && items.length) {
      for (const d of items) {
        if (!d || /empty/i.test(String(d.dimm_status ?? ''))) continue;
        const speed = Number(String(d.dimm_speed ?? '').match(/\d+/)?.[0]);
        out.push({ slot: d._name ?? 'DIMM', sizeBytes: sizeOf(d.dimm_size), type: d.dimm_type, speedMTs: Number.isFinite(speed) ? speed : undefined, manufacturer: d.dimm_manufacturer, partNumber: d.dimm_part_number });
      }
    } else if (entry?.dimm_type || entry?.SPMemoryDataType) {
      out.push({ slot: 'Unified memory', sizeBytes: sizeOf(entry.SPMemoryDataType), type: entry.dimm_type, manufacturer: entry.dimm_manufacturer });
    }
  }
  return out;
}

/** `top -l 1 -stats pid,th`: "#TH" is "threads" or "threads/running". */
export function parseTopThreads(text: string): Map<number, number> {
  const out = new Map<number, number>();
  let started = false;
  for (const line of text.split('\n')) {
    if (/^\s*PID\s+#TH/.test(line)) {
      started = true;
      continue;
    }
    if (!started) continue;
    const m = line.trim().match(/^(\d+)\s+(\d+)/);
    if (m) out.set(Number(m[1]), Number(m[2]));
  }
  return out;
}

/** `nettop -P -L 1 -x -J bytes_in,bytes_out`: CSV rows "Google Chrome H.1234,12345,678," → pid → cumulative bytes. */
export function parseNettop(text: string): Map<number, { in: number; out: number }> {
  const out = new Map<number, { in: number; out: number }>();
  for (const line of text.split('\n')) {
    const cols = line.split(',');
    if (cols.length < 3) continue;
    const pid = cols[0].match(/\.(\d+)$/)?.[1];
    const bi = Number(cols[1]);
    const bo = Number(cols[2]);
    if (pid && Number.isFinite(bi) && Number.isFinite(bo)) out.set(Number(pid), { in: bi, out: bo });
  }
  return out;
}

/** `system_profiler SPAirPortDataType -json` → Wi-Fi interface → current transmit rate (Mb/s). */
export function parseAirportRates(json: any): Map<string, number> {
  const out = new Map<string, number>();
  for (const entry of json?.SPAirPortDataType ?? []) {
    for (const i of entry?.spairport_airport_interfaces ?? []) {
      const rate = Number(i?.spairport_current_network_information?.spairport_network_rate);
      if (i?._name && Number.isFinite(rate) && rate > 0) out.set(i._name, rate);
    }
  }
  return out;
}

/** `ifconfig en1` media line: "media: autoselect (1000baseT <full-duplex>)" → 1000; "10Gbase-T" → 10000. */
export function parseIfconfigSpeed(text: string): number | undefined {
  const m = text.match(/media:.*\((\d+)(G?)base/i);
  if (!m) return undefined;
  return Number(m[1]) * (m[2] ? 1000 : 1);
}

/** Small images macOS mounts for itself (Siri assets, cryptexes, simulators). Nobody stores files there. */
export const isHiddenMacVolume = (mount: string) =>
  mount !== '/System/Volumes/Data' && /^\/(System\/|private\/|Library\/Developer\/CoreSimulator\/)/.test(mount);
