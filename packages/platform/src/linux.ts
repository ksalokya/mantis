import os from 'node:os';
import { promises as fs, statfsSync } from 'node:fs';
import {
  ok, unavailable, unsupported,
  type CpuInfo, type DiskInfo, type DiskKind, type FanControlCapability, type FanSensor, type FanType, type GpuInfo,
  type HardwareSection, type MemoryInfo, type NetAdapter, type PowerInfo, type ProcessInfo, type Reading,
  type TempSensor,
} from '@mantis/core';
import { BaseAdapter } from './base';
import type { ProcessOptions } from './types';
import { coreGroups, logicalCpusForCoreId, parseCpuList } from './parse/cpu-topology';
import { busyFromRc6, looksIntegrated, parseDpmActive, parseLspciName, PCI_VENDOR } from './parse/gpu';
import { nvidiaGpus } from './nvidia';
import type { PlatformAdapter } from './types';
import { clamp, exists, listDir, readNum, readText, run, writable } from './util';
import { ADMIN_HINT, elevatedData } from './elevated/feed';

const HWMON = '/sys/class/hwmon';
const CLK_TCK = 100;
const PAGE = 4096;

interface Chip {
  dir: string;
  name: string;
}

async function hwmonChips(): Promise<Chip[]> {
  const dirs = await listDir(HWMON);
  return Promise.all(
    dirs.map(async (d) => ({ dir: `${HWMON}/${d}`, name: (await readText(`${HWMON}/${d}/name`)) ?? d })),
  );
}

function tempGroup(chip: string, label: string): TempSensor['group'] {
  const c = chip.toLowerCase();
  const l = label.toLowerCase();
  if (/k10temp|coretemp|zenpower|cpu_thermal/.test(c) || /package|tctl|tdie|core|ccd/.test(l)) return 'cpu';
  if (/amdgpu|nouveau|radeon|i915|xe/.test(c)) return 'gpu';
  if (/nvme|drivetemp/.test(c)) return 'storage';
  if (/spd|jc42|ddr/.test(c)) return 'memory';
  if (/liquid|coolant|kraken|corsair|nzxt/.test(c + l)) return 'liquid';
  if (/nct|it8|acpitz|asus|gigabyte|w83|f71/.test(c)) return 'board';
  return 'other';
}

function fanType(label: string): FanType {
  const l = label.toLowerCase();
  if (/pump/.test(l)) return 'pump';
  if (/aio|rad/.test(l)) return 'aio';
  if (/cpu/.test(l)) return 'cpu';
  if (/gpu/.test(l)) return 'gpu';
  if (/psu/.test(l)) return 'psu';
  if (/sys|cha|case|chassis/.test(l)) return 'chassis';
  return 'other';
}

/** Linux: reads /proc and /sys directly. No extra tools needed for most readings. */
export class LinuxAdapter extends BaseAdapter implements PlatformAdapter {
  readonly name = 'linux' as const;
  private procPrev = new Map<number, { ticks: number; t: number; pct: number }>();
  private users = new Map<number, string>();
  private savedPwmEnable = new Map<string, string>();

  async osInfo() {
    const base = await super.osInfo();
    const pretty = (await readText('/etc/os-release'))?.match(/^PRETTY_NAME="?([^"\n]+)/m)?.[1];
    return { ...base, release: pretty ? `${pretty} · ${base.release}` : base.release };
  }

  async cpu(): Promise<CpuInfo> {
    const info = this.baseCpu();
    const cpuinfo = (await readText('/proc/cpuinfo')) ?? '';
    const cores = new Set<string>();
    let phys = '0';
    for (const line of cpuinfo.split('\n')) {
      const [k, v] = line.split(':').map((s) => s?.trim());
      if (k === 'physical id') phys = v;
      if (k === 'core id') cores.add(`${phys}:${v}`);
    }
    if (cores.size) info.physicalCores = ok(cores.size);

    // Per-core clocks from cpufreq (kHz)
    await Promise.all(
      info.cores.map(async (c) => {
        const khz = await readNum(`/sys/devices/system/cpu/cpu${c.index}/cpufreq/scaling_cur_freq`);
        if (khz) c.mhz = ok(khz / 1000);
      }),
    );
    const mhzVals = info.cores.map((c) => (c.mhz.state === 'ok' ? c.mhz.value : 0)).filter(Boolean);
    if (mhzVals.length) info.mhz = ok(mhzVals.reduce((a, b) => a + b, 0) / mhzVals.length);

    // Temperatures from hwmon
    const temps = await this.temperatures();
    const pkg = temps.find((t) => t.group === 'cpu' && /package|tctl|tdie/i.test(t.label)) ?? temps.find((t) => t.group === 'cpu');
    if (pkg) info.packageTempC = pkg.tempC;

    // Core layout: Intel performance/efficiency cores, AMD CCDs (cores sharing an L3 cache).
    const n = info.cores.length;
    const sysCpu = (i: number, f: string) => `/sys/devices/system/cpu/cpu${i}/${f}`;
    const coreIds = await Promise.all(info.cores.map((c) => readNum(sysCpu(c.index, 'topology/core_id'))));
    const pkgIds = await Promise.all(info.cores.map((c) => readNum(sysCpu(c.index, 'topology/physical_package_id'))));
    const pCores = parseCpuList(await readText('/sys/devices/cpu_core/cpus'));
    const eCores = parseCpuList(await readText('/sys/devices/cpu_atom/cpus'));
    const l3 = await Promise.all(info.cores.map((c) => readText(sysCpu(c.index, 'cache/index3/shared_cpu_list'))));
    const groups = coreGroups({ vendor: info.vendor, logicalCpus: n, hybrid: { performance: pCores, efficiency: eCores }, l3SharedLists: l3 });
    if (groups) info.groups = ok(groups);
    else info.groups = unavailable(n > 1 ? 'All cores share one cache and core type' : 'Single core');

    // Intel coretemp "Core N" is the physical core id: give it to every logical CPU on that core.
    const chipPkg = new Map<string, number>();
    for (const t of temps) {
      const m = t.label.match(/^Package id (\d+)$/i);
      if (m) chipPkg.set(t.id.split(':')[2], Number(m[1]));
    }
    for (const t of temps) {
      const m = t.label.match(/^Core (\d+)$/i);
      if (!m) continue;
      for (const cpu of logicalCpusForCoreId(coreIds, Number(m[1]), pkgIds, chipPkg.get(t.id.split(':')[2]) ?? 0)) {
        if (info.cores[cpu]) info.cores[cpu].tempC = t.tempC;
      }
    }
    // AMD k10temp "Tccd1", "Tccd2" … are the CCD temperatures, in CCD order.
    const ccd = temps.filter((t) => /^Tccd\d+$/i.test(t.label)).sort((a, b) => Number(a.label.slice(4)) - Number(b.label.slice(4)));
    if (groups && ccd.length && groups.every((g) => g.kind === 'ccd')) {
      groups.forEach((g, i) => {
        if (ccd[i]) {
          g.tempC = ccd[i].tempC;
          for (const cpu of g.cpus) if (info.cores[cpu] && info.cores[cpu].tempC.state !== 'ok') info.cores[cpu].tempC = ccd[i].tempC;
        }
      });
    }
    // Groups without their own sensor (Intel P/E cores) show their hottest core.
    for (const g of groups ?? []) {
      if (g.tempC.state === 'ok') continue;
      const vals = g.cpus.map((c) => info.cores[c]?.tempC).filter((r): r is Extract<Reading<number>, { state: 'ok' }> => r?.state === 'ok');
      if (vals.length) g.tempC = ok(Math.max(...vals.map((v) => v.value)), 'hardware');
    }

    // Package power from Intel/AMD RAPL (often root-only)
    const energy = await readNum('/sys/class/powercap/intel-rapl:0/energy_uj');
    if (energy !== undefined) {
      const w = this.rates.rate('rapl', energy / 1e6);
      info.packagePowerW = w === undefined ? unavailable('Measuring — needs two samples') : ok(w, 'hardware');
    } else if (await exists('/sys/class/powercap/intel-rapl:0')) {
      info.packagePowerW = unavailable(`RAPL energy counter needs root — ${ADMIN_HINT}`);
    }
    const adW = elevatedData()?.cpuPowerW;
    if (info.packagePowerW.state !== 'ok' && adW !== undefined) info.packagePowerW = ok(adW, 'admin');

    const stat = (await readText('/proc/stat')) ?? '';
    const ctxt = Number(stat.match(/^ctxt (\d+)/m)?.[1]);
    if (Number.isFinite(ctxt)) {
      const r = this.rates.rate('ctxt', ctxt);
      info.contextSwitchesPerSec = r === undefined ? unavailable('Measuring') : ok(r);
    }
    return info;
  }

  async memory(): Promise<MemoryInfo> {
    const m = this.baseMemory();
    const text = (await readText('/proc/meminfo')) ?? '';
    const kb = (k: string) => {
      const v = text.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))?.[1];
      return v === undefined ? undefined : Number(v) * 1024;
    };
    const total = kb('MemTotal');
    const avail = kb('MemAvailable');
    if (total && avail !== undefined) {
      m.totalBytes = total;
      m.availableBytes = avail;
      m.usedBytes = total - avail;
    }
    const r = (v: number | undefined): Reading<number> => (v === undefined ? unavailable('Not in /proc/meminfo') : ok(v));
    m.cachedBytes = r((kb('Cached') ?? 0) + (kb('Buffers') ?? 0));
    m.committedBytes = r(kb('Committed_AS'));
    m.commitLimitBytes = r(kb('CommitLimit'));
    const swapT = kb('SwapTotal');
    m.swapTotalBytes = r(swapT);
    m.swapUsedBytes = swapT === undefined ? unavailable('No swap info') : ok(swapT - (kb('SwapFree') ?? 0));

    const vm = (await readText('/proc/vmstat')) ?? '';
    const pswpin = Number(vm.match(/^pswpin (\d+)/m)?.[1]);
    if (Number.isFinite(pswpin)) {
      const rate = this.rates.rate('pswpin', pswpin);
      m.pagesInPerSec = rate === undefined ? unavailable('Measuring') : ok(rate);
    }
    const psi = await readText('/proc/pressure/memory');
    const some = psi?.match(/some avg10=([\d.]+)/)?.[1];
    m.pressurePct = some !== undefined ? ok(Number(some)) : unsupported('Kernel has no pressure (PSI) support');
    const adMem = elevatedData()?.memory;
    m.modules = adMem?.length ? ok(adMem, 'admin') : unavailable(`Module details need root (dmidecode) — ${ADMIN_HINT}`);
    return m;
  }

  private rc6 = new Map<string, { rc6Ms: number; t: number }>();

  /**
   * NVIDIA through nvidia-smi; AMD (amdgpu) and Intel (i915 / xe) through the kernel's DRM and hwmon files.
   * An Intel or AMD integrated GPU is listed next to an NVIDIA card, not hidden by it.
   */
  async gpus(): Promise<GpuInfo[]> {
    const nv = (await nvidiaGpus()) ?? [];
    const out: GpuInfo[] = [...nv];
    for (const card of (await listDir('/sys/class/drm')).filter((d) => /^card\d+$/.test(d))) {
      const cardDir = `/sys/class/drm/${card}`;
      const dev = `${cardDir}/device`;
      const vendorId = await readText(`${dev}/vendor`);
      if (!vendorId) continue;
      const vendor = PCI_VENDOR[vendorId] ?? 'other';
      if (vendor === 'nvidia' && nv.length) continue; // already read through nvidia-smi
      const uevent = (await readText(`${dev}/uevent`)) ?? '';
      const driver = uevent.match(/DRIVER=(\S+)/)?.[1] ?? 'unknown';
      const slot = uevent.match(/PCI_SLOT_NAME=(\S+)/)?.[1];
      const lspci = slot ? await run('lspci', ['-mm', '-s', slot], 1500).catch(() => undefined) : undefined;
      const name = parseLspciName(lspci) ?? (await readText(`${dev}/product_name`)) ?? `${vendor === 'amd' ? 'AMD' : vendor === 'intel' ? 'Intel' : 'Unknown'} GPU (${card})`;

      const hw = (await listDir(`${dev}/hwmon`))[0];
      const hwDir = hw ? `${dev}/hwmon/${hw}` : undefined;
      const temps = new Map<string, number>();
      if (hwDir) {
        for (const f of (await listDir(hwDir)).filter((x) => /^temp\d+_input$/.test(x))) {
          const i = f.match(/\d+/)![0];
          const v = await readNum(`${hwDir}/${f}`);
          if (v !== undefined) temps.set(((await readText(`${hwDir}/temp${i}_label`)) ?? `temp${i}`).toLowerCase(), v / 1000);
        }
      }
      const temp = temps.get('edge') ?? temps.get('pkg') ?? temps.get('temp1') ?? [...temps.values()][0];
      const hot = temps.get('junction') ?? temps.get('hotspot');

      let power: number | undefined = hwDir ? ((await readNum(`${hwDir}/power1_average`)) ?? (await readNum(`${hwDir}/power1_input`))) : undefined;
      if (power !== undefined) power /= 1e6;
      else if (hwDir) {
        // Intel Arc reports an energy counter (µJ) instead of watts.
        const e = await readNum(`${hwDir}/energy1_input`);
        if (e !== undefined) power = this.rates.rate(`gpuE:${card}`, e / 1e6);
      }
      const cap = hwDir ? await readNum(`${hwDir}/power1_cap`) : undefined;

      let load: Reading<number> = unavailable('Driver does not report load');
      let clock: number | undefined;
      if (vendor === 'amd') {
        const busy = await readNum(`${dev}/gpu_busy_percent`);
        if (busy !== undefined) load = ok(busy, 'hardware');
        clock = parseDpmActive(await readText(`${dev}/pp_dpm_sclk`)) ?? ((v) => (v ? v / 1e6 : undefined))(hwDir ? await readNum(`${hwDir}/freq1_input`) : undefined);
      } else if (vendor === 'intel') {
        clock = (await readNum(`${cardDir}/gt_act_freq_mhz`)) ?? (await readNum(`${cardDir}/gt_cur_freq_mhz`)) ?? (await readNum(`${dev}/tile0/gt0/freq0/act_freq`)) ?? (await readNum(`${dev}/tile0/gt0/freq0/cur_freq`));
        const rc6 = (await readNum(`${cardDir}/gt/gt0/rc6_residency_ms`)) ?? (await readNum(`${cardDir}/power/rc6_residency_ms`)) ?? (await readNum(`${dev}/tile0/gt0/gtidle/idle_residency_ms`));
        if (rc6 !== undefined) {
          const now = Date.now();
          const busy = busyFromRc6(this.rc6.get(card), rc6, now);
          this.rc6.set(card, { rc6Ms: rc6, t: now });
          load = busy === undefined ? unavailable('Measuring') : ok(busy, 'hardware');
        } else load = unavailable('Intel driver does not expose a busy counter here');
      }

      const vUsed = await readNum(`${dev}/mem_info_vram_used`);
      const vTotal = await readNum(`${dev}/mem_info_vram_total`);
      const fanRpm = hwDir ? await readNum(`${hwDir}/fan1_input`) : undefined;
      const pwm = hwDir ? await readNum(`${hwDir}/pwm1`) : undefined;
      const integrated = looksIntegrated(vendor, slot) ?? (vendor === 'amd' && vTotal !== undefined ? vTotal <= 2 * 2 ** 30 : undefined);
      const no = (why: string) => unavailable<number>(why);
      out.push({
        id: card,
        name,
        vendor,
        integrated,
        loadPct: load,
        tempC: temp !== undefined ? ok(temp, 'hardware') : no(integrated ? 'Integrated GPUs share the CPU sensor' : 'No temperature sensor'),
        hotspotC: hot !== undefined ? ok(hot, 'hardware') : no('No hotspot sensor'),
        vramUsedBytes: vUsed !== undefined ? ok(vUsed) : no(integrated ? 'Uses system memory' : 'Not reported'),
        vramTotalBytes: vTotal !== undefined ? ok(vTotal) : no(integrated ? 'Uses system memory' : 'Not reported'),
        powerW: power !== undefined ? ok(power, 'hardware') : no(hwDir && vendor === 'intel' ? 'Measuring' : 'Not reported'),
        powerLimitW: cap !== undefined ? ok(cap / 1e6) : no('Not reported'),
        clockMHz: clock !== undefined ? ok(clock, 'hardware') : no('Not reported'),
        fanPct: pwm !== undefined && fanRpm !== undefined ? ok((pwm / 255) * 100, 'hardware') : no(integrated ? 'No fan of its own' : 'See Fans & Cooling'),
        driver: ok(driver),
      });
    }
    return out;
  }

  private async userName(uid: number): Promise<string> {
    if (!this.users.size) {
      for (const line of ((await readText('/etc/passwd')) ?? '').split('\n')) {
        const p = line.split(':');
        if (p.length > 2) this.users.set(Number(p[2]), p[0]);
      }
    }
    return this.users.get(uid) ?? String(uid);
  }

  /** Owner and program path of a process never change; keyed by pid + start time so reused pids are not confused. */
  private procStatic = new Map<string, { uid: number; path?: string }>();

  async processes(opts: ProcessOptions = {}): Promise<ProcessInfo[]> {
    const now = Date.now();
    const ncpu = os.cpus().length;
    const myUid = process.getuid?.() ?? -1;
    const pids = (await listDir('/proc')).filter((d) => /^\d+$/.test(d)).map(Number);
    const seen = new Set<number>();
    const list = await Promise.all(
      pids.map(async (pid): Promise<ProcessInfo | undefined> => {
        const stat = await readText(`/proc/${pid}/stat`);
        if (!stat) return undefined;
        const close = stat.lastIndexOf(')');
        const name = stat.slice(stat.indexOf('(') + 1, close);
        const f = stat.slice(close + 2).split(' ');
        const ppid = Number(f[1]);
        const ticks = Number(f[11]) + Number(f[12]);
        const threads = Number(f[17]);
        const rssPages = Number(f[21]);
        const nice = Number(f[16]);
        const prev = this.procPrev.get(pid);
        seen.add(pid);
        // Two reads close together would give a noisy figure: keep the last one until 0.5 s has passed.
        let cpuPct: number;
        if (prev && now - prev.t < 500) cpuPct = prev.pct;
        else {
          cpuPct = prev ? ((ticks - prev.ticks) / CLK_TCK / ((now - prev.t) / 1000) / ncpu) * 100 : 0;
          this.procPrev.set(pid, { ticks, t: now, pct: cpuPct });
        }
        const key = `${pid}:${f[19]}`;
        let st = this.procStatic.get(key);
        if (!st) {
          const status = (await readText(`/proc/${pid}/status`)) ?? '';
          let path: string | undefined;
          try {
            path = await fs.readlink(`/proc/${pid}/exe`);
          } catch {
            /* other users' processes */
          }
          st = { uid: Number(status.match(/^Uid:\s+(\d+)/m)?.[1] ?? -1), path };
          this.procStatic.set(key, st);
        }
        const { uid, path } = st;
        const io = opts.detail ? await readText(`/proc/${pid}/io`) : undefined;
        let disk: Reading<number> = opts.detail ? unavailable('Needs permission for this process') : unavailable('Shown on the Processes screen');
        if (io) {
          const rb = Number(io.match(/^read_bytes: (\d+)/m)?.[1] ?? 0);
          const wb = Number(io.match(/^write_bytes: (\d+)/m)?.[1] ?? 0);
          const rate = this.rates.rate(`io:${pid}`, rb + wb, now);
          disk = rate === undefined ? unavailable('Measuring') : ok(rate);
        }
        return {
          pid,
          ppid,
          name,
          path,
          user: await this.userName(uid),
          cpuPct: Math.max(0, cpuPct),
          memBytes: rssPages * PAGE,
          threads: ok(threads),
          handles: unsupported('Linux has no handle count'),
          diskBytesPerSec: disk,
          netBytesPerSec: unsupported('Per-process network needs eBPF tools'),
          gpuPct: unsupported('Per-process GPU not exposed'),
          priority: ok(nice < 0 ? 'High' : nice > 0 ? 'Low' : 'Normal'),
          protected: myUid !== 0 && uid !== myUid,
        };
      }),
    );
    for (const pid of this.procPrev.keys()) if (!seen.has(pid)) this.procPrev.delete(pid);
    for (const k of this.procStatic.keys()) if (!seen.has(Number(k.split(':')[0]))) this.procStatic.delete(k);
    return list.filter((p): p is ProcessInfo => !!p);
  }

  async disks(): Promise<DiskInfo[]> {
    const stats = (await readText('/proc/diskstats')) ?? '';
    const devStats = new Map<string, { r: number; w: number; ms: number }>();
    for (const line of stats.split('\n')) {
      const f = line.trim().split(/\s+/);
      if (f.length < 14) continue;
      devStats.set(f[2], { r: Number(f[5]) * 512, w: Number(f[9]) * 512, ms: Number(f[12]) });
    }
    const mounts = ((await readText('/proc/mounts')) ?? '')
      .split('\n')
      .map((l) => l.split(' '))
      .filter((f) => f[0]?.startsWith('/dev/') && !/squashfs|loop/.test(f[0] + f[2]));
    const temps = await this.temperatures();
    const out: DiskInfo[] = [];
    const seenDev = new Set<string>();
    // Throughput belongs to the physical drive (deviceId), and totals count it once per drive. Partition
    // counters would make each volume report only its own share, so use the whole drive's counters,
    // and read them once per drive: a second read in the same pass would see no time pass.
    const devRates = new Map<string, { rr?: number; wr?: number; busy?: number }>();
    for (const [dev, mount, fsType] of mounts) {
      const part = dev.replace('/dev/', '').replace(/^mapper\//, '');
      if (seenDev.has(part)) continue;
      seenDev.add(part);
      const parent = (await exists(`/sys/block/${part}`)) ? part : part.replace(/p?\d+$/, '');
      const statKey = devStats.has(parent) ? parent : part;
      const s = devStats.get(statKey);
      let r = devRates.get(statKey);
      if (!r) {
        const now = Date.now();
        r = s ? { rr: this.rates.rate(`dr:${statKey}`, s.r, now), wr: this.rates.rate(`dw:${statKey}`, s.w, now), busy: this.rates.rate(`dms:${statKey}`, s.ms, now) } : {};
        devRates.set(statKey, r);
      }
      const { rr, wr, busy } = r;
      let total: number | undefined;
      let free: number | undefined;
      try {
        const st = statfsSync(mount);
        total = st.blocks * st.bsize;
        free = st.bavail * st.bsize;
      } catch {
        /* not readable */
      }
      const rotational = await readNum(`/sys/block/${parent}/queue/rotational`);
      const removable = await readNum(`/sys/block/${parent}/removable`);
      const kind: DiskKind = parent.startsWith('nvme') ? 'nvme' : removable ? 'usb' : rotational === 1 ? 'hdd' : rotational === 0 ? 'ssd' : 'other';
      const model = (await readText(`/sys/block/${parent}/device/model`)) ?? undefined;
      const t = temps.find((x) => x.group === 'storage' && x.id.includes(parent.replace(/n\d+$/, '')));
      const measuring = unavailable<number>('Measuring');
      const sm = elevatedData()?.disks?.find((x) => x.dev === parent);
      out.push({
        id: part,
        deviceId: parent,
        name: model ? `${model.trim()} (${part})` : part,
        mount,
        fs: fsType,
        model: model ? ok(model.trim()) : unavailable('Model not reported'),
        kind: ok(kind),
        totalBytes: total !== undefined ? ok(total) : unavailable('Cannot read this mount'),
        freeBytes: free !== undefined ? ok(free) : unavailable('Cannot read this mount'),
        readBytesPerSec: s ? (rr === undefined ? measuring : ok(rr)) : unavailable('No I/O counters'),
        writeBytesPerSec: s ? (wr === undefined ? measuring : ok(wr)) : unavailable('No I/O counters'),
        activePct: busy === undefined ? measuring : ok(clamp(busy / 10, 0, 100)),
        tempC: t ? t.tempC : sm?.tempC !== undefined ? ok(sm.tempC, 'admin') : unsupported('No drive temperature sensor'),
        health: sm?.healthy !== undefined ? ok(sm.healthy ? 'good' : 'bad', 'admin') : unavailable(`Drive health needs smartctl with root — ${ADMIN_HINT}`),
        wearPct: sm?.wearPct !== undefined ? ok(sm.wearPct, 'admin') : unavailable(`Wear level needs smartctl with root — ${ADMIN_HINT}`),
      });
    }
    return out;
  }

  async network(): Promise<NetAdapter[]> {
    const dev = (await readText('/proc/net/dev')) ?? '';
    const ifaces = os.networkInterfaces();
    const out: NetAdapter[] = [];
    for (const line of dev.split('\n').slice(2)) {
      const [nameRaw, rest] = line.split(':');
      if (!rest) continue;
      const name = nameRaw.trim();
      const f = rest.trim().split(/\s+/).map(Number);
      const base = `/sys/class/net/${name}`;
      const kind: NetAdapter['kind'] =
        name === 'lo' ? 'loopback'
          : (await exists(`${base}/wireless`)) ? 'wifi'
          : name.startsWith('bnep') || name.startsWith('bt') ? 'bluetooth'
          : !(await exists(`${base}/device`)) ? 'virtual'
          : 'ethernet';
      const now = Date.now();
      const rx = this.rates.rate(`rx:${name}`, f[0], now);
      const tx = this.rates.rate(`tx:${name}`, f[8], now);
      const speed = await readNum(`${base}/speed`);
      const state = await readText(`${base}/operstate`);
      const addrs = ifaces[name] ?? [];
      out.push({
        id: name,
        name,
        kind,
        up: state === 'up' || (state === 'unknown' && kind === 'loopback'),
        speedMbps: speed && speed > 0 ? ok(speed) : unavailable('Link speed not reported'),
        ipv4: addrs.filter((a) => a.family === 'IPv4').map((a) => a.address),
        ipv6: addrs.filter((a) => a.family === 'IPv6').map((a) => a.address),
        mac: addrs[0]?.mac ?? (await readText(`${base}/address`)),
        rxBytesPerSec: rx === undefined ? unavailable('Measuring') : ok(rx),
        txBytesPerSec: tx === undefined ? unavailable('Measuring') : ok(tx),
        rxTotalBytes: ok(f[0]),
        txTotalBytes: ok(f[8]),
        errors: ok(f[2] + f[10]),
      });
    }
    return out;
  }

  async power(): Promise<PowerInfo> {
    const supplies = await listDir('/sys/class/power_supply');
    let onAc: Reading<boolean> = unsupported('No AC adapter reported (desktop?)');
    let battery: PowerInfo['battery'] = unsupported('No battery present');
    let systemDrawW: Reading<number> = unsupported('No battery — whole-system draw is only measured on battery');
    for (const s of supplies) {
      const base = `/sys/class/power_supply/${s}`;
      const type = await readText(`${base}/type`);
      if (type === 'Mains') onAc = ok((await readNum(`${base}/online`)) === 1, 'hardware');
      if (type === 'Battery' && (await readNum(`${base}/present`)) !== 0) {
        const percent = (await readNum(`${base}/capacity`)) ?? 0;
        // While discharging the battery powers everything: power_now (µW), or voltage × current.
        if ((await readText(`${base}/status`)) === 'Discharging') {
          const pNow = await readNum(`${base}/power_now`);
          const vNow = await readNum(`${base}/voltage_now`);
          const iNow = await readNum(`${base}/current_now`);
          const w = pNow ? pNow / 1e6 : vNow && iNow ? (vNow / 1e6) * (Math.abs(iNow) / 1e6) : undefined;
          systemDrawW = w ? ok(w, 'hardware') : unavailable('Battery does not report its discharge rate');
        } else systemDrawW = unavailable('Measured while running on battery');
        const status = await readText(`${base}/status`);
        const full = (await readNum(`${base}/energy_full`)) ?? (await readNum(`${base}/charge_full`));
        const design = (await readNum(`${base}/energy_full_design`)) ?? (await readNum(`${base}/charge_full_design`));
        const cycles = await readNum(`${base}/cycle_count`);
        battery = ok(
          {
            percent,
            charging: status === 'Charging',
            healthPct: full && design ? (full / design) * 100 : undefined,
            cycles: cycles || undefined,
            fullWh: full ? full / 1e6 : undefined,
            designWh: design ? design / 1e6 : undefined,
          },
          'hardware',
        );
      }
    }
    const profile = (await readText('/sys/firmware/acpi/platform_profile')) ?? (await run('powerprofilesctl', ['get'], 1500).then((s) => s.trim()).catch(() => undefined));
    const cpu = await this.cpu();
    const gpus = await this.gpus();
    const gpuW = gpus.find((g) => g.powerW.state === 'ok')?.powerW ?? unavailable('GPU power not reported');
    const parts = [cpu.packagePowerW, gpuW].filter((r) => r.state === 'ok') as { value: number }[];
    return {
      onAc,
      battery,
      plan: profile ? ok(profile) : unsupported('No power profile service'),
      cpuPowerW: cpu.packagePowerW,
      gpuPowerW: gpuW,
      measuredTotalW: parts.length ? ok(parts.reduce((a, p) => a + p.value, 0)) : unavailable('No part reports its power'),
      systemDrawW,
    };
  }

  async temperatures(): Promise<TempSensor[]> {
    const out: TempSensor[] = [];
    for (const chip of await hwmonChips()) {
      const files = await listDir(chip.dir);
      for (const f of files.filter((x) => /^temp\d+_input$/.test(x))) {
        const n = f.match(/\d+/)![0];
        const raw = await readNum(`${chip.dir}/${f}`);
        const label = (await readText(`${chip.dir}/temp${n}_label`)) ?? `${chip.name} ${n}`;
        const crit = await readNum(`${chip.dir}/temp${n}_crit`);
        const max = await readNum(`${chip.dir}/temp${n}_max`);
        out.push({
          id: `${chip.name}:${n}:${chip.dir.split('/').pop()}`,
          label,
          group: tempGroup(chip.name, label),
          tempC: raw === undefined ? unavailable('Sensor did not answer') : ok(raw / 1000, 'hardware'),
          limitC: max ? max / 1000 : undefined,
          criticalC: crit ? crit / 1000 : undefined,
        });
      }
    }
    return out;
  }

  async fans(): Promise<FanSensor[]> {
    const out: FanSensor[] = [];
    for (const chip of await hwmonChips()) {
      const files = await listDir(chip.dir);
      for (const f of files.filter((x) => /^fan\d+_input$/.test(x))) {
        const n = f.match(/\d+/)![0];
        const rpm = await readNum(`${chip.dir}/${f}`);
        const pwm = await readNum(`${chip.dir}/pwm${n}`);
        const label = (await readText(`${chip.dir}/fan${n}_label`)) ?? `Fan ${n}`;
        out.push({
          id: `${chip.dir.split('/').pop()}:${n}`,
          label,
          type: fanType(label),
          controller: chip.name,
          header: `fan${n}`,
          // 0 here is a real reading: the fan reports it is stopped.
          rpm: rpm === undefined ? unavailable('Header did not answer') : ok(rpm, 'hardware'),
          dutyPct: pwm === undefined ? unavailable('Duty not readable') : ok((pwm / 255) * 100, 'hardware'),
          minRpm: await readNum(`${chip.dir}/fan${n}_min`),
          maxRpm: await readNum(`${chip.dir}/fan${n}_max`),
          connected: rpm === undefined ? unavailable('Unknown') : ok(true),
        });
      }
    }
    return out;
  }

  async fanControl(): Promise<FanControlCapability> {
    const writableFans: string[] = [];
    for (const chip of await hwmonChips()) {
      for (const f of (await listDir(chip.dir)).filter((x) => /^pwm\d+$/.test(x))) {
        const n = f.slice(3);
        if ((await writable(`${chip.dir}/${f}`)) && (await writable(`${chip.dir}/pwm${n}_enable`))) {
          writableFans.push(`${chip.dir.split('/').pop()}:${n}`);
        }
      }
    }
    return {
      available: writableFans.length > 0,
      interface: 'Linux hwmon PWM',
      reason: writableFans.length
        ? undefined
        : 'No writable PWM header. Fan control needs root (or a udev rule) and a board driver such as nct6775 or it87.',
      writableFans,
      minDutyPct: 30,
      failsafeC: 90,
    };
  }

  private pwmPaths(fanId: string) {
    const [hw, n] = fanId.split(':');
    return { pwm: `${HWMON}/${hw}/pwm${n}`, enable: `${HWMON}/${hw}/pwm${n}_enable` };
  }

  async setFanDuty(fanId: string, dutyPct: number): Promise<void> {
    const cap = await this.fanControl();
    if (!cap.writableFans.includes(fanId)) throw new Error('This fan is not writable');
    const safe = clamp(dutyPct, cap.minDutyPct, 100); // never below the firmware minimum
    const p = this.pwmPaths(fanId);
    if (!this.savedPwmEnable.has(fanId)) this.savedPwmEnable.set(fanId, (await readText(p.enable)) ?? '2');
    await fs.writeFile(p.enable, '1');
    await fs.writeFile(p.pwm, String(Math.round((safe / 100) * 255)));
  }

  async restoreFanAuto(fanId: string): Promise<void> {
    const p = this.pwmPaths(fanId);
    await fs.writeFile(p.enable, this.savedPwmEnable.get(fanId) ?? '2');
    this.savedPwmEnable.delete(fanId);
  }

  async hardware(): Promise<HardwareSection[]> {
    const dmi = async (k: string) => (await readText(`/sys/class/dmi/id/${k}`)) ?? '—';
    const cpu = await this.cpu();
    const mem = await this.memory();
    const gpus = await this.gpus();
    const disks = await this.disks();
    const nets = (await this.network()).filter((n) => n.kind !== 'loopback');
    const osi = await this.osInfo();
    return [
      { category: 'Processor', items: [{ name: cpu.model, fields: { 'Logical cores': String(cpu.logicalCores), 'Physical cores': cpu.physicalCores.state === 'ok' ? String(cpu.physicalCores.value) : '—' } }] },
      { category: 'Motherboard', items: [{ name: `${await dmi('board_vendor')} ${await dmi('board_name')}`, fields: { Product: await dmi('product_name'), Vendor: await dmi('sys_vendor') } }] },
      { category: 'BIOS / UEFI', items: [{ name: await dmi('bios_vendor'), fields: { Version: await dmi('bios_version'), Date: await dmi('bios_date') } }] },
      { category: 'Memory', items: [{ name: 'System memory', fields: { Total: `${(mem.totalBytes / 2 ** 30).toFixed(1)} GB`, Modules: 'Needs root (dmidecode)' } }] },
      { category: 'Graphics', items: gpus.map((g) => ({ name: g.name, fields: { Vendor: g.vendor, Driver: g.driver.state === 'ok' ? g.driver.value : '—' } })) },
      { category: 'Storage', items: disks.map((d) => ({ name: d.name, fields: { Mount: d.mount, 'File system': d.fs ?? '—', Type: d.kind.state === 'ok' ? d.kind.value : '—' } })) },
      { category: 'Network', items: nets.map((n) => ({ name: n.name, fields: { Type: n.kind, MAC: n.mac ?? '—' } })) },
      { category: 'Operating system', items: [{ name: osi.release, fields: { Kernel: os.release(), Arch: osi.arch, Host: osi.hostname } }] },
    ];
  }
}
