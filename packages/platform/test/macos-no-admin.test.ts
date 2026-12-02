/** macOS readings that need no admin rights, tested with output shaped like a real Mac's. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ioregSigned, isHiddenMacVolume, parseAirportRates, parseBatteryDraw, parseDiskutilInfo, parseIfconfigSpeed, parseMountFs, parseNettop, parseSpMemory, parseTopThreads,
} from '../src/parse/darwin';

test('battery draw: 10.72 V × −2.42 A ≈ 25.9 W while discharging', () => {
  // ioreg prints negative amperage as an unsigned 64-bit number
  const neg = (2n ** 64n - 2420n).toString();
  assert.equal(ioregSigned(neg), -2420);
  const d = parseBatteryDraw(`    "Voltage" = 10720\n    "Amperage" = ${neg}\n    "InstantAmperage" = ${neg}\n`)!;
  assert.equal(d.discharging, true);
  assert.ok(Math.abs(d.watts! - 25.94) < 0.01);
  // charging: no whole-system figure
  assert.equal(parseBatteryDraw(`"Voltage" = 12800\n"Amperage" = 1500\n`)!.watts, undefined);
});

test('diskutil info: SMART status, model, bus', () => {
  const info = `   Device Identifier:         disk0
   Device / Media Name:       APPLE SSD AP0512R
   Protocol:                  Apple Fabric
   SMART Status:              Verified
   Solid State:               Yes
`;
  const i = parseDiskutilInfo(info);
  assert.equal(i.smart, 'good');
  assert.equal(i.model, 'APPLE SSD AP0512R');
  assert.equal(i.protocol, 'Apple Fabric');
  assert.equal(i.solidState, true);
  assert.equal(parseDiskutilInfo('   SMART Status:              Not Supported\n').smartNote, 'SMART: Not Supported');
});

test('mount: file system per mount point', () => {
  const m = parseMountFs(`/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)
/dev/disk3s5 on /System/Volumes/Data (apfs, local, journaled, nobrowse, protect)
/dev/disk4s1 on /Volumes/USB STICK (msdos, local, nodev, nosuid, noowners)
`);
  assert.equal(m.get('/'), 'apfs');
  assert.equal(m.get('/Volumes/USB STICK'), 'msdos');
});

test('system_profiler memory: Apple silicon unified memory and Intel DIMMs', () => {
  const apple = parseSpMemory({ SPMemoryDataType: [{ _name: 'Memory', dimm_manufacturer: 'Samsung', dimm_type: 'LPDDR5', SPMemoryDataType: '16 GB' }] });
  assert.deepEqual(apple, [{ slot: 'Unified memory', sizeBytes: 16 * 2 ** 30, type: 'LPDDR5', manufacturer: 'Samsung' }]);
  const intel = parseSpMemory({ SPMemoryDataType: [{ _name: 'Memory Slots', _items: [
    { _name: 'BANK 0/ChannelA-DIMM0', dimm_size: '8 GB', dimm_speed: '2667 MHz', dimm_type: 'DDR4', dimm_manufacturer: 'Micron', dimm_part_number: 'MT40A1G8' },
    { _name: 'BANK 1/ChannelB-DIMM0', dimm_status: 'empty' },
  ] }] });
  assert.equal(intel.length, 1);
  assert.equal(intel[0].speedMTs, 2667);
  assert.equal(intel[0].type, 'DDR4');
});

test('top: thread count per process', () => {
  const t = parseTopThreads(`Processes: 609 total, 3 running, 606 sleeping, 3011 threads
Load Avg: 2.10, 2.30, 2.25

PID    #TH
1      4
412    23/1
9033   1
`);
  assert.equal(t.get(412), 23);
  assert.equal(t.get(1), 4);
  assert.equal(t.size, 3);
});

test('nettop: cumulative bytes per process', () => {
  const n = parseNettop(`,bytes_in,bytes_out,
launchd.1,0,0,
Google Chrome H.1234,98765,4321,
mDNSResponder.412,1200,800,
`);
  assert.deepEqual(n.get(1234), { in: 98765, out: 4321 });
  assert.deepEqual(n.get(412), { in: 1200, out: 800 });
});

test('Wi-Fi transmit rate and Ethernet link speed', () => {
  const rates = parseAirportRates({ SPAirPortDataType: [{ spairport_airport_interfaces: [{ _name: 'en0', spairport_current_network_information: { _name: 'Home', spairport_network_rate: 206 } }, { _name: 'awdl0' }] }] });
  assert.equal(rates.get('en0'), 206);
  assert.equal(rates.has('awdl0'), false);
  assert.equal(parseIfconfigSpeed('\tmedia: autoselect (1000baseT <full-duplex>)\n\tstatus: active'), 1000);
  assert.equal(parseIfconfigSpeed('\tmedia: autoselect (10Gbase-T <full-duplex>)'), 10000);
  assert.equal(parseIfconfigSpeed('\tmedia: autoselect\n\tstatus: inactive'), undefined);
});

test('volumes macOS mounts for itself are not listed', () => {
  assert.equal(isHiddenMacVolume('/System/Library/AssetsV2/com_apple_MobileAsset_PKITrustStore/purpose_auto/x.asset/.AssetData'), true);
  assert.equal(isHiddenMacVolume('/System/Volumes/VM'), true);
  for (const m of ['/', '/System/Volumes/Data', '/Volumes/USB STICK', '/nix']) assert.equal(isHiddenMacVolume(m), false);
});
