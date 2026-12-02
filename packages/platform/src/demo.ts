import os from 'node:os';
import {
  ok, unavailable, unsupported,
  type CpuInfo, type DiskInfo, type FanControlCapability, type FanSensor, type GpuInfo, type HardwareSection,
  type MemoryInfo, type NetAdapter, type PowerInfo, type ProcessInfo, type StartupList, type TempSensor,
} from '@mantis/core';
import type { PlatformAdapter } from './types';

const GB = 2 ** 30;
const d = <T>(v: T) => ok(v, 'demo');
const wave = (base: number, amp: number, period: number, phase = 0) =>
  base + amp * Math.sin((Date.now() / 1000 / period) * Math.PI * 2 + phase);

/**
 * Demo telemetry: simulated readings for screenshots and for machines with no sensors.
 * Every value carries source 'demo', and the UI shows a DEMO DATA badge whenever this adapter is active.
 * It is off by default and is never mixed into real readings.
 */
export class DemoAdapter implements PlatformAdapter {
  readonly name = 'demo' as const;
  private duty = new Map<string, number>();

  async osInfo() {
    return { os: (process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux') as 'windows' | 'macos' | 'linux', release: 'Demo machine', arch: os.arch(), hostname: 'DEMO-PC', uptimeSec: 3 * 86400 + 7 * 3600 };
  }

  async cpu(): Promise<CpuInfo> {
    const cores = Array.from({ length: 16 }, (_, i) => {
      const l = Math.max(2, Math.min(99, wave(i === 7 ? 90 : 40, 20, 7 + i, i)));
      return { index: i, loadPct: l, mhz: d(wave(4600, 200, 5, i)), tempC: d(wave(58, 6, 9, i)) };
    });
    return {
      model: 'Demo 16-core processor',
      vendor: 'amd',
      groups: d([
        { id: 'ccd0', label: 'CCD 0 (CPU 0–7)', kind: 'ccd' as const, cpus: [0, 1, 2, 3, 4, 5, 6, 7], tempC: d(wave(63, 5, 11)) },
        { id: 'ccd1', label: 'CCD 1 (CPU 8–15)', kind: 'ccd' as const, cpus: [8, 9, 10, 11, 12, 13, 14, 15], tempC: d(wave(57, 4, 13)) },
      ]),
      physicalCores: d(16),
      logicalCores: 16,
      loadPct: cores.reduce((a, c) => a + c.loadPct, 0) / cores.length,
      cores,
      mhz: d(wave(4700, 150, 6)),
      packageTempC: d(wave(62, 6, 11)),
      packagePowerW: d(wave(140, 25, 8)),
      loadAvg: d([4.2, 3.9, 3.1] as [number, number, number]),
      contextSwitchesPerSec: d(wave(48000, 6000, 4)),
    };
  }

  async memory(): Promise<MemoryInfo> {
    const used = wave(33, 2, 30) * GB;
    return {
      totalBytes: 64 * GB, usedBytes: used, availableBytes: 64 * GB - used,
      cachedBytes: d(4.3 * GB), committedBytes: d(41.8 * GB), commitLimitBytes: d(73.5 * GB),
      swapTotalBytes: d(9.5 * GB), swapUsedBytes: d(1.2 * GB), pagesInPerSec: d(wave(3, 2, 6)), pressurePct: d(18),
      modules: d([
        { slot: 'DIMM A2', sizeBytes: 32 * GB, speedMTs: 6000, manufacturer: 'Demo', partNumber: 'DEMO-32G' },
        { slot: 'DIMM B2', sizeBytes: 32 * GB, speedMTs: 6000, manufacturer: 'Demo', partNumber: 'DEMO-32G' },
      ]),
    };
  }

  async gpus(): Promise<GpuInfo[]> {
    return [{
      id: 'demo-gpu', name: 'Demo graphics card', vendor: 'other', integrated: false,
      loadPct: d(wave(73, 10, 6)), tempC: d(wave(68, 3, 12)), hotspotC: d(wave(79, 3, 12)),
      vramUsedBytes: d(9.8 * GB), vramTotalBytes: d(16 * GB), powerW: d(wave(231, 30, 7)), powerLimitW: d(320),
      clockMHz: d(wave(2610, 40, 5)), fanPct: d(68), driver: d('demo'),
    }];
  }

  async processes(): Promise<ProcessInfo[]> {
    const mk = (pid: number, name: string, cpu: number, memGb: number, threads: number): ProcessInfo => ({
      pid, ppid: 1, name, cpuPct: wave(cpu, cpu / 5, 5, pid), memBytes: memGb * GB, threads: d(threads), handles: d(threads * 20),
      diskBytesPerSec: d(wave(1e6, 5e5, 4, pid)), netBytesPerSec: d(wave(2e5, 1e5, 3, pid)), gpuPct: d(name === 'game.exe' ? 68 : 1),
      priority: d('Normal'), protected: false,
    });
    return [mk(1201, 'game.exe', 31, 8.4, 142), mk(2002, 'browser', 6, 6.2, 612), mk(3003, 'recorder', 4.8, 1.1, 88), mk(4004, 'editor', 2.3, 1.6, 201)];
  }

  async disks(): Promise<DiskInfo[]> {
    const disk = (id: string, name: string, total: number, free: number, r: number, w: number): DiskInfo => ({
      id, name, mount: id, model: d(name), kind: d('nvme'), totalBytes: d(total * GB), freeBytes: d(free * GB),
      readBytesPerSec: d(wave(r, r / 3, 4)), writeBytesPerSec: d(wave(w, w / 3, 5)), activePct: d(wave(14, 6, 6)),
      tempC: d(wave(44, 2, 20)), health: d('good'), wearPct: d(4),
    });
    return [disk('C:', 'Demo NVMe 2 TB', 2000, 580, 412e6, 96e6), disk('D:', 'Demo NVMe 1 TB', 1000, 41, 18e6, 2e6)];
  }

  async network(): Promise<NetAdapter[]> {
    return [{
      id: 'eth0', name: 'Ethernet', kind: 'ethernet', up: true, speedMbps: d(2500), ipv4: ['192.168.1.24'], ipv6: [], mac: '00:00:00:00:00:00',
      rxBytesPerSec: d(wave(5.2e6, 2e6, 5)), txBytesPerSec: d(wave(0.8e6, 0.3e6, 6)), rxTotalBytes: d(18.4 * GB), txTotalBytes: d(3.2 * GB), errors: d(0),
    }];
  }

  async power(): Promise<PowerInfo> {
    return { onAc: d(true), battery: unsupported('Demo desktop has no battery'), plan: d('Balanced'), cpuPowerW: d(wave(142, 20, 8)), gpuPowerW: d(wave(231, 30, 7)), measuredTotalW: d(wave(373, 40, 7)), systemDrawW: unsupported('Demo desktop has no battery') };
  }

  async temperatures(): Promise<TempSensor[]> {
    return [
      { id: 'cpu', label: 'CPU package', group: 'cpu', tempC: d(wave(61, 5, 11)), limitC: 95 },
      { id: 'gpu', label: 'GPU core', group: 'gpu', tempC: d(wave(68, 3, 12)), limitC: 88 },
      { id: 'gpuhot', label: 'GPU hotspot', group: 'gpu', tempC: d(wave(79, 3, 12)), limitC: 88 },
      { id: 'nvme', label: 'NVMe C:', group: 'storage', tempC: d(wave(44, 2, 20)), limitC: 80 },
      { id: 'board', label: 'Motherboard', group: 'board', tempC: d(41) },
      { id: 'liquid', label: 'Liquid', group: 'liquid', tempC: d(31.4) },
      { id: 'vrm', label: 'VRM', group: 'board', tempC: unsupported('Not exposed by this board') },
    ];
  }

  async fans(): Promise<FanSensor[]> {
    const fan = (id: string, label: string, type: FanSensor['type'], rpm: number, duty: number, max: number): FanSensor => ({
      id, label, type, controller: 'Demo controller', rpm: d(rpm ? wave(rpm, rpm * 0.02, 6) : 0), dutyPct: d(this.duty.get(id) ?? duty), minRpm: 0, maxRpm: max, connected: d(true),
    });
    return [
      fan('cpu1', 'CPU fan 1', 'cpu', 1280, 46, 1800),
      fan('pump', 'AIO pump', 'pump', 2740, 70, 3200),
      fan('gpu1', 'GPU fan 1', 'gpu', 1620, 68, 2600),
      fan('gpu2', 'GPU fan 2', 'gpu', 1140, 68, 2600),
      fan('front', 'Front intake ×3', 'chassis', 920, 40, 1500),
      fan('rad', 'Top radiator ×2', 'aio', 0, 0, 1700),
      { id: 'cha4', label: 'Chassis fan 4', type: 'chassis', controller: 'Demo controller', rpm: unsupported('Header not exposed'), dutyPct: unsupported('Header not exposed'), connected: unavailable('Unknown') },
    ];
  }

  async fanControl(): Promise<FanControlCapability> {
    return { available: true, interface: 'Demo (simulated — changes nothing on this PC)', writableFans: ['cpu1', 'gpu1', 'gpu2', 'front', 'rad'], minDutyPct: 30, failsafeC: 90 };
  }

  async setFanDuty(id: string, pct: number) {
    this.duty.set(id, Math.max(30, Math.min(100, pct)));
  }

  async restoreFanAuto(id: string) {
    this.duty.delete(id);
  }

  async hardware(): Promise<HardwareSection[]> {
    return [{ category: 'Demo machine', items: [{ name: 'Simulated hardware', fields: { Note: 'Turn off Demo telemetry in Settings to see your real hardware.' } }] }];
  }

  async startupApps(): Promise<StartupList> {
    const mk = (name: string, on: boolean, kind: 'app' | 'background' = 'app', ms?: number) => ({ id: `demo-${name}`, name, path: `/demo/${name}`, source: 'Demo entry', location: `/demo/${name}`, scope: 'user' as const, kind, enabled: d(on), startMs: ms ? d(ms) : unsupported('Not timed') });
    return { apps: [mk('Chat app', true, 'app', 2400), mk('Cloud drive', true, 'background', 3100), mk('Game launcher', true, 'app', 5200), mk('Music player', false)], notes: ['Simulated entries. Turn off Demo telemetry to see yours.'] };
  }

  async endProcess() {
    throw new Error('Demo processes cannot be ended');
  }
  async suspendProcess() {
    throw new Error('Demo processes cannot be suspended');
  }
  async setPriority() {
    throw new Error('Demo processes have no priority');
  }
}
