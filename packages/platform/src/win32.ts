import os from 'node:os';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import {
  ok, unavailable, unsupported,
  type CpuInfo, type DiskInfo, type DiskKind, type FanSensor, type GpuInfo, type HardwareSection, type MemoryInfo,
  type NetAdapter, type PowerInfo, type ProcessInfo, type Reading, type TempSensor,
} from '@mantis/core';
import { BaseAdapter } from './base';
import { nvidiaGpus } from './nvidia';
import type { PlatformAdapter } from './types';
import { asArray, cached, powershellJson, run } from './util';
import { ADMIN_HINT, elevatedData } from './elevated/feed';
import { ccdTemps, hardwareOf, isCpu, lhmGpus, logicalLayout, perCore, pick, type LhmHardware, type LhmSensor } from './parse/lhm';
import { parseBatteryReport } from './parse/battery-report';
import { liveClocks } from './parse/win-cpu';
import { integratedByName, loadByAdapter, matchAdapters, memoryByAdapter } from './parse/win-gpu-counters';

const NO_SENSORS =
  'Windows has no built-in API for temperatures and fans. Run LibreHardwareMonitor (or your board vendor tool) so Mantis can read its sensors.';


/**
 * Windows: CIM / performance counters through PowerShell, batched and cached.
 * Temperatures and fans come from LibreHardwareMonitor's WMI provider when it is running (read-only).
 * Fan control is never assumed: Windows exposes no standard writable fan interface.
 */
export class WindowsAdapter extends BaseAdapter implements PlatformAdapter {
  readonly name = 'windows' as const;

  private static = cached(10 * 60_000, () =>
    powershellJson<any>(`
      $cpu = Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,MaxClockSpeed,CurrentClockSpeed
      $os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber
      $board = Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer,Product
      $bios = Get-CimInstance Win32_BIOS | Select-Object Manufacturer,SMBIOSBIOSVersion,ReleaseDate
      $cs = Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model
      $mem = Get-CimInstance Win32_PhysicalMemory | Select-Object DeviceLocator,Capacity,ConfiguredClockSpeed,Manufacturer,PartNumber
      $gpu = Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion,AdapterRAM,AdapterCompatibility
      $pd = Get-PhysicalDisk | Select-Object DeviceId,FriendlyName,MediaType,BusType,HealthStatus,Size
      [pscustomobject]@{cpu=$cpu;os=$os;board=$board;bios=$bios;cs=$cs;mem=@($mem);gpu=@($gpu);pd=@($pd)} | ConvertTo-Json -Depth 4 -Compress`, 20000),
  );

  private perf = cached(900, () =>
    powershellJson<any>(`
      $m = Get-CimInstance Win32_PerfFormattedData_PerfOS_Memory | Select-Object CommittedBytes,CommitLimit,PagesInputPersec,CacheBytes,StandbyCacheNormalPriorityBytes
      $sys = Get-CimInstance Win32_PerfFormattedData_PerfOS_System | Select-Object ContextSwitchesPersec
      $pinfo = Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation | Select-Object Name,ProcessorFrequency,PercentProcessorPerformance
      $pf = Get-CimInstance Win32_PageFileUsage | Select-Object AllocatedBaseSize,CurrentUsage
      $disk = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk | Where-Object Name -ne '_Total' | Select-Object Name,DiskReadBytesPersec,DiskWriteBytesPersec,PercentDiskTime
      $ld = Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2 or DriveType=3' | Select-Object DeviceID,VolumeName,FileSystem,Size,FreeSpace
      $na = Get-NetAdapter | Select-Object Name,InterfaceDescription,Status,LinkSpeed,MacAddress,PhysicalMediaType,Virtual
      $ns = Get-NetAdapterStatistics | Select-Object Name,ReceivedBytes,SentBytes,ReceivedPacketErrors,OutboundPacketErrors
      $eng = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Where-Object Name -like '*engtype_3D' | Select-Object Name,UtilizationPercentage
      $gmem = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | Select-Object Name,DedicatedUsage,SharedUsage
      [pscustomobject]@{m=$m;sys=$sys;pinfo=@($pinfo);pf=@($pf);disk=@($disk);ld=@($ld);na=@($na);ns=@($ns);eng=@($eng);gmem=@($gmem)} | ConvertTo-Json -Depth 4 -Compress`, 10000),
  );

  private lhm = cached(900, async (): Promise<LhmSensor[] | undefined> => {
    try {
      const r = await powershellJson<LhmSensor[] | LhmSensor>(
        `Get-CimInstance -Namespace root/LibreHardwareMonitor -ClassName Sensor -ErrorAction Stop | Select-Object Identifier,Name,SensorType,Value,Parent | ConvertTo-Json -Compress`,
        5000,
      );
      const list = asArray(r);
      return list.length ? list : undefined;
    } catch {
      return undefined;
    }
  });

  private lhmHardware = cached(10 * 60_000, async (): Promise<LhmHardware[]> => {
    try {
      return asArray(await powershellJson<LhmHardware[] | LhmHardware>(`Get-CimInstance -Namespace root/LibreHardwareMonitor -ClassName Hardware -ErrorAction Stop | Select-Object Identifier,Name,HardwareType | ConvertTo-Json -Compress`, 5000));
    } catch {
      return [];
    }
  });

  async osInfo() {
    const base = await super.osInfo();
    const s = await this.static().catch(() => undefined);
    let appearance: 'dark' | 'light' | undefined;
    try {
      const out = await run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'AppsUseLightTheme'], 2000);
      appearance = /0x0\b/.test(out) ? 'dark' : 'light';
    } catch {
      /* default */
    }
    return { ...base, release: s?.os ? `${s.os.Caption} (${s.os.BuildNumber})` : base.release, appearance };
  }

  async cpu(): Promise<CpuInfo> {
    const info = this.baseCpu();
    const s = await this.static().catch(() => undefined);
    const c = asArray(s?.cpu)[0];
    if (c?.Name) info.model = String(c.Name).trim();
    if (c?.NumberOfCores) info.physicalCores = ok(asArray(s.cpu).reduce((a: number, x: any) => a + x.NumberOfCores, 0));
    const p = await this.perf().catch(() => undefined);
    if (p?.sys?.ContextSwitchesPersec !== undefined) info.contextSwitchesPerSec = ok(Number(p.sys.ContextSwitchesPersec));
    // Live clock: os.cpus().speed on Windows is the fixed base clock.
    const clocks = liveClocks(asArray(p?.pinfo));
    const noLive = unavailable<number>('Live clock counters not available');
    info.mhz = clocks.total !== undefined ? ok(clocks.total) : noLive;
    info.cores.forEach((c) => {
      const v = clocks.perCpu[c.index];
      c.mhz = v !== undefined && Number.isFinite(v) ? ok(v) : noLive;
    });
    const lhm = await this.lhm();
    const cpuHw = lhm?.map((x) => hardwareOf(x.Identifier)).find(isCpu);
    if (lhm && cpuHw) {
      const pkg = pick(lhm, cpuHw, 'Temperature', /package|tctl|tdie/i);
      if (pkg !== undefined) info.packageTempC = ok(pkg, 'vendor');
      const w = pick(lhm, cpuHw, 'Power', /package/i);
      if (w !== undefined) info.packagePowerW = ok(w, 'vendor');

      // Per-core temperatures and clocks (Intel: one sensor per core; AMD: clocks per core, temps per CCD).
      const temps = perCore(lhm, cpuHw, 'Temperature');
      const clocks = perCore(lhm, cpuHw, 'Clock');
      const nP = Math.max(temps.p.size, clocks.p.size);
      const nE = Math.max(temps.e.size, clocks.e.size);
      const layout = logicalLayout(nP, nE, info.logicalCores);
      if (layout) {
        const apply = (cores: number[][], t: Map<number, number>, c: Map<number, number>) =>
          cores.forEach((cpus, k) => cpus.forEach((cpu) => {
            if (!info.cores[cpu]) return;
            if (t.has(k)) info.cores[cpu].tempC = ok(t.get(k)!, 'vendor');
            if (c.has(k)) info.cores[cpu].mhz = ok(c.get(k)!, 'vendor');
          }));
        apply(layout.p, temps.p, clocks.p);
        apply(layout.e, temps.e, clocks.e);
        if (nE > 0) {
          const maxOf = (m: Map<number, number>) => (m.size ? ok(Math.max(...m.values()), 'vendor') : unavailable<number>('No sensor'));
          info.groups = ok([
            { id: 'p', label: `Performance cores (${nP})`, kind: 'performance', cpus: layout.p.flat(), tempC: maxOf(temps.p) },
            { id: 'e', label: `Efficiency cores (${nE})`, kind: 'efficiency', cpus: layout.e.flat(), tempC: maxOf(temps.e) },
          ]);
        }
      }
      // AMD: Windows numbers cores CCD by CCD, so each CCD is an equal, contiguous block of logical CPUs.
      const ccds = ccdTemps(lhm, cpuHw);
      if (ccds.length > 1 && info.logicalCores % ccds.length === 0) {
        const per = info.logicalCores / ccds.length;
        info.groups = ok(ccds.map((temp, i) => ({ id: `ccd${i}`, label: `CCD ${i} (CPU ${i * per}–${(i + 1) * per - 1})`, kind: 'ccd' as const, cpus: Array.from({ length: per }, (_, j) => i * per + j), tempC: ok(temp, 'vendor') })));
      }
    } else {
      info.packageTempC = unsupported(NO_SENSORS);
      info.packagePowerW = unsupported(NO_SENSORS);
    }
    return info;
  }

  async memory(): Promise<MemoryInfo> {
    const m = this.baseMemory();
    const p = await this.perf().catch(() => undefined);
    if (p?.m) {
      m.committedBytes = ok(Number(p.m.CommittedBytes));
      m.commitLimitBytes = ok(Number(p.m.CommitLimit));
      m.pagesInPerSec = ok(Number(p.m.PagesInputPersec));
      m.cachedBytes = ok(Number(p.m.CacheBytes) + Number(p.m.StandbyCacheNormalPriorityBytes ?? 0));
    }
    const pf = asArray(p?.pf);
    if (pf.length) {
      m.swapTotalBytes = ok(pf.reduce((a: number, x: any) => a + Number(x.AllocatedBaseSize), 0) * 1024 * 1024);
      m.swapUsedBytes = ok(pf.reduce((a: number, x: any) => a + Number(x.CurrentUsage), 0) * 1024 * 1024);
    }
    if (m.commitLimitBytes.state === 'ok' && m.committedBytes.state === 'ok') {
      m.pressurePct = ok((m.committedBytes.value / m.commitLimitBytes.value) * 100);
    }
    const s = await this.static().catch(() => undefined);
    const mods = asArray(s?.mem);
    m.modules = mods.length
      ? ok(mods.map((x: any) => ({ slot: x.DeviceLocator, sizeBytes: Number(x.Capacity), speedMTs: x.ConfiguredClockSpeed, manufacturer: x.Manufacturer, partNumber: String(x.PartNumber ?? '').trim() })))
      : unavailable('Win32_PhysicalMemory returned nothing');
    return m;
  }

  /**
   * NVIDIA: nvidia-smi. AMD and Intel: LibreHardwareMonitor when it runs (load, temps, clock, power, VRAM);
   * otherwise Windows' own GPU counters, which work for every vendor (load and memory per adapter).
   */
  async gpus(): Promise<GpuInfo[]> {
    const nv = (await nvidiaGpus()) ?? [];
    const s = await this.static().catch(() => undefined);
    const p = await this.perf().catch(() => undefined);
    const [lhm, hw] = await Promise.all([this.lhm(), this.lhmHardware()]);
    const cim = asArray(s?.gpu).filter((g: any) => !/microsoft basic|remote display/i.test(g.Name));
    const driverFor = (name: string) => cim.find((g: any) => g.Name === name || name.includes(g.Name) || g.Name.includes(name))?.DriverVersion;

    const fromLhm = lhm ? lhmGpus(lhm, hw).filter((g) => g.vendor !== 'nvidia' || !nv.length) : [];
    if (fromLhm.length) {
      return [
        ...nv,
        ...fromLhm.map((g, i): GpuInfo => {
          const r = (v: number | undefined, why: string) => (v !== undefined ? ok(v, 'vendor') : unavailable<number>(why));
          const driver = driverFor(g.name);
          return {
            id: `lhm${i}`, name: g.name, vendor: g.vendor, integrated: g.integrated,
            loadPct: r(g.loadPct, 'Not reported'), tempC: r(g.tempC, g.integrated ? 'Integrated GPUs share the CPU sensor' : 'Not reported'),
            hotspotC: r(g.hotspotC, 'No hotspot sensor'), vramUsedBytes: r(g.memUsedBytes, g.integrated ? 'Uses system memory' : 'Not reported'),
            vramTotalBytes: r(g.memTotalBytes, g.integrated ? 'Uses system memory' : 'Not reported'), powerW: r(g.powerW, 'Not reported'),
            powerLimitW: unavailable('Not reported'), clockMHz: r(g.clockMHz, 'Not reported'), fanPct: r(g.fanPct, g.integrated ? 'No fan of its own' : 'Not reported'),
            driver: driver ? ok(driver) : unavailable('Not reported'),
          };
        }),
      ];
    }

    // No LibreHardwareMonitor: Windows GPU counters, matched to adapters only when the match is certain.
    const others = cim.filter((g: any) => !/nvidia/i.test(g.Name) || !nv.length);
    const list = others.map((g: any, i: number) => ({ id: `gpu${i}`, g, integrated: integratedByName(String(g.Name)) }));
    const load = loadByAdapter(asArray(p?.eng));
    const mem = memoryByAdapter(asArray(p?.gmem));
    // nvidia-smi already covers NVIDIA cards, so leave their counters out of the matching.
    const nvLuids = nv.length ? [...mem.keys()].sort((a, b) => (mem.get(b)!.dedicated - mem.get(a)!.dedicated)).slice(0, nv.length) : [];
    for (const l of nvLuids) mem.delete(l);
    const match = matchAdapters(list.map((x: any) => ({ id: x.id, integrated: x.integrated })), mem, load);
    const fromCim: GpuInfo[] = list.map(({ id, g, integrated }: any) => {
      const name: string = g.Name;
      const vendor = /amd|radeon/i.test(name) ? 'amd' : /intel/i.test(name) ? 'intel' : /nvidia/i.test(name) ? 'nvidia' : 'other';
      const luid = match.get(id);
      const ld = luid ? load.get(luid) : undefined;
      const m = luid ? mem.get(luid) : undefined;
      const noMatch = 'Windows counters could not be matched to this adapter';
      return {
        id, name, vendor, integrated,
        loadPct: ld !== undefined ? ok(ld) : unavailable(luid ? 'Idle or not reported' : noMatch),
        tempC: unsupported(NO_SENSORS),
        hotspotC: unsupported(NO_SENSORS),
        vramUsedBytes: m ? ok(integrated ? m.shared : m.dedicated) : unavailable(luid ? 'Not reported' : noMatch),
        vramTotalBytes: !integrated && g.AdapterRAM && Number(g.AdapterRAM) < 4294967295 ? ok(Number(g.AdapterRAM)) : unavailable(integrated ? 'Uses system memory' : 'Windows caps this value at 4 GB'),
        powerW: unsupported(NO_SENSORS),
        powerLimitW: unavailable('Not reported'),
        clockMHz: unsupported(NO_SENSORS),
        fanPct: unavailable('See Fans & Cooling'),
        driver: g.DriverVersion ? ok(g.DriverVersion) : unavailable('Not reported'),
      } as GpuInfo;
    });
    return [...nv, ...fromCim];
  }

  private procs = cached(900, () =>
    powershellJson<any[]>(
      `Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -ne 0 -and $_.Name -ne '_Total' } | Select-Object Name,IDProcess,CreatingProcessID,PercentProcessorTime,WorkingSetPrivate,ThreadCount,HandleCount,IODataBytesPersec,PriorityBase | ConvertTo-Json -Compress`,
      10000,
    ),
  );

  async processes(): Promise<ProcessInfo[]> {
    const ncpu = os.cpus().length;
    const list = asArray(await this.procs().catch(() => []));
    return list.map((p: any) => {
      const base = Number(p.PriorityBase);
      return {
        pid: Number(p.IDProcess),
        ppid: Number(p.CreatingProcessID),
        name: String(p.Name).replace(/#\d+$/, ''),
        cpuPct: Number(p.PercentProcessorTime) / ncpu,
        memBytes: Number(p.WorkingSetPrivate),
        threads: ok(Number(p.ThreadCount)),
        handles: ok(Number(p.HandleCount)),
        diskBytesPerSec: ok(Number(p.IODataBytesPersec)),
        netBytesPerSec: unavailable('Per-process network needs ETW (admin)'),
        gpuPct: unavailable('Per-process GPU counters not read yet'),
        priority: ok(base >= 13 ? 'High' : base >= 10 ? 'Above normal' : base >= 8 ? 'Normal' : base >= 6 ? 'Below normal' : 'Low'),
        protected: Number(p.IDProcess) <= 4 || /^(System|Registry|smss|csrss|wininit|services|lsass|winlogon)$/i.test(p.Name),
      } as ProcessInfo;
    });
  }

  async disks(): Promise<DiskInfo[]> {
    const p = await this.perf().catch(() => undefined);
    const s = await this.static().catch(() => undefined);
    const perfDisks = asArray(p?.disk);
    const physical = asArray(s?.pd);
    const lhm = await this.lhm();
    return asArray(p?.ld).map((d: any) => {
      const letter = String(d.DeviceID);
      const perf = perfDisks.find((x: any) => String(x.Name).includes(letter));
      const pdIndex = perf ? String(perf.Name).split(' ')[0] : undefined;
      const pd = physical.find((x: any) => String(x.DeviceId) === pdIndex);
      const kind: Reading<DiskKind> = pd
        ? ok(pd.BusType === 'NVMe' || pd.BusType === 17 ? 'nvme' : pd.BusType === 'USB' || pd.BusType === 7 ? 'usb' : pd.MediaType === 'HDD' || pd.MediaType === 3 ? 'hdd' : 'ssd')
        : unavailable('Not matched to a physical disk');
      const t = lhm?.find((x) => x.SensorType === 'Temperature' && /(nvme|hdd|ssd)/i.test(x.Identifier) && pdIndex !== undefined && x.Identifier.includes(`/${pdIndex}/`));
      const health = pd?.HealthStatus;
      const rel = pdIndex !== undefined ? elevatedData()?.disks?.find((x) => x.dev === `pd${pdIndex}`) : undefined;
      return {
        id: letter,
        deviceId: pdIndex !== undefined ? `pd${pdIndex}` : letter,
        name: d.VolumeName ? `${d.VolumeName} (${letter})` : letter,
        mount: `${letter}\\`,
        fs: d.FileSystem,
        model: pd?.FriendlyName ? ok(pd.FriendlyName) : unavailable('Not reported'),
        kind,
        totalBytes: d.Size ? ok(Number(d.Size)) : unavailable('Not reported'),
        freeBytes: d.FreeSpace !== undefined && d.FreeSpace !== null ? ok(Number(d.FreeSpace)) : unavailable('Not reported'),
        readBytesPerSec: perf ? ok(Number(perf.DiskReadBytesPersec)) : unavailable('No counters'),
        writeBytesPerSec: perf ? ok(Number(perf.DiskWriteBytesPersec)) : unavailable('No counters'),
        activePct: perf ? ok(Math.min(100, Number(perf.PercentDiskTime))) : unavailable('No counters'),
        tempC: t ? ok(t.Value, 'vendor') : rel?.tempC !== undefined ? ok(rel.tempC, 'admin') : unsupported(NO_SENSORS),
        health: health !== undefined ? ok(health === 'Healthy' || health === 0 ? 'good' : health === 'Warning' || health === 1 ? 'caution' : 'bad') : unavailable('Not reported'),
        wearPct: rel?.wearPct !== undefined ? ok(rel.wearPct, 'admin') : unavailable(`Wear is only readable as admin — ${ADMIN_HINT}`),
      } as DiskInfo;
    });
  }

  async network(): Promise<NetAdapter[]> {
    const p = await this.perf().catch(() => undefined);
    const stats = asArray(p?.ns);
    const ifaces = os.networkInterfaces();
    return asArray(p?.na).map((a: any) => {
      const st = stats.find((x: any) => x.Name === a.Name);
      const now = Date.now();
      const rx = st ? this.rates.rate(`rx:${a.Name}`, Number(st.ReceivedBytes), now) : undefined;
      const tx = st ? this.rates.rate(`tx:${a.Name}`, Number(st.SentBytes), now) : undefined;
      const desc = `${a.Name} ${a.InterfaceDescription}`;
      const kind: NetAdapter['kind'] = a.Virtual ? 'virtual' : /wi-?fi|wireless|802\.11/i.test(desc) ? 'wifi' : /bluetooth/i.test(desc) ? 'bluetooth' : 'ethernet';
      const speed = String(a.LinkSpeed ?? '').match(/([\d.]+)\s*(G|M)bps/);
      const addrs = ifaces[a.Name] ?? [];
      return {
        id: a.Name,
        name: a.Name,
        kind,
        up: a.Status === 'Up',
        speedMbps: speed ? ok(Number(speed[1]) * (speed[2] === 'G' ? 1000 : 1)) : unavailable('Not connected'),
        ipv4: addrs.filter((x) => x.family === 'IPv4').map((x) => x.address),
        ipv6: addrs.filter((x) => x.family === 'IPv6').map((x) => x.address),
        mac: a.MacAddress,
        rxBytesPerSec: st ? (rx === undefined ? unavailable('Measuring') : ok(rx)) : unavailable('No statistics'),
        txBytesPerSec: st ? (tx === undefined ? unavailable('Measuring') : ok(tx)) : unavailable('No statistics'),
        rxTotalBytes: st ? ok(Number(st.ReceivedBytes)) : unavailable('No statistics'),
        txTotalBytes: st ? ok(Number(st.SentBytes)) : unavailable('No statistics'),
        errors: st ? ok(Number(st.ReceivedPacketErrors) + Number(st.OutboundPacketErrors)) : unavailable('No statistics'),
      };
    });
  }

  private batt = cached(5000, () =>
    powershellJson<any>(`
      $b = Get-CimInstance Win32_Battery | Select-Object EstimatedChargeRemaining,BatteryStatus,EstimatedRunTime
      $rate = Get-CimInstance -Namespace root/wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object Discharging,DischargeRate
      $plan = (powercfg /getactivescheme) -replace '.*\\((.*)\\).*','$1'
      [pscustomobject]@{b=$b;plan=$plan;rate=@($rate)} | ConvertTo-Json -Compress`),
  );

  /** Battery wear changes over weeks, so the report is read once an hour. */
  private battWear = cached(60 * 60_000, async () => {
    const file = join(os.tmpdir(), `mantis-battery-${process.pid}.xml`);
    try {
      await run('powercfg', ['/batteryreport', '/xml', '/output', file], 15_000);
      return parseBatteryReport(await fs.readFile(file, 'utf8'));
    } catch {
      return {};
    } finally {
      await fs.rm(file, { force: true }).catch(() => undefined);
    }
  });

  async power(): Promise<PowerInfo> {
    const r = await this.batt().catch(() => undefined);
    const b = asArray(r?.b)[0];
    const wear: ReturnType<typeof parseBatteryReport> = b ? await this.battWear() : {};
    const cpu = await this.cpu();
    const gpus = await this.gpus();
    const gpuW = gpus.find((g) => g.powerW.state === 'ok')?.powerW ?? unavailable('GPU power not reported');
    const parts = [cpu.packagePowerW, gpuW].filter((x) => x.state === 'ok') as { value: number }[];
    return {
      onAc: b ? ok(b.BatteryStatus === 2 || b.BatteryStatus === 6) : ok(true),
      battery: b
        ? ok({
            percent: Number(b.EstimatedChargeRemaining),
            charging: b.BatteryStatus === 6 || b.BatteryStatus === 7 || b.BatteryStatus === 8,
            timeRemainingMin: b.EstimatedRunTime && b.EstimatedRunTime < 71582788 ? Number(b.EstimatedRunTime) : undefined,
            healthPct: wear.fullWh && wear.designWh ? (wear.fullWh / wear.designWh) * 100 : undefined,
            cycles: wear.cycles,
            designWh: wear.designWh,
            fullWh: wear.fullWh,
          }, 'os')
        : unsupported('No battery present'),
      plan: r?.plan ? ok(String(r.plan).trim()) : unavailable('powercfg did not answer'),
      cpuPowerW: cpu.packagePowerW,
      gpuPowerW: gpuW,
      measuredTotalW: parts.length ? ok(parts.reduce((a, x) => a + x.value, 0)) : unavailable('No part reports its power'),
      systemDrawW: (() => {
        if (!b) return unsupported<number>('No battery — whole-system draw is only measured on battery');
        const rr = asArray(r?.rate).find((x: any) => x?.Discharging && Number(x.DischargeRate) > 0);
        return rr ? ok(Number(rr.DischargeRate) / 1000, 'hardware') : unavailable<number>('Measured while running on battery');
      })(),
    };
  }

  async temperatures(): Promise<TempSensor[]> {
    const lhm = await this.lhm();
    if (!lhm) return [];
    return lhm
      .filter((x) => x.SensorType === 'Temperature')
      .map((x) => {
        const id = x.Identifier.toLowerCase();
        const group: TempSensor['group'] = /cpu/.test(id) ? 'cpu' : /gpu/.test(id) ? 'gpu' : /nvme|hdd|ssd/.test(id) ? 'storage' : /ram|memory|dimm/.test(id) ? 'memory' : /lpc|mainboard|superio/.test(id) ? 'board' : 'other';
        return { id: x.Identifier, label: x.Name, group, tempC: ok(x.Value, 'vendor') };
      });
  }

  async fans(): Promise<FanSensor[]> {
    const lhm = await this.lhm();
    if (!lhm) return [];
    const controls = lhm.filter((x) => x.SensorType === 'Control');
    return lhm
      .filter((x) => x.SensorType === 'Fan')
      .map((x) => {
        const ctrl = controls.find((c) => c.Parent === x.Parent && c.Name.replace(/control/i, '').trim() === x.Name.replace(/fan/i, '').trim());
        const l = x.Name.toLowerCase();
        return {
          id: x.Identifier,
          label: x.Name,
          type: /pump/.test(l) ? 'pump' : /cpu/.test(l) ? 'cpu' : /gpu/.test(x.Identifier) ? 'gpu' : 'chassis',
          controller: x.Parent.split('/')[1] ?? 'LibreHardwareMonitor',
          rpm: ok(x.Value, 'vendor'),
          dutyPct: ctrl ? ok(ctrl.Value, 'vendor') : unavailable('Duty not reported'),
          connected: ok(true),
        } as FanSensor;
      });
  }

  async fanControl() {
    const base = await super.fanControl();
    return {
      ...base,
      interface: 'none',
      reason:
        'Windows has no standard writable fan interface. Mantis reads fans through LibreHardwareMonitor (read-only). Control needs a supported vendor interface, which is not connected.',
    };
  }

  async hardware(): Promise<HardwareSection[]> {
    const s = await this.static().catch(() => ({}) as any);
    const f = (o: any) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, String(v ?? '—')]));
    return [
      { category: 'Processor', items: asArray(s.cpu).map((c: any) => ({ name: String(c.Name).trim(), fields: f({ Cores: c.NumberOfCores, 'Max clock': `${c.MaxClockSpeed} MHz` }) })) },
      { category: 'Motherboard', items: [{ name: `${s.board?.Manufacturer ?? ''} ${s.board?.Product ?? ''}`.trim() || '—', fields: f({ System: `${s.cs?.Manufacturer ?? ''} ${s.cs?.Model ?? ''}` }) }] },
      { category: 'BIOS / UEFI', items: [{ name: s.bios?.Manufacturer ?? '—', fields: f({ Version: s.bios?.SMBIOSBIOSVersion, Date: s.bios?.ReleaseDate }) }] },
      { category: 'Memory modules', items: asArray(s.mem).map((m: any) => ({ name: m.DeviceLocator, fields: f({ Size: `${(Number(m.Capacity) / 2 ** 30).toFixed(0)} GB`, Speed: `${m.ConfiguredClockSpeed} MT/s`, Maker: m.Manufacturer, Part: String(m.PartNumber ?? '').trim() }) })) },
      { category: 'Graphics', items: asArray(s.gpu).map((g: any) => ({ name: g.Name, fields: f({ Driver: g.DriverVersion }) })) },
      { category: 'Storage', items: asArray(s.pd).map((d: any) => ({ name: d.FriendlyName, fields: f({ Bus: d.BusType, Media: d.MediaType, Health: d.HealthStatus, Size: `${(Number(d.Size) / 1e9).toFixed(0)} GB` }) })) },
      { category: 'Operating system', items: [{ name: s.os?.Caption ?? 'Windows', fields: f({ Version: s.os?.Version, Build: s.os?.BuildNumber, Arch: os.arch() }) }] },
    ];
  }
}
