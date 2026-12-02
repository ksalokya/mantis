import os from 'node:os';
import { statfsSync } from 'node:fs';
import {
  ok, unavailable, unsupported,
  type CoreGroup, type CpuInfo, type DiskInfo, type FanSensor, type GpuInfo, type HardwareSection, type MemoryInfo,
  type NetAdapter, type PowerInfo, type ProcessInfo, type Reading, type TempSensor,
  valueOf,
} from '@mantis/core';
import { BaseAdapter } from './base';
import type { ProcessOptions } from './types';
import { parseIoregAccelerators } from './parse/gpu';
import {
  cleanIfName, formatMacCores, formatMetal, isHiddenMacVolume, parseAirportRates, parseApfsContainers, parseBatteryDraw, parseDiskutilInfo, parseIfconfigSpeed,
  parseIoregBlockStats, parseIostatMb, parseMountFs, parseNettop, parseSpMemory, parseTopThreads, wholeDisk, type MacMemoryModule,
} from './parse/darwin';
import { ADMIN_HINT, elevatedData } from './elevated/feed';
import type { PlatformAdapter } from './types';
import { cached, run } from './util';

const NO_SMC = 'macOS keeps temperatures and fans behind the SMC; apps need a signed helper to read them';

/** macOS: uses built-in tools (sysctl, vm_stat, ps, netstat, iostat, pmset, ioreg, system_profiler). */
export class DarwinAdapter extends BaseAdapter implements PlatformAdapter {
  readonly name = 'macos' as const;

  private sysctl = async (key: string) => (await run('sysctl', ['-n', key], 2000).catch(() => '')).trim();
  // Things that never (or rarely) change are read once and reused, so each refresh spawns fewer tools.
  private cpuStatic = cached(60 * 60_000, async () => ({ brand: await this.sysctl('machdep.cpu.brand_string'), phys: Number(await this.sysctl('hw.physicalcpu')) }));
  private swVers = cached(60 * 60_000, async () => (await run('sw_vers', ['-productVersion'], 2000).catch(() => '')).trim());
  private appearance = cached(10_000, async () => (await run('defaults', ['read', '-g', 'AppleInterfaceStyle'], 2000).catch(() => '')).trim());
  private pmsetSettings = cached(30_000, async () => run('pmset', ['-g'], 2000).catch(() => ''));
  private hwProfile = cached(10 * 60_000, async () => {
    const j = JSON.parse(await run('system_profiler', ['SPHardwareDataType', 'SPDisplaysDataType', '-json'], 15000));
    return j as { SPHardwareDataType?: any[]; SPDisplaysDataType?: any[] };
  });

  async osInfo() {
    const base = await super.osInfo();
    const [ver, style] = await Promise.all([this.swVers(), this.appearance()]);
    return { ...base, release: ver ? `macOS ${ver}` : base.release, appearance: style === 'Dark' ? ('dark' as const) : ('light' as const) };
  }

  async cpu(): Promise<CpuInfo> {
    const info = this.baseCpu();
    const { brand, phys } = await this.cpuStatic();
    if (brand) info.model = brand;
    if (phys) info.physicalCores = ok(phys);
    info.packageTempC = unsupported(NO_SMC);
    info.packagePowerW = unavailable(`CPU power needs admin — ${ADMIN_HINT}`);
    // Node's os.cpus().speed is a fixed nominal value on macOS (always 2400 on Apple silicon), not the live clock.
    const noClock = unavailable<number>(`macOS reports live clock speed only to admin — ${ADMIN_HINT}`);
    info.mhz = noClock;
    for (const c of info.cores) c.mhz = noClock;
    const groups = (await this.groupsCache().catch(() => null)) ?? undefined;
    info.groups = groups ? ok(groups) : unavailable(info.vendor === 'intel' ? 'Intel Macs have one core type' : 'Core layout not reported');
    const ad = elevatedData();
    if (ad) {
      if (ad.cpuPowerW !== undefined) info.packagePowerW = ok(ad.cpuPowerW, 'admin');
      if (ad.cpuTempC !== undefined) info.packageTempC = ok(ad.cpuTempC, 'admin');
      const cl = ad.clusters ?? [];
      const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
      // Cluster names: E (efficiency), P / P0 / P1 (performance), or one "CPU" figure on Intel.
      const eMhz = avg(cl.filter((c) => c.name.startsWith('E')).map((c) => c.mhz));
      const pMhz = avg(cl.filter((c) => c.name.startsWith('P')).map((c) => c.mhz));
      const allMhz = avg(cl.map((c) => c.mhz));
      for (const c of info.cores) {
        const g = groups?.find((x) => x.cpus.includes(c.index));
        const v = g?.kind === 'efficiency' ? eMhz : g?.kind === 'performance' ? pMhz : allMhz;
        if (v !== undefined) c.mhz = ok(Math.round(v), 'admin');
      }
      const coreMhz = info.cores.map((c) => valueOf(c.mhz)).filter((v): v is number => v !== undefined);
      if (coreMhz.length) info.mhz = ok(Math.round(Math.max(...coreMhz)), 'admin');
    }
    return info;
  }

  async memory(): Promise<MemoryInfo> {
    const m = this.baseMemory();
    const vm = await run('vm_stat', [], 2000).catch(() => '');
    const pageSize = Number(vm.match(/page size of (\d+)/)?.[1] ?? 4096);
    const pages = (k: string) => Number(vm.match(new RegExp(`${k}:\\s+(\\d+)`))?.[1] ?? NaN) * pageSize;
    const free = pages('Pages free');
    const inactive = pages('Pages inactive');
    const spec = pages('Pages speculative');
    const cachedFiles = pages('File-backed pages');
    if (Number.isFinite(free)) {
      m.availableBytes = free + (Number.isFinite(inactive) ? inactive : 0) + (Number.isFinite(spec) ? spec : 0);
      m.usedBytes = m.totalBytes - m.availableBytes;
    }
    if (Number.isFinite(cachedFiles)) m.cachedBytes = ok(cachedFiles);
    const pageins = pages('Pageins');
    if (Number.isFinite(pageins)) {
      const r = this.rates.rate('pageins', pageins / pageSize);
      m.pagesInPerSec = r === undefined ? unavailable('Measuring') : ok(r);
    }
    const swap = await this.sysctl('vm.swapusage'); // total = 2048.00M  used = 1024.00M ...
    const mb = (k: string) => Number(swap.match(new RegExp(`${k} = ([\\d.]+)M`))?.[1]) * 1024 * 1024;
    if (swap) {
      m.swapTotalBytes = ok(mb('total'));
      m.swapUsedBytes = ok(mb('used'));
    }
    const level = Number(await this.sysctl('kern.memorystatus_level')); // % of memory free per the kernel
    if (Number.isFinite(level) && level > 0) m.pressurePct = ok(100 - level);
    m.committedBytes = unsupported('macOS has no commit charge');
    m.commitLimitBytes = unsupported('macOS has no commit limit');
    const mods = await this.memProfile().catch(() => []);
    m.modules = mods.length ? ok(mods) : unavailable('system_profiler did not report memory details');
    return m;
  }

  /**
   * Apple silicon, Intel UHD/Iris and AMD Radeon (Intel Macs) all report load through IOKit.
   * Each IOKit accelerator is matched to a system_profiler GPU by vendor, so an Intel Mac with
   * Intel + AMD graphics gets the right load on each.
   */
  async gpus(): Promise<GpuInfo[]> {
    const prof = await this.hwProfile().catch(() => undefined);
    const accels = parseIoregAccelerators(await run('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator'], 3000).catch(() => ''));
    const used = new Set<number>();
    return (prof?.SPDisplaysDataType ?? []).map((d: any, i: number) => {
      const name: string = d.sppci_model ?? d._name ?? 'GPU';
      const vendor = /apple/i.test(name) ? 'apple' : /amd|radeon/i.test(name) ? 'amd' : /intel/i.test(name) ? 'intel' : /nvidia/i.test(name) ? 'nvidia' : 'other';
      const k = accels.findIndex((a, j) => !used.has(j) && a.vendor === vendor);
      if (k >= 0) used.add(k);
      const a = k >= 0 ? accels[k] : undefined;
      const integrated = vendor === 'apple' || vendor === 'intel' ? true : /builtin|built-in/i.test(String(d.sppci_bus ?? '')) ? true : vendor === 'amd' ? false : undefined;
      const vramText = String(d.spdisplays_vram ?? d.spdisplays_vram_shared ?? '');
      const vramGb = Number(vramText.match(/([\d.]+)\s*GB/i)?.[1]);
      const vramMb = Number(vramText.match(/([\d.]+)\s*MB/i)?.[1]);
      const vramTotal = Number.isFinite(vramGb) ? vramGb * 2 ** 30 : Number.isFinite(vramMb) ? vramMb * 2 ** 20 : undefined;
      return {
        id: `gpu${i}`,
        name,
        vendor,
        integrated,
        loadPct: a?.utilizationPct !== undefined ? ok(a.utilizationPct, 'os') : unavailable('Not reported by IOKit'),
        tempC: unsupported(NO_SMC),
        hotspotC: unsupported(NO_SMC),
        vramUsedBytes: a?.inUseBytes !== undefined ? ok(a.inUseBytes) : unavailable('Not reported'),
        vramTotalBytes: vramTotal && !integrated ? ok(vramTotal) : unavailable(integrated ? 'Shares system memory' : 'Not reported'),
        powerW: elevatedData()?.gpuPowerW !== undefined ? ok(elevatedData()!.gpuPowerW!, 'admin') : unavailable(`GPU power needs admin — ${ADMIN_HINT}`),
        powerLimitW: unsupported('Not exposed'),
        clockMHz: elevatedData()?.gpuMhz !== undefined ? ok(elevatedData()!.gpuMhz!, 'admin') : unavailable(`GPU clock needs admin — ${ADMIN_HINT}`),
        fanPct: unsupported(NO_SMC),
        driver: ok(formatMetal(d.spdisplays_mtlgpufamilysupport) ?? 'Metal'),
      } as GpuInfo;
    });
  }

  // Core layout never changes while running: 5 sysctl calls once, not every second.
  private groupsCache = cached(60 * 60_000, async () => (await this.appleGroups(os.cpus().length)) ?? null);

  /** Apple silicon: performance and efficiency clusters from sysctl hw.perflevel*. */
  private async appleGroups(logical: number): Promise<CoreGroup[] | undefined> {
    const levels = Number(await this.sysctl('hw.nperflevels'));
    if (!(levels > 1)) return undefined;
    const groups: CoreGroup[] = [];
    let next = 0;
    // macOS numbers efficiency cores first on Apple silicon (perflevel1 = efficiency).
    for (const lvl of [levels - 1, 0]) {
      const n = Number(await this.sysctl(`hw.perflevel${lvl}.logicalcpu`));
      const name = (await this.sysctl(`hw.perflevel${lvl}.name`)) || (lvl === 0 ? 'Performance' : 'Efficiency');
      if (!n) return undefined;
      groups.push({ id: lvl === 0 ? 'p' : 'e', label: `${name} cores (${n})`, kind: lvl === 0 ? 'performance' : 'efficiency', cpus: Array.from({ length: n }, (_, j) => next + j), tempC: unsupported(NO_SMC) });
      next += n;
    }
    return next === logical ? groups : undefined;
  }

  async processes(opts: ProcessOptions = {}): Promise<ProcessInfo[]> {
    // top and nettop are only worth their cost on the Processes screen, which shows threads and network.
    const [out, threads, net] = await Promise.all([
      run('ps', ['-axo', 'pid=,ppid=,pcpu=,rss=,nice=,user=,comm='], 4000).catch(() => ''),
      opts.detail ? this.threads() : Promise.resolve(undefined),
      opts.detail ? this.nettop() : Promise.resolve(undefined),
    ]);
    const now = Date.now();
    const myUser = os.userInfo().username;
    const ncpu = os.cpus().length;
    return out
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => {
        const m = l.trim().match(/^(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(.+)$/);
        if (!m) return undefined;
        const path = m[7];
        const nice = Number(m[5]);
        return {
          pid: Number(m[1]),
          ppid: Number(m[2]),
          name: path.split('/').pop() ?? path,
          path,
          user: m[6],
          cpuPct: Number(m[3]) / ncpu,
          memBytes: Number(m[4]) * 1024,
          threads: !threads ? unavailable('Shown on the Processes screen') : threads.has(Number(m[1])) ? ok(threads.get(Number(m[1]))!) : unavailable('Not listed by top'),
          handles: unsupported('macOS has no handle count'),
          diskBytesPerSec: unavailable('Per-process disk needs admin (fs_usage)'),
          netBytesPerSec: (() => {
            if (!net) return unavailable('Shown on the Processes screen');
            const b = net.get(Number(m[1]));
            if (!b) return net.size ? ok(0) : unavailable('nettop did not answer'); // nettop lists every process that has used the network
            const r = this.rates.rate(`net:${m[1]}`, b.in + b.out, now);
            return r === undefined ? unavailable('Measuring') : ok(r);
          })(),
          gpuPct: unsupported('Not exposed per process'),
          priority: ok(nice < 0 ? 'High' : nice > 0 ? 'Low' : 'Normal'),
          protected: m[6] !== myUser && myUser !== 'root',
        } as ProcessInfo;
      })
      .filter((p): p is ProcessInfo => !!p);
  }

  private apfs = cached(60_000, async () => parseApfsContainers(await run('diskutil', ['apfs', 'list'], 5000).catch(() => '')));
  private mounts = cached(30_000, async () => parseMountFs(await run('mount', [], 3000).catch(() => '')));
  private diskInfo = new Map<string, () => Promise<ReturnType<typeof parseDiskutilInfo>>>();
  private infoFor(disk: string) {
    if (!this.diskInfo.has(disk)) this.diskInfo.set(disk, cached(5 * 60_000, async () => parseDiskutilInfo(await run('diskutil', ['info', disk], 5000).catch(() => ''))));
    return this.diskInfo.get(disk)!();
  }
  /** Thread counts per process (top is fast enough every few seconds). */
  private threads = cached(4000, async () => parseTopThreads(await run('top', ['-l', '1', '-n', '0', '-stats', 'pid,th'], 6000).catch(() => '')));
  /** Cumulative network bytes per process — nettop works without admin. */
  private nettop = cached(1500, async () => parseNettop(await run('nettop', ['-P', '-L', '1', '-x', '-J', 'bytes_in,bytes_out'], 6000).catch(() => '')));
  /** Wi-Fi transmit rate — system_profiler is slow, so it is cached for a minute. */
  private airport = cached(60_000, async () => parseAirportRates(JSON.parse((await run('system_profiler', ['SPAirPortDataType', '-json'], 15000).catch(() => '{}')) || '{}')));
  private memProfile = cached(10 * 60_000, async () => parseSpMemory(JSON.parse((await run('system_profiler', ['SPMemoryDataType', '-json'], 15000).catch(() => '{}')) || '{}')));

  /**
   * APFS volumes sit on a synthesized disk (disk3) inside a container stored on a physical disk (disk0).
   * Space is read per volume but counted once per container; I/O counters exist only for the
   * physical disk, so each volume shows its drive's traffic (read and write from IOKit, or
   * combined from iostat if IOKit does not answer).
   */
  async disks(): Promise<DiskInfo[]> {
    const [df, ioreg, iostat, containers] = await Promise.all([
      run('df', ['-kP'], 3000).catch(() => ''),
      run('ioreg', ['-r', '-c', 'IOBlockStorageDriver', '-w0', '-l'], 4000).catch(() => ''),
      run('iostat', ['-Id', '-c', '1'], 3000).catch(() => ''),
      this.apfs(),
    ]);
    const fsByMount = await this.mounts();
    const stats = parseIoregBlockStats(ioreg);
    const mbByDisk = parseIostatMb(iostat);
    const now = Date.now();
    const rates = new Map<string, { r?: number; w?: number; combined?: number; source: 'ioreg' | 'iostat' | 'none' }>();
    const rateFor = (phys: string) => {
      if (rates.has(phys)) return rates.get(phys)!;
      const s = stats.get(phys);
      const mb = mbByDisk.get(phys);
      const v = s
        ? { r: this.rates.rate(`rd:${phys}`, s.read, now), w: this.rates.rate(`wr:${phys}`, s.write, now), source: 'ioreg' as const }
        : mb !== undefined
          ? { combined: this.rates.rate(`io:${phys}`, mb * 1024 * 1024, now), source: 'iostat' as const }
          : { source: 'none' as const };
      rates.set(phys, v);
      return v;
    };

    const rows = df.split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((f) => f[0]?.startsWith('/dev/disk'));
    const seen = new Set<string>();
    const out: DiskInfo[] = [];
    for (const f of rows) {
      const mount = f.slice(5).join(' ');
      if (isHiddenMacVolume(mount)) continue;
      if (seen.has(mount)) continue;
      seen.add(mount);
      const container = wholeDisk(f[0]);
      const phys = containers.get(container) ?? container;
      let total: number | undefined;
      let free: number | undefined;
      try {
        const st = statfsSync(mount);
        total = st.blocks * st.bsize;
        free = st.bavail * st.bsize;
      } catch {
        /* skip */
      }
      const r = rateFor(phys);
      const info = /^disk\d+$/.test(phys) ? await this.infoFor(phys) : {};
      const measuring = unavailable<number>('Measuring');
      const noCounters = unavailable<number>(`No I/O counters for ${phys}`);
      out.push({
        id: f[0],
        spaceId: container,
        deviceId: phys,
        name: mount === '/' ? 'Macintosh HD' : mount.split('/').pop() || mount,
        mount,
        fs: fsByMount.get(mount),
        model: info.model ? ok(info.model) : unavailable('diskutil did not report a model'),
        kind: ok(/usb/i.test(info.protocol ?? '') || mount.startsWith('/Volumes/') ? 'usb' : info.solidState === false ? 'hdd' : /pci|fabric|nvme/i.test(info.protocol ?? '') ? 'nvme' : 'ssd'),
        totalBytes: total !== undefined ? ok(total) : unavailable('Not readable'),
        freeBytes: free !== undefined ? ok(free) : unavailable('Not readable'),
        readBytesPerSec:
          r.source === 'ioreg' ? (r.r === undefined ? measuring : ok(r.r))
            : r.source === 'iostat' ? (r.combined === undefined ? measuring : ok(r.combined))
            : noCounters,
        writeBytesPerSec:
          r.source === 'ioreg' ? (r.w === undefined ? measuring : ok(r.w))
            : r.source === 'iostat' ? unavailable('iostat only reports read and write together (shown as read)')
            : noCounters,
        activePct: unavailable('Not reported on macOS'),
        tempC: unsupported(NO_SMC),
        health: info.smart ? ok(info.smart, 'hardware') : unavailable(info.smartNote ?? 'This drive does not report SMART status'),
        wearPct: unavailable('Wear level needs smartctl'),
      });
    }
    return out;
  }

  private wired = new Map<string, { at: number; v?: number }>();
  /** Ethernet link speed from `ifconfig` (e.g. "media: autoselect (1000baseT …)"), cached for a minute. */
  private async wiredSpeed(iface: string): Promise<number | undefined> {
    if (!/^en\d+$/.test(iface)) return undefined;
    const c = this.wired.get(iface);
    if (c && Date.now() - c.at < 60_000) return c.v;
    const v = parseIfconfigSpeed(await run('ifconfig', [iface], 2000).catch(() => ''));
    this.wired.set(iface, { at: Date.now(), v });
    return v;
  }

  async network(): Promise<NetAdapter[]> {
    const [out, wifi] = await Promise.all([run('netstat', ['-ibn'], 3000).catch(() => ''), this.airport().catch(() => new Map<string, number>())]);
    const ifaces = os.networkInterfaces();
    const seen = new Set<string>();
    const list: NetAdapter[] = [];
    for (const line of out.split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 10 || seen.has(f[0]) || !f[2]?.startsWith('<Link')) continue;
      seen.add(f[0]);
      const name = cleanIfName(f[0]); // netstat marks down interfaces with *
      // Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll
      const hasMac = /:/.test(f[3]);
      const off = hasMac ? 0 : -1;
      const ib = Number(f[6 + off]);
      const ob = Number(f[9 + off]);
      const errs = Number(f[5 + off]) + Number(f[8 + off]);
      const now = Date.now();
      const rx = this.rates.rate(`rx:${name}`, ib, now);
      const tx = this.rates.rate(`tx:${name}`, ob, now);
      const addrs = ifaces[name] ?? [];
      const kind: NetAdapter['kind'] = name === 'lo0' ? 'loopback' : (wifi.size ? wifi.has(name) : /^en0$/.test(name)) ? 'wifi' : /^en\d/.test(name) ? 'ethernet' : /^(utun|awdl|llw|bridge|gif|stf|anpi|ap)\d*/.test(name) ? 'virtual' : 'other';
      list.push({
        id: name,
        name,
        kind,
        up: addrs.length > 0,
        speedMbps: wifi.has(name) ? ok(wifi.get(name)!) : (await this.wiredSpeed(name)) !== undefined ? ok((await this.wiredSpeed(name))!) : unavailable(addrs.length ? 'Link speed not reported for this adapter' : 'Not connected'),
        ipv4: addrs.filter((a) => a.family === 'IPv4').map((a) => a.address),
        ipv6: addrs.filter((a) => a.family === 'IPv6').map((a) => a.address),
        mac: hasMac ? f[3] : undefined,
        rxBytesPerSec: rx === undefined ? unavailable('Measuring') : ok(rx),
        txBytesPerSec: tx === undefined ? unavailable('Measuring') : ok(tx),
        rxTotalBytes: ok(ib),
        txTotalBytes: ok(ob),
        errors: Number.isFinite(errs) ? ok(errs) : unavailable('Not reported'),
      });
    }
    return list;
  }

  async power(): Promise<PowerInfo> {
    const batt = await run('pmset', ['-g', 'batt'], 2000).catch(() => '');
    const pct = batt.match(/(\d+)%/);
    const onAc: Reading<boolean> = batt ? ok(/AC Power/.test(batt)) : unavailable('pmset did not answer');
    let battery: PowerInfo['battery'] = unsupported('No battery present');
    let reg = '';
    if (pct) {
      const remain = batt.match(/(\d+):(\d+) remaining/);
      reg = await run('ioreg', ['-r', '-c', 'AppleSmartBattery'], 3000).catch(() => '');
      const n = (k: string) => Number(reg.match(new RegExp(`"${k}" = (\\d+)`))?.[1]);
      const cycles = n('CycleCount');
      const maxCap = n('AppleRawMaxCapacity') || n('MaxCapacity');
      const design = n('DesignCapacity');
      battery = ok(
        {
          percent: Number(pct[1]),
          charging: /charging;/.test(batt) && !/discharging/.test(batt),
          timeRemainingMin: remain ? Number(remain[1]) * 60 + Number(remain[2]) : undefined,
          healthPct: maxCap && design ? (maxCap / design) * 100 : undefined,
          cycles: Number.isFinite(cycles) ? cycles : undefined,
        },
        'hardware',
      );
    }
    const low = await this.pmsetSettings();
    const ad = elevatedData();
    const lowPower = low.match(/lowpowermode\s+(\d)/)?.[1];
    return {
      onAc,
      battery,
      plan: lowPower !== undefined ? ok(lowPower === '1' ? 'Low Power Mode' : 'Automatic') : unavailable('Not reported'),
      cpuPowerW: ad?.cpuPowerW !== undefined ? ok(ad.cpuPowerW, 'admin') : unavailable(`CPU power needs admin — ${ADMIN_HINT}`),
      gpuPowerW: ad?.gpuPowerW !== undefined ? ok(ad.gpuPowerW, 'admin') : unavailable(`GPU power needs admin — ${ADMIN_HINT}`),
      measuredTotalW: ad?.cpuPowerW !== undefined ? ok(ad.cpuPowerW + (ad.gpuPowerW ?? 0) + (ad.anePowerW ?? 0), 'admin') : unavailable(`No part reports its power without admin — ${ADMIN_HINT}`),
      systemDrawW: (() => {
        if (!pct) return unsupported<number>('No battery — whole-system draw is only measured on battery');
        const d = parseBatteryDraw(reg);
        if (!d) return unavailable<number>('Battery does not report voltage and current');
        return d.watts !== undefined ? ok(d.watts, 'hardware') : unavailable<number>('Measured while running on battery');
      })(),
    };
  }

  async temperatures(): Promise<TempSensor[]> {
    // Without admin: NO_SMC — the Thermals screen explains why the list is empty.
    // With admin on Intel Macs, powermetrics' SMC sampler gives CPU and GPU die temperatures.
    const ad = elevatedData();
    const out: TempSensor[] = [];
    if (ad?.cpuTempC !== undefined) out.push({ id: 'smc-cpu', label: 'CPU die', group: 'cpu', tempC: ok(ad.cpuTempC, 'admin'), limitC: 100 });
    if (ad?.gpuTempC !== undefined) out.push({ id: 'smc-gpu', label: 'GPU die', group: 'gpu', tempC: ok(ad.gpuTempC, 'admin'), limitC: 100 });
    return out;
  }

  async fans(): Promise<FanSensor[]> {
    return (elevatedData()?.fans ?? []).map((f, i) => ({
      id: `smc-fan-${i}`,
      label: f.name,
      type: 'other',
      controller: 'SMC (read through powermetrics)',
      rpm: ok(f.rpm, 'admin'),
      dutyPct: unsupported('Mantis does not write to the SMC'),
      connected: ok(true),
    }));
  }

  async fanControl() {
    return { ...(await super.fanControl()), interface: 'none', reason: `${NO_SMC}. Mantis does not write to the SMC.` };
  }

  async hardware(): Promise<HardwareSection[]> {
    const [mods, disks] = await Promise.all([this.memProfile().catch(() => [] as MacMemoryModule[]), this.disks().catch(() => [] as DiskInfo[])]);
    const prof = await this.hwProfile().catch(() => undefined);
    const hw = prof?.SPHardwareDataType?.[0] ?? {};
    const cpu = await this.cpu();
    const osi = await this.osInfo();
    return [
      { category: 'Processor', items: [{ name: cpu.model, fields: { Cores: formatMacCores(hw.number_processors) ?? String(cpu.logicalCores), Chip: hw.chip_type ?? '—' } }] },
      { category: 'Model', items: [{ name: hw.machine_name ?? 'Mac', fields: { Identifier: hw.machine_model ?? '—', Firmware: hw.boot_rom_version ?? '—' } }] },
      {
        category: 'Memory',
        items: (mods.length ? mods : [{ slot: 'Memory', sizeBytes: os.totalmem() } as MacMemoryModule]).map((x) => ({
          name: `${x.slot} · ${(x.sizeBytes / 2 ** 30).toFixed(0)} GB`,
          fields: Object.fromEntries(Object.entries({ Type: x.type, Speed: x.speedMTs ? `${x.speedMTs} MT/s` : undefined, Maker: x.manufacturer, Part: x.partNumber }).filter(([, v]) => v)) as Record<string, string>,
        })),
      },
      {
        category: 'Storage',
        items: await Promise.all([...new Set(disks.map((d) => d.deviceId).filter((x): x is string => !!x && /^disk\d+$/.test(x)))].map(async (dev) => {
          const i = await this.infoFor(dev);
          const vols = disks.filter((d) => d.deviceId === dev);
          return { name: i.model ?? dev, fields: Object.fromEntries(Object.entries({ Device: dev, Bus: i.protocol, Type: i.solidState === undefined ? undefined : i.solidState ? 'SSD' : 'HDD', 'SMART status': i.smart === 'good' ? 'Verified' : i.smart === 'bad' ? 'Failing' : i.smartNote, Volumes: vols.map((v) => v.name).join(', ') }).filter(([, v]) => v)) as Record<string, string> };
        })),
      },
      { category: 'Graphics', items: (prof?.SPDisplaysDataType ?? []).map((d: any) => ({ name: d.sppci_model ?? d._name, fields: { Cores: String(d.sppci_cores ?? '—'), Metal: formatMetal(d.spdisplays_mtlgpufamilysupport) ?? '—' } })) },
      { category: 'Operating system', items: [{ name: osi.release, fields: { Kernel: os.release(), Arch: osi.arch, Host: osi.hostname } }] },
    ];
  }
}
