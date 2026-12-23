/**
 * Regression tests for the December 2026 review (bugs.md). Hardware is simulated throughout:
 * no test touches a real fan, process or disk counter.
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { DEFAULT_SETTINGS, diskTotals, ok, unavailable, type HistorySample } from '@mantis/core';
import { LinuxAdapter } from '../src/linux';
import fanControl from '../../../screens/fan-control/be';
import diagnostics from '../../../screens/diagnostics/be';
import benchmarks from '../../../screens/benchmarks/be';
import history from '../../../screens/history/be';
import processes from '../../../screens/processes/be';
import { liveAnswer } from '../../../screens/assistant/be/analyze';
import { answerHistory } from '../../../screens/assistant/be/history';

/* ---------- shared helpers ---------- */

/** Lets pending promise chains settle. setImmediate is never mocked here. */
const flush = async (n = 30) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
type Run = { run: (ctx: any, a?: any) => Promise<any> };
const action = (backend: unknown, name: string) => (backend as { actions: Record<string, Run> }).actions[name];
const snapshot = (backend: unknown, ctx: unknown, params?: unknown) => (backend as { snapshot: (c: unknown, p?: unknown) => Promise<any> }).snapshot(ctx, params);

function context(platform: Record<string, unknown>, over: Record<string, unknown> = {}) {
  const marks: string[] = [];
  const ctx = {
    platform,
    demo: platform.name === 'demo',
    shared: new Map<string, unknown>(),
    settings: () => DEFAULT_SETTINGS,
    history: { mark: (m: string) => marks.push(m), query: async () => [] as HistorySample[], sizeBytes: async () => 0 },
    ...over,
  };
  return { ctx: ctx as any, marks };
}

/* ---------- fan control: bugs 1, 2, 6, 7, 8 ---------- */

interface FakeFans {
  name: string;
  calls: string[];
  temp?: number;
  failSet?: boolean;
  failRestore?: boolean;
}

function fanPlatform(f: FakeFans) {
  return {
    name: f.name,
    fanControl: async () => ({ available: true, writableFans: ['cpu-fan'], minDutyPct: 20, failsafeC: 90, interface: 'simulated' }),
    fans: async () => [{ id: 'cpu-fan', label: 'CPU fan', type: 'cpu', rpm: ok(1000), dutyPct: ok(40) }],
    temperatures: async () => [],
    gpus: async () => [],
    cpu: async () => ({ packageTempC: f.temp === undefined ? unavailable('gone') : ok(f.temp) }),
    setFanDuty: async (id: string, duty: number) => {
      if (f.failSet) throw new Error('EIO');
      f.calls.push(`set ${id} ${duty}`);
    },
    restoreFanAuto: async (id: string) => {
      if (f.failRestore) throw new Error('EPERM');
      f.calls.push(`restore ${id}`);
    },
  };
}

const manual = (pct = 50) => ({ mode: 'manual', manualPct: pct, source: 'cpu', points: [[30, 30], [80, 100]], hysteresisC: 3, preset: 'custom' });

/** One shared map, as in the app: fan-control keeps its tracking there. */
const fanShared = new Map<string, unknown>();
const fanCtx = (f: FakeFans) => {
  const c = context(fanPlatform(f));
  c.ctx.shared = fanShared;
  return c;
};
const apply = (ctx: unknown, pct = 50) => action(fanControl, 'apply').run(ctx, { group: 'cpu', profile: manual(pct) });
const touchedFans = () => (fanShared.get('fan-control:touched') as Set<string> | undefined) ?? new Set<string>();

/** Leaves fan-control idle for the next test, whatever this one did. */
async function resetFans() {
  touchedFans().clear();
  const releaseAll = fanShared.get('fan-control:releaseAll') as (() => Promise<string[]>) | undefined;
  await releaseAll?.();
}

function fanTest(name: string, fn: (t: TestContext) => Promise<void>) {
  test(name, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    try {
      await fn(t);
    } finally {
      await resetFans();
    }
  });
}

fanTest('fan control: manual mode hands back to firmware when its sensor stops reporting (bug 2)', async (t) => {
  const f: FakeFans = { name: 'real', calls: [], temp: 50 };
  const { ctx, marks } = fanCtx(f);
  assert.equal((await apply(ctx)).ok, true);
  assert.deepEqual(f.calls, ['set cpu-fan 50']);

  f.temp = undefined;
  t.mock.timers.tick(2000);
  await flush();
  assert.ok(f.calls.includes('restore cpu-fan'), 'fan handed back to firmware');
  assert.ok(!touchedFans().has('cpu-fan'));
  assert.equal((await snapshot(fanControl, ctx)).groups[0].active.mode, 'firmware');
  assert.ok(marks.some((m) => /sensor stopped reporting/.test(m)));
});

fanTest('fan control: refuses to start manual mode with no sensor reading (bug 2)', async () => {
  const f: FakeFans = { name: 'real', calls: [] };
  const r = await apply(fanCtx(f).ctx);
  assert.equal(r.ok, false);
  assert.ok(!f.calls.some((c) => c.startsWith('set')));
});

fanTest('fan control: the failsafe still applies in manual mode', async () => {
  const f: FakeFans = { name: 'real', calls: [], temp: 95 };
  await apply(fanCtx(f).ctx, 30);
  assert.deepEqual(f.calls, ['set cpu-fan 100']);
});

fanTest('fan control: a demo setting never reaches the real fans (bug 1)', async (t) => {
  const real: FakeFans = { name: 'linux', calls: [], temp: 50 };
  const demo: FakeFans = { name: 'demo', calls: [], temp: 40 };
  await apply(fanCtx(real).ctx, 50);
  const r = await apply(fanCtx(demo).ctx, 77);
  assert.equal(r.ok, true);
  t.mock.timers.tick(2000);
  await flush();
  t.mock.timers.tick(2000);
  await flush();
  assert.ok(real.calls.includes('restore cpu-fan'), 'real fans handed back before the switch');
  assert.ok(!real.calls.some((c) => c.endsWith(' 77')), `real adapter got the demo duty: ${real.calls.join(', ')}`);
  assert.ok(demo.calls.includes('set cpu-fan 77'));
});

fanTest('fan control: releaseAll goes through the adapter that drove the fans (quit after a switch)', async () => {
  const real: FakeFans = { name: 'linux', calls: [], temp: 50 };
  await apply(fanCtx(real).ctx);
  const failed = await (fanShared.get('fan-control:releaseAll') as () => Promise<string[]>)();
  assert.deepEqual(failed, []);
  assert.ok(real.calls.includes('restore cpu-fan'));
  assert.equal(touchedFans().size, 0);
});

fanTest('fan control: a failed hand-back is reported and stays tracked (bug 6)', async () => {
  const f: FakeFans = { name: 'real', calls: [], temp: 50, failRestore: true };
  const { ctx } = fanCtx(f);
  await apply(ctx);
  const r = await action(fanControl, 'revert').run(ctx, { group: 'cpu' });
  assert.equal(r.ok, false);
  assert.match(r.message, /Could not hand/);
  assert.ok(touchedFans().has('cpu-fan'), 'kept so quitting tries again');
});

fanTest('fan control: a setting whose first write fails never turns on later (bug 7)', async (t) => {
  const f: FakeFans = { name: 'real', calls: [], temp: 50, failSet: true };
  const { ctx } = fanCtx(f);
  const r = await apply(ctx);
  assert.equal(r.ok, false);
  assert.match(r.message, /EIO/);
  f.failSet = false;
  t.mock.timers.tick(4000);
  await flush();
  assert.ok(!f.calls.some((c) => c.startsWith('set')), `a later tick wrote: ${f.calls.join(', ')}`);
  assert.equal((await snapshot(fanControl, ctx)).groups[0].active.mode, 'firmware');
});

fanTest('fan control: a write that fails later hands the group back to firmware', async (t) => {
  const f: FakeFans = { name: 'real', calls: [], temp: 50 };
  const { ctx, marks } = fanCtx(f);
  await apply(ctx);
  f.failSet = true;
  t.mock.timers.tick(2000);
  await flush();
  assert.ok(f.calls.includes('restore cpu-fan'));
  assert.ok(marks.some((m) => /could not set the speed/.test(m)));
});

fanTest('fan control: an unconfirmed setting reverts without the window (bug 8)', async (t) => {
  const f: FakeFans = { name: 'real', calls: [], temp: 50 };
  const { ctx } = fanCtx(f);
  await apply(ctx);
  t.mock.timers.tick(15_000);
  await flush();
  assert.ok(!f.calls.includes('restore cpu-fan'), 'the dialog gets the first 15 s');
  t.mock.timers.tick(1_000);
  await flush();
  assert.ok(f.calls.includes('restore cpu-fan'));
  assert.equal((await snapshot(fanControl, ctx)).groups[0].active.mode, 'firmware');
});

fanTest('fan control: Keep cancels the automatic rollback (bug 8)', async (t) => {
  const f: FakeFans = { name: 'real', calls: [], temp: 50 };
  const { ctx } = fanCtx(f);
  await apply(ctx);
  assert.equal((await action(fanControl, 'keep').run(ctx, { group: 'cpu' })).ok, true);
  t.mock.timers.tick(20_000);
  await flush();
  assert.ok(!f.calls.includes('restore cpu-fan'));
  assert.equal((await snapshot(fanControl, ctx)).groups[0].active.mode, 'manual');
});

fanTest('fan control: Keep after the rollback says the fans are already back', async (t) => {
  const f: FakeFans = { name: 'real', calls: [], temp: 50 };
  const { ctx } = fanCtx(f);
  await apply(ctx);
  t.mock.timers.tick(16_000);
  await flush();
  assert.equal((await action(fanControl, 'keep').run(ctx, { group: 'cpu' })).ok, false);
});

/* ---------- diagnostics: bug 3 ---------- */

test('diagnostics: a pump stopped at 80% duty raises a critical alert after 10 s (bug 3)', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T10:00:00Z') });
  const pump = { id: 'pump', label: 'AIO pump', type: 'pump', rpm: ok(0), dutyPct: ok(80) };
  const platform = {
    name: 'simulated',
    cpu: async () => ({ loadPct: 10, packageTempC: ok(45) }),
    memory: async () => ({ usedBytes: 1, totalBytes: 10 }),
    gpus: async () => [],
    disks: async () => [],
    fans: async () => [pump],
    power: async () => ({ battery: unavailable('none') }),
  };
  const { ctx } = context(platform);
  const alertFor = async () => (await snapshot(diagnostics, ctx)).alerts.find((a: { id: string }) => a.id === 'fan-stop-pump');

  for (let s = 0; s < 10; s += 5) {
    assert.equal(await alertFor(), undefined, `no alert yet at ${s} s`);
    t.mock.timers.tick(5_000);
  }
  const alert = await alertFor();
  assert.ok(alert, 'alert raised once the pump has been stopped for 10 s');
  assert.equal(alert.severity, 'critical');

  // Spinning again clears it, and the next stop needs a full 10 s again.
  pump.rpm = ok(2000);
  assert.equal(await alertFor(), undefined);
  pump.rpm = ok(0);
  assert.equal(await alertFor(), undefined);
});

/* ---------- benchmarks: bugs 4, 5, 10, 16 ---------- */

test('benchmark worker: stops on request mid-run and exits on its own (bugs 4 and 10)', async () => {
  const file = new URL('../../../screens/benchmarks/be/worker.ts', import.meta.url);
  for (const kind of ['cpu', 'memory'] as const) {
    const stop = new SharedArrayBuffer(4);
    const started = Date.now();
    // The worker is TypeScript here: a JS stub imports it through tsx's loader.
    const boot = `import(${JSON.stringify(import.meta.resolve('tsx/esm/api'))}).then((t) => { t.register(); return import(${JSON.stringify(file.href)}); })`;
    const w = new Worker(boot, { eval: true, workerData: { kind, seconds: 20, stop } });
    const exited = new Promise<number>((r) => w.once('exit', r));
    // Wait for the kernel to be running before asking it to stop.
    await new Promise((r) => setTimeout(r, 300));
    Atomics.store(new Int32Array(stop), 0, 1);
    const result = await Promise.race([
      new Promise<number>((res, rej) => { w.once('message', res); w.once('error', rej); }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${kind} worker ignored the stop`)), 8000)),
    ]);
    assert.equal(typeof result, 'number');
    assert.ok(Date.now() - started < 8000, `${kind} stopped early`);
    const code = await Promise.race([exited, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${kind} worker stayed alive`)), 2000))]);
    assert.equal(code, 0);
  }
});

function benchContext() {
  const platform = {
    name: 'simulated',
    cpu: async () => ({ model: 'Simulated CPU', loadPct: 5, packageTempC: ok(50), physicalCores: ok(4), logicalCores: 8 }),
    memory: async () => ({ totalBytes: 16 * 1024 ** 3, usedBytes: 4 * 1024 ** 3 }),
    gpus: async () => [{ id: 'gpu0', name: 'Simulated GPU', tempC: ok(71), hotspotC: ok(80), loadPct: ok(99) }],
    disks: async () => [],
  };
  return context(platform);
}

test('benchmarks: the GPU run carries a live GPU temperature for the safe-limit check (bug 5)', async () => {
  const { ctx } = benchContext();
  assert.equal((await action(benchmarks, 'gpu').run(ctx)).ok, true);
  const snap = await snapshot(benchmarks, ctx);
  assert.equal(snap.running?.kind, 'gpu');
  assert.equal(snap.running?.gpuTempC, 71);
  assert.equal((await action(benchmarks, 'gpu').run(ctx)).ok, false, 'a second run is refused while one is going');
  await action(benchmarks, 'recordGpu').run(ctx, { score: 1234, seconds: 20 });
  assert.equal((await snapshot(benchmarks, ctx)).running, undefined);
});

test('benchmarks: a storage run whose write fails still deletes its temp file (bug 16)', async (t) => {
  const file = join(tmpdir(), `mantis-bench-${process.pid}.tmp`);
  const realOpen = fsp.open;
  t.mock.method(fsp, 'open', async (...args: Parameters<typeof fsp.open>) => {
    const fh = await realOpen(...args);
    let writes = 0;
    return new Proxy(fh, {
      get(target, prop, receiver) {
        if (prop === 'write') {
          return async (...w: unknown[]) => {
            if (++writes > 1) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
            return (target.write as (...a: unknown[]) => unknown).apply(target, w);
          };
        }
        const v = Reflect.get(target, prop, receiver);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
  });
  const { ctx } = benchContext();
  await assert.rejects(action(benchmarks, 'start').run(ctx, { kind: 'storage' }), /ENOSPC/);
  assert.equal(existsSync(file), false, 'temp file left behind');
  // The run ended: another benchmark can start.
  assert.equal((await action(benchmarks, 'gpu').run(ctx)).ok, true);
  await action(benchmarks, 'recordGpu').run(ctx, { score: 0, seconds: 0 });
});

/* ---------- processes: bug 11 ---------- */

test('processes: Resume continues a suspended process (bug 11)', async () => {
  const calls: [number, boolean][] = [];
  const platform = {
    name: 'simulated',
    processes: async () => [{ pid: 4242, name: 'Editor', protected: false }],
    suspendProcess: async (pid: number, suspend: boolean) => { calls.push([pid, suspend]); },
  };
  const { ctx } = context(platform);
  const resume = action(processes, 'resume');
  assert.ok(resume, 'a resume action exists');
  const r = await resume.run(ctx, { pid: 4242, name: 'Editor' });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [[4242, false]]);
});

/* ---------- assistant: bug 12 ---------- */

const SECRET = 'SecretProjectApp';

test('assistant: live answers leave out app names when names are off (bug 12)', async () => {
  const platform = {
    name: 'simulated',
    cpu: async () => ({ loadPct: 97, packageTempC: ok(60), cores: [{ loadPct: 97 }, { loadPct: 96 }] }),
    memory: async () => ({ usedBytes: 4, totalBytes: 16, availableBytes: 12 }),
    gpus: async () => [],
    disks: async () => [],
    fans: async () => [],
    processes: async () => [{ pid: 1, name: SECRET, cpuPct: 90, memBytes: 1 }],
  };
  const { ctx } = context(platform);
  const hidden = await liveAnswer(ctx, 'Why is my computer slow?', false);
  assert.ok(!JSON.stringify(hidden).includes(SECRET), JSON.stringify(hidden));
  assert.ok(hidden.causes.some((c) => /CPU is busy overall/.test(c)), 'the cause itself is still reported');
  const shown = await liveAnswer(ctx, 'Why is my computer slow?', true);
  assert.ok(JSON.stringify(shown).includes(SECRET), 'names appear when allowed');
});

test('assistant: history answers leave out app names when names are off (bug 12)', async () => {
  const to = Date.parse('2026-12-23T12:00:00Z');
  const samples: HistorySample[] = Array.from({ length: 120 }, (_, i) => ({
    t: to - 3_600_000 + i * 30_000,
    v: { 'cpu.load': 95, 'mem.used': 96 },
    top: [{ n: SECRET, c: 80, m: 3000 }],
  }));
  const { ctx } = context({ name: 'simulated' }, {
    history: { mark: () => undefined, query: async () => samples, sizeBytes: async () => 0 },
  });
  const w = { from: to - 3_600_000, to, label: 'in the last hour' };
  for (const q of ['What was using my CPU?', 'What used my memory?']) {
    const hidden = await answerHistory(ctx, q, w, false);
    assert.ok(!JSON.stringify(hidden).includes(SECRET), `${q}: ${JSON.stringify(hidden)}`);
    const shown = await answerHistory(ctx, q, w, true);
    assert.ok(JSON.stringify(shown).includes(SECRET), `${q}: names appear when allowed`);
  }
});

/* ---------- Linux disks: bug 14 ---------- */

test('linux disks: speed on a second partition counts toward the drive total (bug 14)', { skip: process.platform !== 'linux' && 'reads /sys on Linux' }, async (t) => {
  // Fields: major minor name, then sectors read at [5], sectors written at [9], busy ms at [12].
  const line = (name: string, r: number, w = 0, ms = 0) => `   8 0 ${name} 0 0 ${r} 0 0 0 ${w} 0 0 ${ms} 0`;
  let stats = [line('zzsim', 0), line('zzsim1', 0), line('zzsim2', 0)].join('\n');
  const mounts = ['/dev/zzsim1 / ext4 rw 0 0', `/dev/zzsim2 ${tmpdir()} ext4 rw 0 0`].join('\n');
  const realRead = fsp.readFile;
  t.mock.method(fsp, 'readFile', async (path: unknown, ...rest: unknown[]) => {
    if (path === '/proc/diskstats') return stats;
    if (path === '/proc/mounts') return mounts;
    return (realRead as (...a: unknown[]) => Promise<unknown>)(path, ...rest);
  });
  const adapter = new LinuxAdapter();
  await adapter.disks();
  await new Promise((r) => setTimeout(r, 200));
  // Only the second partition read 4 MiB; the drive line includes it, as the kernel reports.
  const sectors = (4 * 1024 * 1024) / 512;
  stats = [line('zzsim', sectors), line('zzsim1', 0), line('zzsim2', sectors)].join('\n');
  const disks = await adapter.disks();
  const sim = disks.filter((d) => d.deviceId === 'zzsim');
  assert.equal(sim.length, 2);
  const totals = diskTotals(sim);
  assert.equal(totals.devices, 1);
  assert.ok((totals.readBps ?? 0) > 1024 * 1024, `total read ${totals.readBps} B/s should see the 4 MiB`);
});

/* ---------- history: bug 15 ---------- */

test('history: Export saves the window on screen, not the latest one (bug 15)', async () => {
  const queried: [number, number][] = [];
  const saved: string[] = [];
  const { ctx } = context({ name: 'simulated' }, {
    history: {
      mark: () => undefined,
      sizeBytes: async () => 0,
      query: async (_ids: string[], from: number, to: number) => {
        queried.push([from, to]);
        return [{ t: from + 1000, v: { 'cpu.load': 42 } }];
      },
    },
    saveFile: async (name: string) => { saved.push(name); return `/tmp/${name}`; },
  });
  const from = Date.parse('2026-12-20T09:00:00Z');
  const to = Date.parse('2026-12-20T10:00:00Z');
  const r = await action(history, 'exportCsv').run(ctx, { range: '1h', from, to });
  assert.equal(r.ok, true);
  assert.deepEqual(queried.at(-1), [from, to]);
  assert.match(saved.at(-1)!, /2026-12-20T0900-to-2026-12-20T1000/);

  // Without a window it still follows the present.
  const before = Date.now();
  await action(history, 'exportCsv').run(ctx, { range: '1h' });
  const [f2, t2] = queried.at(-1)!;
  assert.ok(t2 >= before && t2 - f2 === 3_600_000);
});
