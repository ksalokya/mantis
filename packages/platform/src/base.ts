import os from 'node:os';
import {
  ok, unavailable, unsupported,
  type CpuInfo, type FanControlCapability, type GpuInfo, type MemoryInfo, type OsInfo, type StartupList,
} from '@mantis/core';
import { CpuSampler } from './cpu-sampler';
import { nvidiaGpus } from './nvidia';
import type { PlatformAdapter } from './types';
import { readStartupApps } from './startup';
import { RateTracker, cached } from './util';

/** Intel / AMD / Apple from the processor name. */
export function cpuVendor(model: string): CpuInfo['vendor'] {
  if (/intel/i.test(model)) return 'intel';
  if (/amd|ryzen|epyc|threadripper|athlon/i.test(model)) return 'amd';
  if (/apple/i.test(model)) return 'apple';
  return 'other';
}

const PRIORITY: Record<string, number> = {
  low: os.constants.priority.PRIORITY_LOW,
  below: os.constants.priority.PRIORITY_BELOW_NORMAL,
  normal: os.constants.priority.PRIORITY_NORMAL,
  above: os.constants.priority.PRIORITY_ABOVE_NORMAL,
  high: os.constants.priority.PRIORITY_HIGH,
};

/**
 * Cross-platform defaults built on Node's os module. OS adapters override
 * what their platform can read better.
 */
export abstract class BaseAdapter implements Partial<PlatformAdapter> {
  protected sampler = new CpuSampler();
  protected rates = new RateTracker();
  protected lastCoreLoads: number[] = [];

  protected osName(): OsInfo['os'] {
    return process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
  }

  async osInfo(): Promise<OsInfo> {
    return {
      os: this.osName(),
      release: os.release(),
      arch: os.arch(),
      hostname: os.hostname(),
      uptimeSec: os.uptime(),
    };
  }

  /** Shared CPU basics; subclasses add temperature, power and clocks. */
  protected baseCpu(): CpuInfo {
    const cpus = os.cpus();
    const loads = this.sampler.sample();
    this.lastCoreLoads = loads;
    const avg = loads.reduce((a, b) => a + b, 0) / Math.max(1, loads.length);
    const la = os.loadavg() as [number, number, number];
    const model = cpus[0]?.model?.trim() ?? 'Unknown processor';
    return {
      model,
      vendor: cpuVendor(model),
      groups: unavailable('Core layout not read on this system'),
      physicalCores: unavailable('Not read yet'),
      logicalCores: cpus.length,
      loadPct: avg,
      cores: loads.map((l, i) => ({
        index: i,
        loadPct: l,
        mhz: cpus[i]?.speed ? ok(cpus[i].speed) : unavailable('Clock not reported'),
        tempC: unsupported('Per-core temperature not exposed on this system'),
      })),
      mhz: cpus[0]?.speed ? ok(cpus.reduce((a, c) => a + c.speed, 0) / cpus.length) : unavailable('Clock not reported'),
      packageTempC: unsupported('No CPU temperature sensor found'),
      packagePowerW: unsupported('CPU power is not exposed on this system'),
      loadAvg: process.platform === 'win32' ? unsupported('Windows has no load average') : ok(la),
      contextSwitchesPerSec: unsupported('Not available on this system'),
    };
  }

  protected baseMemory(): MemoryInfo {
    const total = os.totalmem();
    const free = os.freemem();
    return {
      totalBytes: total,
      usedBytes: total - free,
      availableBytes: free,
      cachedBytes: unavailable('Not reported'),
      committedBytes: unavailable('Not reported'),
      commitLimitBytes: unavailable('Not reported'),
      swapTotalBytes: unavailable('Not reported'),
      swapUsedBytes: unavailable('Not reported'),
      pagesInPerSec: unavailable('Not reported'),
      pressurePct: unavailable('Not reported'),
      modules: unavailable('Not reported'),
    };
  }

  async gpus(): Promise<GpuInfo[]> {
    return (await nvidiaGpus()) ?? [];
  }

  async fanControl(): Promise<FanControlCapability> {
    return {
      available: false,
      interface: 'none',
      reason: 'No supported fan-control interface was found. Mantis only monitors fans here.',
      writableFans: [],
      minDutyPct: 30,
      failsafeC: 90,
    };
  }

  async setFanDuty(_fanId: string, _dutyPct: number): Promise<void> {
    throw new Error('Fan control is not available on this system');
  }

  async restoreFanAuto(_fanId: string): Promise<void> {
    throw new Error('Fan control is not available on this system');
  }

  startupApps: () => Promise<StartupList> = cached(30_000, readStartupApps);

  async endProcess(pid: number, force: boolean): Promise<void> {
    process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
  }

  async suspendProcess(pid: number, suspend: boolean): Promise<void> {
    if (process.platform === 'win32') throw new Error('Suspending processes is not supported on Windows yet');
    process.kill(pid, suspend ? 'SIGSTOP' : 'SIGCONT');
  }

  async setPriority(pid: number, priority: 'low' | 'below' | 'normal' | 'above' | 'high'): Promise<void> {
    os.setPriority(pid, PRIORITY[priority]);
  }
}
