/**
 * Regression tests for the macOS bugs found in the running app (Storage, Network, CPU clock,
 * Hardware labels), using output shaped like the real Mac's.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ok, diskTotals, type DiskInfo } from '@mantis/core';
import { cleanIfName, formatMacCores, formatMetal, parseApfsContainers, parseIoregBlockStats, parseIostatMb, wholeDisk } from '../src/parse/darwin';
import { parseNetstatDefaults, parseProcRoutes, pickRouter } from '../src/parse/routes';
import { liveClocks } from '../src/parse/win-cpu';

const DISKUTIL_APFS = `APFS Containers (2 found)
|
+-- Container disk3 966C2F29-0000-0000-0000-000000000000
|   ====================================================
|   APFS Container Reference:     disk3
|   Size (Capacity Ceiling):      494384795648 B (494.4 GB)
|   Capacity In Use By Volumes:   422000000000 B (422.0 GB)
|   |
|   +-< Physical Store disk0s2 9A1B2C3D-0000-0000-0000-000000000000
|   |   -----------------------------------------------------------
|   |   APFS Physical Store Disk:   disk0s2
|   |   Size:                       494384795648 B (494.4 GB)
|   |
|   +-> Volume disk3s1 11111111-0000-0000-0000-000000000000
|   |   APFS Volume Disk (Role):   disk3s1 (System)
|
+-- Container disk1 77777777-0000-0000-0000-000000000000
    APFS Container Reference:     disk1
    +-< Physical Store disk0s1 88888888-0000-0000-0000-000000000000
        APFS Physical Store Disk:   disk0s1
`;

test('APFS volumes map to their physical disk (Storage "—" bug)', () => {
  const m = parseApfsContainers(DISKUTIL_APFS);
  assert.equal(m.get('disk3'), 'disk0');
  assert.equal(m.get('disk1'), 'disk0');
  assert.equal(wholeDisk('/dev/disk3s1s1'), 'disk3');
  assert.equal(wholeDisk('/dev/disk3s5'), 'disk3');
});

test('IOKit block-storage statistics give read and write per physical disk', () => {
  const ioreg = `+-o IOBlockStorageDriver  <class IOBlockStorageDriver, id 0x100000412, registered, matched, active, busy 0 (0 ms), retain 7>
  | {
  |   "Statistics" = {"Operations (Write)"=4821,"Latency Time (Write)"=0,"Bytes (Read)"=98765432100,"Errors (Write)"=0,"Total Time (Read)"=1,"Operations (Read)"=999,"Bytes (Write)"=12345678900}
  | }
  | +-o APPLE SSD AP0512Q Media  <class IOMedia, id 0x100000413, registered, matched, active, busy 0 (0 ms), retain 12>
  |     {
  |       "BSD Name" = "disk0"
  |       "Whole" = Yes
  |     }
+-o IOBlockStorageDriver  <class IOBlockStorageDriver, id 0x100000999>
  | {
  |   "Statistics" = {"Bytes (Read)"=5,"Bytes (Write)"=6}
  | }
  | +-o Media  <class IOMedia>
  |     {
  |       "BSD Name" = "disk4"
  |     }
`;
  const s = parseIoregBlockStats(ioreg);
  assert.deepEqual(s.get('disk0'), { read: 98765432100, write: 12345678900 });
  assert.deepEqual(s.get('disk4'), { read: 5, write: 6 });
});

test('iostat reports only the physical disk', () => {
  const io = `              disk0               disk4
    KB/t  xfrs   MB     KB/t  xfrs   MB
   26.31 3542077 91012.48   64.00   12  0.75
`;
  const m = parseIostatMb(io);
  assert.equal(m.get('disk0'), 91012.48);
  assert.equal(m.get('disk3'), undefined); // the APFS synthesized disk never appears here
});

const vol = (id: string, spaceId: string, deviceId: string, total: number, free: number, r: number): DiskInfo => ({
  id, spaceId, deviceId, name: id, mount: id, model: ok('x'), kind: ok('ssd'), totalBytes: ok(total), freeBytes: ok(free),
  readBytesPerSec: ok(r), writeBytesPerSec: ok(r / 2), activePct: ok(0), tempC: ok(0), health: ok('good'), wearPct: ok(0),
});

test('three APFS volumes in one container count once (Storage 1.3 TB bug)', () => {
  const GB = 1e9;
  const t = diskTotals([
    vol('/', 'disk3', 'disk0', 494 * GB, 72 * GB, 100),
    vol('/System/Volumes/Data', 'disk3', 'disk0', 494 * GB, 72 * GB, 100),
    vol('/nix', 'disk3', 'disk0', 494 * GB, 72 * GB, 100),
  ]);
  assert.equal(t.totalBytes, 494 * GB);
  assert.equal(t.freeBytes, 72 * GB);
  assert.equal(t.readBps, 100);
  assert.equal(t.devices, 1);
});

test('separate partitions on Linux/Windows still add up', () => {
  const t = diskTotals([vol('sda1', 'sda1', 'sda', 100, 10, 5), vol('sda2', 'sda2', 'sda', 200, 20, 5), vol('nvme0n1p1', 'nvme0n1p1', 'nvme0n1', 300, 30, 7)]);
  assert.equal(t.totalBytes, 600);
  assert.equal(t.readBps, 12); // sda counted once
});

test('VPN default route is skipped; the Wi-Fi router is pinged (Network 100% loss bug)', () => {
  const netstat = `Routing tables

Internet:
Destination        Gateway            Flags               Netif Expire
default            10.7.0.139         UGScg               utun4
default            10.169.0.1         UGScIg                en0
10.7.0.139         10.7.0.139         UH                  utun4
127                127.0.0.1          UCS                   lo0
`;
  const r = pickRouter(parseNetstatDefaults(netstat))!;
  assert.equal(r.gateway, '10.169.0.1');
  assert.equal(r.iface, 'en0');
  assert.equal(r.vpn, 'utun4');
});

test('Linux: physical default route preferred over a WireGuard / tun route', () => {
  const proc = `Iface	Destination	Gateway 	Flags	RefCnt	Use	Metric	Mask		MTU	Window	IRTT
wg0	00000000	0100070A	0003	0	0	50	00000000	0	0	0
wlp2s0	00000000	0100A80A	0003	0	0	600	00000000	0	0	0
`;
  const r = pickRouter(parseProcRoutes(proc))!;
  assert.equal(r.iface, 'wlp2s0');
  assert.equal(r.gateway, '10.168.0.1');
});

test('only a VPN route → still use it rather than nothing', () => {
  assert.equal(pickRouter([{ gateway: '10.7.0.1', iface: 'utun4' }])?.iface, 'utun4');
});

test('readable macOS hardware labels', () => {
  assert.equal(formatMacCores('proc 10:8:2:0'), '10 (8 performance + 2 efficiency)');
  assert.equal(formatMacCores('proc 8:8:0:0'), '8');
  assert.equal(formatMetal('spdisplays_metal4'), 'Metal 4');
  assert.equal(formatMetal('spdisplays_mtlgpufamilymac2'), 'Metal (Mac family 2)');
  assert.equal(formatMetal(undefined), undefined);
});

test('netstat "down" marker removed from adapter names', () => {
  assert.equal(cleanIfName('gif0*'), 'gif0');
  assert.equal(cleanIfName('stf0*'), 'stf0');
  assert.equal(cleanIfName('en0'), 'en0');
});

test('Windows live clock from processor counters, not the fixed base clock', () => {
  const c = liveClocks([
    { Name: '_Total', ProcessorFrequency: 3000, PercentProcessorPerformance: 150 },
    { Name: '0,_Total', ProcessorFrequency: 3000, PercentProcessorPerformance: 150 },
    { Name: '0,1', ProcessorFrequency: 3000, PercentProcessorPerformance: 120 },
    { Name: '0,0', ProcessorFrequency: 3000, PercentProcessorPerformance: 170 },
  ]);
  assert.equal(c.total, 4500);
  assert.deepEqual(c.perCpu, [5100, 3600]);
});

test('volumes on one Mac drive: one drive card, named Macintosh HD (Storage + Overview naming bug)', async () => {
  const { groupDrives, byVolumeRank } = await import('@mantis/core');
  const GB = 1e9;
  const vols = [
    { ...vol('/nix', 'disk3', 'disk0', 494 * GB, 72 * GB, 50), name: 'nix' },
    { ...vol('/System/Volumes/Data', 'disk3', 'disk0', 494 * GB, 72 * GB, 50), name: 'Data' },
    { ...vol('/', 'disk3', 'disk0', 494 * GB, 72 * GB, 50), name: 'Macintosh HD' },
  ];
  const drives = groupDrives(vols);
  assert.equal(drives.length, 1);
  assert.equal(drives[0].primary.name, 'Macintosh HD');
  assert.equal(drives[0].volumes.length, 3);
  assert.equal(drives[0].totalBytes, 494 * GB);
  assert.equal(byVolumeRank(vols)[0].name, 'Macintosh HD');
  // Windows: C: names the drive, D: on another drive stays separate
  const win = groupDrives([vol('D:\\', 'D:', 'pd1', 1, 1, 1), vol('C:\\', 'C:', 'pd0', 1, 1, 1)]);
  assert.equal(win[0].primary.mount, 'C:\\');
});
