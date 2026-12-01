import type { Reading } from './reading';

export type OsName = 'windows' | 'macos' | 'linux';

export interface OsInfo {
  os: OsName;
  release: string;
  arch: string;
  hostname: string;
  uptimeSec: number;
  /** 'dark' | 'light' from the OS, used by the Auto theme. */
  appearance?: 'dark' | 'light';
}

export interface CpuCore {
  index: number;
  loadPct: number;
  mhz: Reading<number>;
  tempC: Reading<number>;
}

export type CpuVendor = 'intel' | 'amd' | 'apple' | 'other';

/**
 * A real group of cores read from the OS: Intel performance / efficiency cores,
 * an AMD CCD (cores sharing one L3 cache), or an Apple cluster.
 */
export interface CoreGroup {
  id: string;
  label: string;
  kind: 'performance' | 'efficiency' | 'ccd' | 'cluster';
  /** Logical CPU indexes (match CpuInfo.cores[].index). */
  cpus: number[];
  tempC: Reading<number>;
}

export interface CpuInfo {
  model: string;
  vendor: CpuVendor;
  /** Unavailable when the OS does not tell us the layout; screens then fall back to plain halves. */
  groups: Reading<CoreGroup[]>;
  physicalCores: Reading<number>;
  logicalCores: number;
  loadPct: number;
  cores: CpuCore[];
  mhz: Reading<number>;
  packageTempC: Reading<number>;
  packagePowerW: Reading<number>;
  loadAvg: Reading<[number, number, number]>;
  contextSwitchesPerSec: Reading<number>;
}

export interface MemoryInfo {
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  cachedBytes: Reading<number>;
  committedBytes: Reading<number>;
  commitLimitBytes: Reading<number>;
  swapTotalBytes: Reading<number>;
  swapUsedBytes: Reading<number>;
  pagesInPerSec: Reading<number>;
  pressurePct: Reading<number>;
  modules: Reading<MemoryModule[]>;
}

export interface MemoryModule {
  slot: string;
  sizeBytes: number;
  /** DDR5, LPDDR5 … */
  type?: string;
  speedMTs?: number;
  manufacturer?: string;
  partNumber?: string;
}

export interface GpuInfo {
  id: string;
  name: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other';
  /** true = built into the CPU, false = separate card, undefined = not known. */
  integrated?: boolean;
  loadPct: Reading<number>;
  tempC: Reading<number>;
  hotspotC: Reading<number>;
  vramUsedBytes: Reading<number>;
  vramTotalBytes: Reading<number>;
  powerW: Reading<number>;
  powerLimitW: Reading<number>;
  clockMHz: Reading<number>;
  fanPct: Reading<number>;
  driver: Reading<string>;
}

export interface ProcessInfo {
  pid: number;
  ppid: number;
  name: string;
  path?: string;
  user?: string;
  cpuPct: number;
  memBytes: number;
  threads: Reading<number>;
  handles: Reading<number>;
  diskBytesPerSec: Reading<number>;
  netBytesPerSec: Reading<number>;
  gpuPct: Reading<number>;
  priority: Reading<string>;
  /** System-owned processes need admin approval to change. */
  protected: boolean;
}

export type DiskKind = 'nvme' | 'ssd' | 'hdd' | 'usb' | 'other';

export interface DiskInfo {
  id: string;
  /**
   * Volumes with the same spaceId share one pool of space (APFS volumes in one container),
   * and volumes with the same deviceId share one physical drive's I/O. Totals count each only once.
   */
  spaceId?: string;
  deviceId?: string;
  name: string;
  mount: string;
  fs?: string;
  model: Reading<string>;
  kind: Reading<DiskKind>;
  totalBytes: Reading<number>;
  freeBytes: Reading<number>;
  readBytesPerSec: Reading<number>;
  writeBytesPerSec: Reading<number>;
  activePct: Reading<number>;
  tempC: Reading<number>;
  health: Reading<'good' | 'caution' | 'bad'>;
  wearPct: Reading<number>;
}

export interface NetAdapter {
  id: string;
  name: string;
  kind: 'ethernet' | 'wifi' | 'bluetooth' | 'virtual' | 'loopback' | 'other';
  up: boolean;
  speedMbps: Reading<number>;
  ipv4: string[];
  ipv6: string[];
  mac?: string;
  rxBytesPerSec: Reading<number>;
  txBytesPerSec: Reading<number>;
  rxTotalBytes: Reading<number>;
  txTotalBytes: Reading<number>;
  errors: Reading<number>;
}

export interface PowerInfo {
  onAc: Reading<boolean>;
  battery: Reading<{
    percent: number;
    charging: boolean;
    timeRemainingMin?: number;
    healthPct?: number;
    cycles?: number;
    designWh?: number;
    fullWh?: number;
  }>;
  plan: Reading<string>;
  cpuPowerW: Reading<number>;
  gpuPowerW: Reading<number>;
  /** Only real measured parts are summed; the rest of the system is shown as "not measured". */
  measuredTotalW: Reading<number>;
  /** Whole-system draw measured at the battery while discharging (laptops). */
  systemDrawW: Reading<number>;
}

export interface TempSensor {
  id: string;
  label: string;
  group: 'cpu' | 'gpu' | 'memory' | 'storage' | 'board' | 'liquid' | 'other';
  tempC: Reading<number>;
  limitC?: number;
  criticalC?: number;
}

export type FanType = 'cpu' | 'gpu' | 'chassis' | 'pump' | 'aio' | 'psu' | 'other';

export interface FanSensor {
  id: string;
  label: string;
  type: FanType;
  controller: string;
  header?: string;
  /** Real RPM. 0 with stopped=true is a fan reporting that it is stopped (e.g. zero-RPM mode). */
  rpm: Reading<number>;
  dutyPct: Reading<number>;
  minRpm?: number;
  maxRpm?: number;
  connected: Reading<boolean>;
}

/**
 * Fan control is a separate capability from fan monitoring.
 * Mantis never assumes a fan is writable.
 */
export interface FanControlCapability {
  available: boolean;
  /** e.g. "Linux hwmon pwm (needs root)", "NVIDIA NVAPI", "unsupported on macOS" */
  interface: string;
  reason?: string;
  writableFans: string[];
  /** Firmware / vendor minimum duty. Mantis never writes below it. */
  minDutyPct: number;
  /** Full-speed failsafe temperature. Mantis never removes it. */
  failsafeC: number;
}

export interface HardwareSection {
  category: string;
  items: { name: string; fields: Record<string, string> }[];
}

/** The GPU to show by default: a separate graphics card before an integrated one. */
export function primaryGpu(gpus: GpuInfo[]): GpuInfo | undefined {
  return gpus.find((g) => g.integrated === false) ?? gpus.find((g) => g.integrated === undefined) ?? gpus[0];
}

/**
 * Totals across drives without double counting: space once per spaceId (an APFS container),
 * throughput once per deviceId (a physical drive). Missing readings stay undefined.
 */
export function diskTotals(disks: DiskInfo[]) {
  const once = <K>(key: (d: DiskInfo) => string, pick: (d: DiskInfo) => K) => {
    const seen = new Map<string, K>();
    for (const d of disks) if (!seen.has(key(d))) seen.set(key(d), pick(d));
    return [...seen.values()];
  };
  const v = (r: Reading<number>) => (r.state === 'ok' ? r.value : undefined);
  const sum = (xs: (number | undefined)[]) => (xs.some((x) => x !== undefined) ? xs.reduce<number>((a, x) => a + (x ?? 0), 0) : undefined);
  const space = once((d) => d.spaceId ?? d.id, (d) => ({ total: v(d.totalBytes), free: v(d.freeBytes) }));
  const io = once((d) => d.deviceId ?? d.id, (d) => ({ r: v(d.readBytesPerSec), w: v(d.writeBytesPerSec) }));
  return {
    totalBytes: sum(space.map((s) => s.total)),
    freeBytes: sum(space.map((s) => s.free)),
    readBps: sum(io.map((x) => x.r)),
    writeBps: sum(io.map((x) => x.w)),
    devices: io.length,
  };
}

/**
 * Which volume names a drive or a shared space: the system volume first ("/", "C:\"),
 * then ordinary ones, with helper volumes (/nix, /boot, /System/Volumes/*) last.
 */
export function volumeRank(d: Pick<DiskInfo, 'mount'>): number {
  const m = d.mount.replace(/\\$/, '');
  if (m === '/' || /^[A-Za-z]:$/.test(m) && /^c:$/i.test(m)) return 0;
  if (/^[A-Za-z]:$/.test(m)) return 1;
  if (/^\/(nix|boot|efi|snap|var|tmp|run)(\/|$)/.test(m) || m.startsWith('/System/Volumes/') || m.startsWith('/private/')) return 3;
  return 2;
}

export const byVolumeRank = <T extends Pick<DiskInfo, 'mount'>>(list: T[]) => [...list].sort((a, b) => volumeRank(a) - volumeRank(b) || a.mount.length - b.mount.length);

export interface DriveGroup<T extends DiskInfo = DiskInfo> {
  /** Physical drive id (deviceId) — I/O is per drive. */
  id: string;
  /** The volume that names this drive (Macintosh HD, C:, /). */
  primary: T;
  /** Volumes on this drive, primary first. */
  volumes: T[];
  /** Space counted once per shared pool. */
  totalBytes?: number;
  freeBytes?: number;
}

/** Groups volumes by physical drive so a drive's speed is shown once, not once per volume. */
export function groupDrives<T extends DiskInfo>(disks: T[]): DriveGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const d of disks) map.set(d.deviceId ?? d.id, [...(map.get(d.deviceId ?? d.id) ?? []), d]);
  return [...map.entries()].map(([id, vols]) => {
    const volumes = byVolumeRank(vols);
    const t = diskTotals(volumes);
    return { id, primary: volumes[0], volumes, totalBytes: t.totalBytes, freeBytes: t.freeBytes };
  }).sort((a, b) => volumeRank(a.primary) - volumeRank(b.primary));
}

/** Something the OS starts at sign-in or boot. Read-only: Mantis lists it, the user changes it in the OS settings. */
export interface StartupApp {
  id: string;
  name: string;
  /** Program that runs, when known. */
  path?: string;
  /** Where the entry lives, in plain words. */
  source: string;
  /** The file or registry key that holds the entry. */
  location: string;
  /** user = only for you, computer = for everyone on this computer. */
  scope: 'user' | 'computer';
  kind: 'app' | 'background';
  enabled: Reading<boolean>;
  /** Time the OS itself measured for this entry at the last start. Most systems do not report it. */
  startMs: Reading<number>;
}

export interface StartupList {
  apps: StartupApp[];
  /** What could not be read, in plain words. */
  notes: string[];
}
