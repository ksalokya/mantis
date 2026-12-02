import type {
  CpuInfo, DiskInfo, FanControlCapability, FanSensor, GpuInfo, HardwareSection, MemoryInfo,
  NetAdapter, OsInfo, PowerInfo, ProcessInfo, StartupList, TempSensor,
} from '@mantis/core';

export interface ProcessOptions {
  detail?: boolean;
}

/**
 * One adapter per OS. Every method returns real readings or an explicit
 * unavailable / unsupported state — never a guessed number.
 */
export interface PlatformAdapter {
  readonly name: 'windows' | 'macos' | 'linux' | 'demo';
  osInfo(): Promise<OsInfo>;
  cpu(): Promise<CpuInfo>;
  memory(): Promise<MemoryInfo>;
  gpus(): Promise<GpuInfo[]>;
  /** Light by default. detail adds threads, per-process network and disk where they cost extra tools or reads. */
  processes(opts?: ProcessOptions): Promise<ProcessInfo[]>;
  disks(): Promise<DiskInfo[]>;
  network(): Promise<NetAdapter[]>;
  power(): Promise<PowerInfo>;
  temperatures(): Promise<TempSensor[]>;

  /** Read-only fan monitoring. */
  fans(): Promise<FanSensor[]>;
  /** Writable fan control — a separate capability, off unless a supported interface is found. */
  fanControl(): Promise<FanControlCapability>;
  /** Only called after the user confirms. Clamps to the firmware minimum. */
  setFanDuty(fanId: string, dutyPct: number): Promise<void>;
  /** Hands the fan back to firmware / automatic control. */
  restoreFanAuto(fanId: string): Promise<void>;

  hardware(): Promise<HardwareSection[]>;
  /** What starts with the computer. Read-only. */
  startupApps(): Promise<StartupList>;

  endProcess(pid: number, force: boolean): Promise<void>;
  suspendProcess(pid: number, suspend: boolean): Promise<void>;
  setPriority(pid: number, priority: 'low' | 'below' | 'normal' | 'above' | 'high'): Promise<void>;
}
