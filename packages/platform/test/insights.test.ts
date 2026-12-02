/** Slow moments, time questions, alert rules, battery wear, treemap and startup parsers. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, link, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RuleEngine, batteryTrend, batteryUsers, cleanRule, findSlowMoments, parseWhen, summarize, treemap, type AlertRule, type HistorySample } from '@mantis/core';
import { approvedEnabled, exeFromCommand, launchdName, parseBatteryReport, parseBlame, parseDesktopEntry, parseLaunchctlDisabled, parseLaunchdPlist } from '../src';
import { find, newStats, scan } from '../../../screens/explorer/be/scan';
import { toHtml } from '../../../screens/diagnostics/be/report';
import { withoutApp } from '../../../screens/assistant/be';

const LIM = { cpuPct: 90, memPct: 90, cpuTempC: 90 };
const T0 = Date.parse('2026-12-20T10:00:00Z');
const s = (sec: number, v: Record<string, number>, top?: HistorySample['top']): HistorySample => ({ t: T0 + sec * 1000, v, top });

test('slow moments: short spikes ignored, brief dips bridged, app named', () => {
  const xs = [
    s(0, { 'cpu.load': 95 }), s(5, { 'cpu.load': 20 }), // one-sample spike
    ...Array.from({ length: 13 }, (_, i) => s(100 + i * 5, { 'cpu.load': i === 6 ? 30 : 88 }, [{ n: 'Export', c: 70, m: 900 }, { n: 'Chat', c: 5, m: 400 }])),
    s(400, { 'cpu.load': 10, 'mem.used': 95 }), s(415, { 'cpu.load': 10, 'mem.used': 96 }),
  ];
  const r = findSlowMoments(xs, LIM);
  assert.equal(r.length, 2);
  assert.deepEqual(r[0].reasons, ['cpu']);
  assert.equal(r[0].to - r[0].from, 60_000);
  assert.equal(r[0].apps[0].name, 'Export');
  assert.deepEqual(r[1].reasons, ['memory']);
});

test('summary: peak time, averages, and time Mantis was not running', () => {
  const r = summarize([s(0, { 'cpu.load': 10 }), s(5, { 'cpu.load': 30 }), s(5000, { 'cpu.load': 20 })], T0, T0 + 5_000_000, LIM);
  assert.equal(r.metrics['cpu.load'].avg, 20);
  assert.equal(r.metrics['cpu.load'].peakAt, T0 + 5000);
  assert.equal(r.recordedMs, 5000);
});

test('time words in questions', () => {
  const now = new Date(2026, 11, 22, 14, 30).getTime(); // Tuesday 2:30 pm, local time
  const L = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const w = (q: string) => parseWhen(q, now);
  assert.deepEqual([w('what was using my cpu yesterday?')!.from, w('what was using my cpu yesterday?')!.to], [L(21, 0), L(22, 0)]);
  assert.deepEqual([w('why was it slow yesterday at 3 pm')!.from, w('why was it slow yesterday at 3 pm')!.to], [L(21, 14, 30), L(21, 15, 30)]);
  assert.equal(w('slow at 11 pm?')!.from, L(21, 22, 30)); // 11 pm has not come yet today
  assert.equal(w('slow around 9:15 am')!.from, L(22, 8, 45));
  assert.equal(w('it was slow last night')!.from, L(21, 20));
  assert.equal(w('this morning')!.to, L(22, 12));
  assert.equal(w('two hours ago')!.from, L(22, 12));
  assert.equal(w('in the last 3 hours')!.from, L(22, 11, 30));
  for (const q of ['Why is my computer slow?', 'What is using my CPU?', 'Is 16 GB enough?', 'is it at 90% load']) assert.equal(w(q), undefined, q);
});

const rule = (o: Partial<AlertRule> = {}): AlertRule => ({ id: 'a', metric: 'cpu.load', op: 'above', value: 90, forSec: 20, enabled: true, ...o });

test('rules: fire once after holding, re-arm after recovery, quiet for 10 minutes', () => {
  const e = new RuleEngine();
  const run = (from: number, to: number, cpu: number) => { let n = 0; for (let t = from; t <= to; t += 5) n += e.step([rule()], s(t, { 'cpu.load': cpu })).length; return n; };
  assert.equal(run(0, 15, 95), 0);
  assert.equal(e.status('a').state, 'waiting');
  assert.equal(run(20, 60, 95), 1);
  assert.equal(e.status('a').state, 'firing');
  assert.equal(run(65, 70, 50), 0);
  assert.equal(run(75, 200, 95), 0, 'inside the quiet time');
  run(205, 210, 50);
  assert.equal(run(215, 900, 95), 0, 'one long breach that began in the quiet time stays quiet');
  run(905, 910, 50);
  assert.equal(run(915, 960, 95), 1);
});

test('rules: missing reading never fires, sleep restarts the clock, off is off', () => {
  const e = new RuleEngine();
  assert.equal(e.step([rule({ forSec: 0, metric: 'cpu.temp' })], s(0, { 'cpu.load': 99 })).length, 0);
  assert.equal(e.status('a').state, 'no-reading');
  const f = new RuleEngine();
  f.step([rule()], s(0, { 'cpu.load': 95 }));
  assert.equal(f.step([rule()], s(3600, { 'cpu.load': 95 })).length, 0, 'an hour asleep is not an hour of load');
  assert.equal(new RuleEngine().step([rule({ forSec: 0, enabled: false })], s(0, { 'cpu.load': 99 })).length, 0);
  assert.equal(cleanRule({ id: 'x', metric: 'nope', value: 1 }), undefined);
  assert.equal(cleanRule({ id: 'x', metric: 'cpu.load', value: 900 })!.value, 100);
});

test('battery: monthly points, wear rate only after 30 days, users on battery only', () => {
  const day = (i: number, h: number) => ({ d: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), healthPct: h });
  assert.equal(batteryTrend([day(0, 95), day(10, 94)]).lossPerMonth, undefined);
  const t = batteryTrend(Array.from({ length: 91 }, (_, i) => day(i, 95 - i / 30.4)));
  assert.equal(t.months.length, 4);
  assert.ok(Math.abs(t.lossPerMonth! - 1) < 0.01);
  const u = batteryUsers([s(0, { 'battery.on': 1, 'cpu.load': 40 }, [{ n: 'A', c: 20, m: 1 }]), s(5, { 'battery.on': 0, 'cpu.load': 90 }, [{ n: 'B', c: 90, m: 1 }])]);
  assert.deepEqual(u, [{ name: 'A', sharePct: 50 }]);
});

test('treemap fills the area in proportion', () => {
  const b = treemap([50, 30, 0, 20], 400, 200);
  assert.equal(b.length, 3);
  assert.ok(Math.abs(b.reduce((a, x) => a + x.w * x.h, 0) - 80_000) < 0.01);
  assert.ok(Math.abs(b.find((x) => x.index === 3)!.w * b.find((x) => x.index === 3)!.h - 16_000) < 0.01);
  for (const x of b) assert.ok(x.x >= -0.01 && x.y >= -0.01 && x.x + x.w <= 400.01 && x.y + x.h <= 200.01);
});

test('folder scan: sizes add up, hard links once, small files folded', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mantis-scan-'));
  try {
    await mkdir(join(dir, 'big', 'deep'), { recursive: true });
    await writeFile(join(dir, 'big', 'deep', 'a.bin'), Buffer.alloc(3 * 2 ** 20, 1));
    await writeFile(join(dir, 'b.bin'), Buffer.alloc(2 * 2 ** 20, 1));
    await link(join(dir, 'b.bin'), join(dir, 'b2.bin'));
    await writeFile(join(dir, 'tiny.txt'), 'hi');
    const st = newStats();
    const t = await scan(dir, st, () => false);
    assert.equal(st.files, 3);
    assert.ok(t.size >= 5 * 2 ** 20 && t.size < 5.2 * 2 ** 20, String(t.size));
    assert.equal(t.kids![0].name, 'big');
    assert.equal(find(t, ['big', 'deep'])!.kids![0].name, 'a.bin');
    assert.equal(find(t, ['..']), undefined);
    assert.equal(t.kids!.some((k) => k.name === 'tiny.txt'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('startup entries on macOS, Linux and Windows', () => {
  const p = parseLaunchdPlist(`<plist><dict><key>Label</key><string>com.docker.helper</string><key>ProgramArguments</key><array><string>/Applications/Docker.app/Contents/MacOS/helper</string><string>-x</string></array><key>RunAtLoad</key><true/></dict></plist>`);
  assert.deepEqual(p, { label: 'com.docker.helper', program: '/Applications/Docker.app/Contents/MacOS/helper', runAtLoad: true, disabled: false });
  assert.equal(launchdName(p.label!, p.program), 'Docker');
  assert.equal(launchdName('com.google.keystone.agent'), 'keystone');
  assert.equal(parseLaunchdPlist('<key>StartInterval</key><integer>60</integer>').runAtLoad, false);
  const off = parseLaunchctlDisabled('disabled services = {\n\t"com.a" => disabled\n\t"com.b" => enabled\n\t"com.c" => true\n}');
  assert.deepEqual([off.get('com.a'), off.get('com.b'), off.get('com.c')], [true, false, true]);
  assert.deepEqual(parseDesktopEntry('[Desktop Entry]\nName=Chat\nExec=/usr/bin/chat --min\nHidden=true\n[Desktop Action x]\nName=Other\n'), { name: 'Chat', exec: '/usr/bin/chat --min', enabled: false });
  const b = parseBlame('1min 2.500s docker.service\n  350ms ssh.service\n');
  assert.equal(b.get('docker.service'), 62_500);
  assert.equal(b.get('ssh.service'), 350);
  assert.equal(exeFromCommand('"C:\\Program Files\\Chat\\chat.exe" --start'), 'C:\\Program Files\\Chat\\chat.exe');
  assert.equal(exeFromCommand('C:\\Program Files\\Chat\\chat.exe /min'), 'C:\\Program Files\\Chat\\chat.exe');
  assert.deepEqual([approvedEnabled(2), approvedEnabled(3), approvedEnabled(null)], [true, false, true]);
});

test('Windows battery report', () => {
  assert.deepEqual(parseBatteryReport('<Batteries><Battery><Id>x</Id><DesignCapacity>50000</DesignCapacity><FullChargeCapacity>42500</FullChargeCapacity><CycleCount>0</CycleCount></Battery></Batteries>'), { designWh: 50, fullWh: 42.5, cycles: undefined });
});

test('report escapes names; private app names stay out of the AI summary', () => {
  const html = toHtml({ title: 'R', created: 'x', verdict: 'v', demo: false, sections: [{ title: 'Apps', rows: [['<script>alert(1)</script>', 'a & b']] }] });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('a &amp; b'));
  assert.equal(withoutApp('CPU is busy overall (95%). Top: SecretApp at 60%.'), 'CPU is busy overall (95%).');
});
