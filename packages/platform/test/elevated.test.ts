/** Parsers for the optional admin helper's commands. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlaySize } from '@mantis/core';
import { parseDmidecodeMemory, parsePowermetrics, parseReliability, parseSmartctl } from '../src/parse/elevated';

test('powermetrics on Apple silicon: power and cluster clocks', () => {
  const p = parsePowermetrics(`**** Processor usage ****

E-Cluster HW active frequency: 1020 MHz
E-Cluster HW active residency:  52.31%
P0-Cluster HW active frequency: 2340 MHz
P1-Cluster HW active frequency: 1800 MHz

CPU Power: 1234 mW
GPU Power: 56 mW
ANE Power: 0 mW
Combined Power (CPU + GPU + ANE): 1290 mW

**** GPU usage ****

GPU HW active frequency: 389 MHz
`);
  assert.equal(p.cpuPowerW, 1.234);
  assert.equal(p.gpuPowerW, 0.056);
  assert.equal(p.anePowerW, 0);
  assert.deepEqual(p.clusters.map((c) => c.name), ['E', 'P0', 'P1']);
  assert.equal(p.gpuMhz, 389);
});

test('powermetrics on Intel Macs: package power, clock, SMC temps and fans', () => {
  const p = parsePowermetrics(`CPU Average frequency as fraction of nominal: 75.33% (1732.65 Mhz)
Intel energy model derived package power (CPUs+GT+SA): 3.45W
**** SMC sensors ****
Fan: 1797.88 rpm
CPU die temperature: 51.38 C
GPU die temperature: 48.00 C
`);
  assert.equal(p.cpuPowerW, 3.45);
  assert.equal(p.clusters[0].mhz, 1732.65);
  assert.equal(p.cpuTempC, 51.38);
  assert.deepEqual(p.fans, [{ name: 'Fan 1', rpm: 1798 }]);
});

test('smartctl: NVMe wear and SATA life-left', () => {
  const nvme = parseSmartctl('nvme0n1', { model_name: 'Samsung SSD 980', smart_status: { passed: true }, temperature: { current: 41 }, power_on_time: { hours: 3120 }, nvme_smart_health_information_log: { percentage_used: 3 } })!;
  assert.deepEqual(nvme, { dev: 'nvme0n1', model: 'Samsung SSD 980', healthy: true, tempC: 41, powerOnHours: 3120, wearPct: 3 });
  const sata = parseSmartctl('sda', { smart_status: { passed: false }, ata_smart_attributes: { table: [{ id: 9, value: 99 }, { id: 231, value: 88 }] } })!;
  assert.equal(sata.healthy, false);
  assert.equal(sata.wearPct, 12);
  assert.equal(parseSmartctl('sdb', {}), undefined);
});

test('dmidecode: modules, empty slots skipped', () => {
  const m = parseDmidecodeMemory(`Handle 0x0040, DMI type 17, 92 bytes
Memory Device
	Size: 16 GB
	Locator: DIMM 0
	Bank Locator: P0 CHANNEL A
	Type: DDR5
	Speed: 4800 MT/s
	Manufacturer: Samsung
	Part Number: M425R2GA3BB0-CQKOD
	Configured Memory Speed: 4800 MT/s

Handle 0x0041, DMI type 17, 92 bytes
Memory Device
	Size: No Module Installed
	Locator: DIMM 1
`);
  assert.equal(m.length, 1);
  assert.deepEqual(m[0], { slot: 'DIMM 0 · P0 CHANNEL A', sizeBytes: 16 * 2 ** 30, type: 'DDR5', speedMTs: 4800, manufacturer: 'Samsung', partNumber: 'M425R2GA3BB0-CQKOD' });
});

test('Windows reliability counters: 0 °C means not reported', () => {
  const d = parseReliability({ dev: 0, model: 'NVMe Disk', health: 'Healthy', temp: 0, wear: 2, hours: 100 });
  assert.deepEqual(d, [{ dev: 'pd0', model: 'NVMe Disk', tempC: undefined, wearPct: 2, powerOnHours: 100, healthy: true }]);
});

test('overlay window size follows its widgets', () => {
  const w = (size: 's' | 'm' | 'l') => ({ id: size, kind: 'stat' as const, metric: 'cpu', size, accent: 'cyan' as const });
  assert.deepEqual(overlaySize({ widgets: [w('s'), w('m')], layout: 'row', scale: 1 }), { width: 112 + 8 + 196 + 16, height: 112 + 16 });
  assert.deepEqual(overlaySize({ widgets: [w('s'), w('s')], layout: 'column', scale: 1 }), { width: 128, height: 112 * 2 + 8 + 16 });
  assert.equal(overlaySize({ widgets: [w('s')], layout: 'row', scale: 1.5 }).width, 192);
});
