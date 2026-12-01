/**
 * Optional admin access.
 *
 * Some readings only exist behind admin rights (macOS powermetrics, Linux smartctl/dmidecode/RAPL,
 * Windows storage reliability counters). When the user turns this on, Mantis starts a small helper
 * through the OS's own password prompt. The helper only runs a fixed list of read-only commands,
 * takes no input, writes what it read to one JSON file, and exits when Mantis stops or closes.
 */
export interface ElevatedDisk {
  /** macOS/Linux whole-disk name (disk0, nvme0n1, sda) or Windows physical disk number ("pd0"). */
  dev: string;
  model?: string;
  tempC?: number;
  /** Share of rated life used, 0–100. */
  wearPct?: number;
  healthy?: boolean;
  powerOnHours?: number;
}

export interface ElevatedMemoryModule {
  slot: string;
  sizeBytes: number;
  type?: string;
  speedMTs?: number;
  manufacturer?: string;
  partNumber?: string;
}

export interface ElevatedData {
  v: 1;
  /** Epoch ms of the sample. Readers ignore data older than ~15 s. */
  at: number;
  os: 'macos' | 'linux' | 'windows';
  cpuPowerW?: number;
  gpuPowerW?: number;
  /** Apple Neural Engine. */
  anePowerW?: number;
  /** Live clock per Apple cluster (E, P0, P1) or a single average. */
  clusters?: { name: string; mhz: number }[];
  gpuMhz?: number;
  /** Intel Macs: SMC readings that powermetrics exposes. */
  cpuTempC?: number;
  gpuTempC?: number;
  fans?: { name: string; rpm: number }[];
  disks?: ElevatedDisk[];
  memory?: ElevatedMemoryModule[];
  /** Commands that failed, e.g. "smartctl not installed". Shown in Settings. */
  notes?: string[];
}

export type ElevatedState = 'off' | 'starting' | 'running' | 'denied' | 'stopped' | 'error';

export interface ElevatedStatus {
  state: ElevatedState;
  detail: string;
  /** What the helper is supplying right now, in plain words. */
  provides: string[];
  notes: string[];
  at?: number;
}

/** What admin access adds on each OS — shown before the user says yes. */
export const ELEVATED_ADDS: Record<'macos' | 'linux' | 'windows', string[]> = {
  macos: ['CPU, GPU and Neural Engine power', 'Live clock speed per core cluster', 'CPU temperature and fan speed on Intel Macs'],
  linux: ['CPU package power (RAPL)', 'Drive health, temperature and wear (smartctl)', 'Memory module type, speed and maker (dmidecode)'],
  windows: ['Drive temperature, wear and power-on hours'],
};
