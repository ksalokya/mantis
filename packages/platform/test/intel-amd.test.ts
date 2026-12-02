/**
 * Intel and AMD parsing, tested with sample output shaped like what each OS prints on real hardware.
 * Run: pnpm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coreGroups, logicalCpusForCoreId, parseCpuList } from '../src/parse/cpu-topology';
import { busyFromRc6, looksIntegrated, parseDpmActive, parseIoregAccelerators, parseLspciName } from '../src/parse/gpu';
import { ccdTemps, lhmGpus, logicalLayout, perCore, type LhmSensor } from '../src/parse/lhm';
import { integratedByName, loadByAdapter, matchAdapters, memoryByAdapter } from '../src/parse/win-gpu-counters';
import { cpuVendor } from '../src/base';

test('cpu vendor from the model name', () => {
  assert.equal(cpuVendor('AMD Ryzen 9 7950X 16-Core Processor'), 'amd');
  assert.equal(cpuVendor('13th Gen Intel(R) Core(TM) i9-13900K'), 'intel');
  assert.equal(cpuVendor('AMD EPYC 9V74 80-Core Processor'), 'amd');
  assert.equal(cpuVendor('Apple M3 Pro'), 'apple');
});

test('Linux cpulist parsing', () => {
  assert.deepEqual(parseCpuList('0-3,8,10-11'), [0, 1, 2, 3, 8, 10, 11]);
  assert.deepEqual(parseCpuList(''), []);
});

test('AMD Ryzen 9 7950X on Linux: two CCDs from shared L3 lists', () => {
  // 16 cores / 32 threads; Linux numbers SMT siblings 16-31.
  const l3 = Array.from({ length: 32 }, (_, cpu) => ((cpu % 16) < 8 ? '0-7,16-23' : '8-15,24-31'));
  const g = coreGroups({ vendor: 'amd', logicalCpus: 32, l3SharedLists: l3 })!;
  assert.equal(g.length, 2);
  assert.equal(g[0].kind, 'ccd');
  assert.deepEqual(g[0].cpus, [0, 1, 2, 3, 4, 5, 6, 7, 16, 17, 18, 19, 20, 21, 22, 23]);
  assert.match(g[1].label, /^CCD 1/);
});

test('Intel Core i9-12900K on Linux: performance and efficiency cores', () => {
  const g = coreGroups({ vendor: 'intel', logicalCpus: 24, hybrid: { performance: parseCpuList('0-15'), efficiency: parseCpuList('16-23') } })!;
  assert.deepEqual(g.map((x) => x.kind), ['performance', 'efficiency']);
  assert.equal(g[0].cpus.length, 16);
  assert.equal(g[1].cpus.length, 8);
});

test('single L3 cache (most Intel chips, small Ryzen) gives no groups', () => {
  assert.equal(coreGroups({ vendor: 'intel', logicalCpus: 8, l3SharedLists: Array(8).fill('0-7') }), undefined);
});

test('Intel coretemp "Core N" maps to both Hyper-Threading siblings', () => {
  // i7 with 4 cores / 8 threads: core ids 0,1,2,3,0,1,2,3
  const coreIds = [0, 1, 2, 3, 0, 1, 2, 3];
  assert.deepEqual(logicalCpusForCoreId(coreIds, 2), [2, 6]);
  // Intel hybrid core ids are not consecutive (e.g. 0,4,8 …)
  assert.deepEqual(logicalCpusForCoreId([0, 0, 4, 4, 8, 8], 4), [2, 3]);
});

test('AMD GPU clock from pp_dpm_sclk', () => {
  assert.equal(parseDpmActive('0: 500Mhz\n1: 1100Mhz\n2: 2482Mhz *\n'), 2482);
  assert.equal(parseDpmActive('0: 500Mhz\n1: 2482Mhz\n'), undefined);
});

test('GPU names from lspci', () => {
  assert.equal(parseLspciName('03:00.0 "VGA compatible controller" "Advanced Micro Devices, Inc. [AMD/ATI]" "Navi 31 [Radeon RX 7900 XT/7900 XTX/7900M]" -rc8 "Sapphire Technology Limited" "Device 471e"'), 'AMD Radeon RX 7900 XT/7900 XTX/7900M');
  assert.equal(parseLspciName('00:02.0 "VGA compatible controller" "Intel Corporation" "Alder Lake-S GT1 [UHD Graphics 770]" -r0c "ASUSTeK Computer Inc." "Device 8882"'), 'Intel UHD Graphics 770');
  assert.equal(parseLspciName('03:00.0 "VGA compatible controller" "Intel Corporation" "DG2 [Arc A770]" -r08 "Intel Corporation" "Device 1020"'), 'Intel Arc A770');
});

test('Intel iGPU on PCI bus 00, Arc card behind a bridge', () => {
  assert.equal(looksIntegrated('intel', '0000:00:02.0'), true);
  assert.equal(looksIntegrated('intel', '0000:03:00.0'), false);
});

test('Intel GPU busy % from the RC6 sleep counter', () => {
  assert.equal(busyFromRc6(undefined, 100, 1000), undefined);
  // slept 250 ms of 1000 ms → 75% busy
  assert.equal(busyFromRc6({ rc6Ms: 1000, t: 0 }, 1250, 1000), 75);
});

test('Intel Mac with Intel + AMD graphics: one load per accelerator', () => {
  const ioreg = `+-o IntelAccelerator  <class IntelAccelerator, id 0x1000006d1, registered, matched, active, busy 0 (1 ms), retain 52>
    {
      "PerformanceStatistics" = {"Device Utilization %"=12,"In use system memory"=268435456}
    }

+-o AMDRadeonX6000_AMDNavi14GraphicsAccelerator  <class AMDRadeonX6000_AMDNavi14GraphicsAccelerator, id 0x100000737, registered>
    {
      "PerformanceStatistics" = {"Device Utilization %"=44,"vramUsedBytes"=1073741824}
    }
`;
  const a = parseIoregAccelerators(ioreg);
  assert.deepEqual(a.map((x) => [x.vendor, x.utilizationPct]), [['intel', 12], ['amd', 44]]);
  assert.equal(a[1].inUseBytes, 1073741824);
});

const s = (Identifier: string, Name: string, SensorType: string, Value: number): LhmSensor => ({ Identifier, Name, SensorType, Value, Parent: Identifier.split('/').slice(0, 3).join('/') });

test('Windows + LibreHardwareMonitor: AMD Ryzen CCD temperatures and per-core clocks', () => {
  const sensors = [
    s('/amdcpu/0/temperature/2', 'Core (Tctl/Tdie)', 'Temperature', 71.5),
    s('/amdcpu/0/temperature/4', 'CCD2 (Tdie)', 'Temperature', 66),
    s('/amdcpu/0/temperature/3', 'CCD1 (Tdie)', 'Temperature', 70),
    s('/amdcpu/0/clock/1', 'Core #1', 'Clock', 5450),
    s('/amdcpu/0/clock/2', 'Core #2', 'Clock', 5300),
  ];
  assert.deepEqual(ccdTemps(sensors, '/amdcpu/0'), [70, 66]);
  assert.deepEqual([...perCore(sensors, '/amdcpu/0', 'Clock').p.entries()], [[0, 5450], [1, 5300]]);
});

test('Windows + LibreHardwareMonitor: Intel hybrid P-core / E-core layout', () => {
  const sensors = [
    s('/intelcpu/0/temperature/0', 'P-Core #1', 'Temperature', 80),
    s('/intelcpu/0/temperature/1', 'P-Core #2', 'Temperature', 78),
    s('/intelcpu/0/temperature/2', 'E-Core #1', 'Temperature', 65),
  ];
  const t = perCore(sensors, '/intelcpu/0', 'Temperature');
  assert.equal(t.p.size, 2);
  assert.equal(t.e.get(0), 65);
  // i9-13900K: 8 P-cores (2 threads) + 16 E-cores = 32 logical CPUs
  const l = logicalLayout(8, 16, 32)!;
  assert.deepEqual(l.p[0], [0, 1]);
  assert.deepEqual(l.e[0], [16]);
  assert.equal(logicalLayout(8, 16, 30), undefined); // counts don't add up → no guessing
});

test('Windows + LibreHardwareMonitor: AMD and Intel GPUs', () => {
  const sensors = [
    s('/gpu-amd/0/load/0', 'GPU Core', 'Load', 88),
    s('/gpu-amd/0/temperature/0', 'GPU Core', 'Temperature', 64),
    s('/gpu-amd/0/temperature/1', 'GPU Hot Spot', 'Temperature', 81),
    s('/gpu-amd/0/clock/0', 'GPU Core', 'Clock', 2520),
    s('/gpu-amd/0/power/0', 'GPU Package', 'Power', 290),
    s('/gpu-amd/0/smalldata/0', 'GPU Memory Used', 'SmallData', 12288),
    s('/gpu-intel-integrated/0/load/0', 'D3D 3D', 'Load', 5),
  ];
  const g = lhmGpus(sensors, [{ Identifier: '/gpu-amd/0', Name: 'AMD Radeon RX 7900 XTX' }, { Identifier: '/gpu-intel-integrated/0', Name: 'Intel(R) UHD Graphics 770' }]);
  const amd = g.find((x) => x.vendor === 'amd')!;
  assert.equal(amd.name, 'AMD Radeon RX 7900 XTX');
  assert.equal(amd.hotspotC, 81);
  assert.equal(amd.memUsedBytes, 12288 * 1024 * 1024);
  assert.equal(amd.integrated, false);
  const intel = g.find((x) => x.vendor === 'intel')!;
  assert.equal(intel.integrated, true);
  assert.equal(intel.loadPct, 5);
});

test('Windows GPU counters: per-adapter load and memory, matched only when certain', () => {
  const engines = [
    { Name: 'pid_1234_luid_0x00000000_0x0000C4F2_phys_0_eng_0_engtype_3D', UtilizationPercentage: 60 },
    { Name: 'pid_99_luid_0x00000000_0x0000C4F2_phys_0_eng_0_engtype_3D', UtilizationPercentage: 30 },
    { Name: 'pid_5_luid_0x00000000_0x0000A001_phys_0_eng_0_engtype_3D', UtilizationPercentage: 4 },
    { Name: 'pid_5_luid_0x00000000_0x0000A001_phys_0_eng_1_engtype_VideoDecode', UtilizationPercentage: 50 },
  ];
  const mem = [
    { Name: 'luid_0x00000000_0x0000C4F2_phys_0', DedicatedUsage: 8e9, SharedUsage: 1e8 },
    { Name: 'luid_0x00000000_0x0000A001_phys_0', DedicatedUsage: 1e8, SharedUsage: 9e8 },
  ];
  const load = loadByAdapter(engines);
  assert.equal(load.get('0x00000000_0x0000c4f2'), 90);
  assert.equal(load.get('0x00000000_0x0000a001'), 4); // video decode is not 3D load
  const m = memoryByAdapter(mem);
  const match = matchAdapters([{ id: 'igpu', integrated: true }, { id: 'dgpu', integrated: false }], m, load);
  assert.equal(match.get('dgpu'), '0x00000000_0x0000c4f2');
  assert.equal(match.get('igpu'), '0x00000000_0x0000a001');
  // Two adapters of unknown type → no match rather than a guess
  const unsure = matchAdapters([{ id: 'a' }, { id: 'b' }], m, load);
  assert.equal(unsure.get('a'), undefined);
});

test('integrated vs separate graphics from the Windows adapter name', () => {
  assert.equal(integratedByName('Intel(R) UHD Graphics 770'), true);
  assert.equal(integratedByName('Intel(R) Arc(TM) A770 Graphics'), false);
  assert.equal(integratedByName('Intel(R) Arc(TM) B580 Graphics'), false);
  assert.equal(integratedByName('AMD Radeon(TM) Graphics'), true);
  assert.equal(integratedByName('AMD Radeon RX 7800 XT'), false);
});
