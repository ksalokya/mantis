import os from 'node:os';
import { existsSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { valueOf, primaryGpu } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';
import { cpuKernel, memoryKernel } from './bench';

export type BenchKind = 'cpu' | 'memory' | 'storage' | 'gpu';

export interface BenchResult {
  kind: BenchKind;
  at: number;
  score: number;
  unit: string;
  seconds: number;
  peakTempC?: number;
  stoppedEarly?: string;
}

export interface BenchSnapshot {
  running?: { kind: BenchKind; startedAt: number; seconds: number; cpuPct: number; tempC?: number; gpuTempC?: number };
  results: BenchResult[];
  best: Partial<Record<BenchKind, number>>;
  tempLimitC: number;
  /** What the scores were measured on. */
  machine: { cpu: string; cores: string; memory: string; gpu: string; disk: string };
  /** Whether results from earlier sessions were found in Performance History. */
  fromHistory: number;
}

const DURATION: Record<BenchKind, number> = { cpu: 30, memory: 15, storage: 20, gpu: 20 };
const results: BenchResult[] = [];
let loaded: Promise<number> | undefined;

const UNIT: Record<BenchKind, string> = { cpu: 'points', memory: 'GB/s', storage: 'MB/s', gpu: 'points' };

/** Scores from earlier sessions, read back from the markers each finished run leaves in Performance History. */
async function loadPast(ctx: ScreenContext): Promise<number> {
  const days = ctx.settings().historyDays || 7;
  const now = Date.now();
  const samples = await ctx.history.query([], now - days * 86_400_000, now, Infinity).catch(() => []);
  const past: BenchResult[] = [];
  for (const s of samples) {
    for (const e of s.events ?? []) {
      const m = /^(CPU|MEMORY|STORAGE|GPU) benchmark: ([\d.]+) /.exec(e);
      if (!m) continue;
      const kind = m[1].toLowerCase() as BenchKind;
      past.push({ kind, at: s.t, score: Number(m[2]), unit: UNIT[kind], seconds: DURATION[kind] });
    }
  }
  past.sort((a, b) => b.at - a.at);
  results.push(...past);
  return past.length;
}

const KIND = { nvme: 'NVMe SSD', ssd: 'SSD', hdd: 'Hard disk', usb: 'USB drive', other: 'Drive' } as const;
const gb = (b: number) => `${(b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
interface Run { kind: BenchKind; startedAt: number; seconds: number; stopped: boolean; stopWorkers?: () => void; peak?: number; reason?: string }
let running: Run | undefined;

function stopRun(reason: string) {
  if (!running || running.stopped) return;
  running.stopped = true;
  running.reason = reason;
  running.stopWorkers?.();
}

const workerFile = () => {
  const f = join(__dirname, 'benchmark-worker.js');
  return existsSync(f) ? f : undefined;
};

/** Runs the kernel on N worker threads (or inline when no built worker exists, e.g. from scripts/). */
async function parallel(kind: 'cpu' | 'memory', threads: number, seconds: number): Promise<number[]> {
  const file = workerFile();
  if (!file) return [kind === 'cpu' ? cpuKernel(seconds, () => !!running?.stopped) : memoryKernel(seconds, () => !!running?.stopped)];
  const stop = new SharedArrayBuffer(4);
  const flag = new Int32Array(stop);
  const workers = Array.from({ length: threads }, () => new Worker(file, { workerData: { kind, seconds, stop } }));
  running!.stopWorkers = () => Atomics.store(flag, 0, 1);
  if (running!.stopped) Atomics.store(flag, 0, 1);
  try {
    return await Promise.all(workers.map((w) => new Promise<number>((res, rej) => {
      w.once('message', res);
      w.once('error', rej);
      w.once('exit', (code) => rej(new Error(`A benchmark thread exited early (code ${code})`)));
    })));
  } finally {
    // Every thread ends with the run, also when one of them failed.
    Atomics.store(flag, 0, 1);
    await Promise.all(workers.map((w) => w.terminate()));
  }
}

/** Sequential write + read of a temporary file, then it is deleted. */
async function storage(seconds: number): Promise<number> {
  const file = join(os.tmpdir(), `mantis-bench-${process.pid}.tmp`);
  const chunk = randomBytes(8 * 1024 * 1024);
  const end = Date.now() + (seconds * 1000) / 2;
  let written = 0;
  const t0 = Date.now();
  let writeBps = 0;
  let read = 0;
  let t1 = 0;
  // The file is deleted whatever happens, also when a write fails because the disk is full.
  try {
    const fh = await fs.open(file, 'w');
    try {
      while (Date.now() < end && !running?.stopped && written < 2 * 1024 ** 3) {
        await fh.write(chunk);
        written += chunk.length;
      }
      await fh.sync();
    } finally {
      await fh.close();
    }
    writeBps = written / ((Date.now() - t0) / 1000);
    t1 = Date.now();
    const rh = await fs.open(file, 'r');
    try {
      const buf = Buffer.alloc(chunk.length);
      while (!running?.stopped) {
        const { bytesRead } = await rh.read(buf, 0, buf.length, read);
        if (!bytesRead) break;
        read += bytesRead;
      }
    } finally {
      await rh.close();
    }
  } finally {
    await fs.unlink(file).catch(() => undefined);
  }
  const readBps = read / Math.max(0.001, (Date.now() - t1) / 1000);
  return (writeBps + readBps) / 2 / 1e6; // MB/s (note: reads may come from the OS cache)
}

/** Watches temperatures once a second and stops the run at the user's limit. */
function guard(ctx: ScreenContext) {
  const limit = ctx.settings().thresholds.cpuTempC;
  const t = setInterval(async () => {
    if (!running) return clearInterval(t);
    const cpu = await ctx.platform.cpu().catch(() => undefined);
    if (!cpu) return; // no reading this second; the next one decides
    const temp = valueOf(cpu.packageTempC);
    if (temp !== undefined) running.peak = Math.max(running.peak ?? 0, temp);
    if (temp !== undefined && temp >= limit) stopRun(`Stopped at the safe limit (${temp.toFixed(0)} °C)`);
  }, 1000);
  return () => clearInterval(t);
}

async function start(ctx: ScreenContext, kind: BenchKind): Promise<{ ok: boolean; message: string }> {
  if (running) return { ok: false, message: 'A benchmark is already running.' };
  const seconds = DURATION[kind];
  const run: Run = { kind, startedAt: Date.now(), seconds, stopped: false };
  running = run;
  const stopGuard = guard(ctx);
  ctx.history.mark(`${kind.toUpperCase()} benchmark started`);
  try {
    let score: number;
    let unit: string;
    if (kind === 'cpu') {
      const per = await parallel('cpu', os.cpus().length, seconds);
      score = Math.round(per.reduce((a, b) => a + b, 0) / 1e6);
      unit = 'points';
    } else if (kind === 'memory') {
      const per = await parallel('memory', Math.min(4, os.cpus().length), seconds);
      score = Math.round(per.reduce((a, b) => a + b, 0) * 10) / 10;
      unit = 'GB/s';
    } else if (kind === 'storage') {
      score = Math.round(await storage(seconds));
      unit = 'MB/s';
    } else {
      return { ok: false, message: 'The GPU benchmark runs in the app window.' };
    }
    const r: BenchResult = { kind, at: Date.now(), score, unit, seconds: Math.round((Date.now() - run.startedAt) / 1000), peakTempC: run.peak, stoppedEarly: run.reason };
    results.unshift(r);
    ctx.history.mark(`${kind.toUpperCase()} benchmark: ${score} ${unit}`);
    return { ok: true, message: r.stoppedEarly ?? `${kind.toUpperCase()} benchmark finished: ${score.toLocaleString()} ${unit}` };
  } finally {
    stopGuard();
    running = undefined;
  }
}

export default defineBackend<BenchSnapshot>({
  meta,
  async snapshot(ctx) {
    const fromHistory = await (loaded ??= loadPast(ctx));
    let live: BenchSnapshot['running'];
    // A GPU run whose window went away never reports back: do not let it block benchmarks for good.
    if (running?.kind === 'gpu' && Date.now() - running.startedAt > (running.seconds + 60) * 1000) running = undefined;
    if (running) {
      const [cpu, gpus] = await Promise.all([ctx.platform.cpu(), ctx.platform.gpus()]);
      live = { kind: running.kind, startedAt: running.startedAt, seconds: running.seconds, cpuPct: cpu.loadPct, tempC: valueOf(cpu.packageTempC), gpuTempC: primaryGpu(gpus) ? valueOf(primaryGpu(gpus)!.tempC) : undefined };
    }
    const best: BenchSnapshot['best'] = {};
    for (const r of results) best[r.kind] = Math.max(best[r.kind] ?? 0, r.score);
    const [cpu, mem, gpus, disks] = await Promise.all([ctx.platform.cpu(), ctx.platform.memory(), ctx.platform.gpus(), ctx.platform.disks().catch(() => [])]);
    const g = primaryGpu(gpus);
    const sys = disks.find((x) => x.mount === '/' || /^[A-Z]:\\?$/i.test(x.mount)) ?? disks[0];
    const phys = valueOf(cpu.physicalCores);
    const machine = {
      cpu: cpu.model || 'Unknown processor',
      cores: `${phys ? `${phys} cores · ` : ''}${cpu.logicalCores} threads`,
      memory: `${gb(mem.totalBytes)} total`,
      gpu: g?.name ?? 'Not detected',
      disk: sys ? `${valueOf(sys.model) ?? sys.name} · ${KIND[valueOf(sys.kind) ?? 'other']}` : 'Not detected',
    };
    return { running: live, results, best, tempLimitC: ctx.settings().thresholds.cpuTempC, machine, fromHistory };
  },
  actions: {
    start: {
      confirm: {
        title: 'Start this benchmark?',
        detail: (a: { kind: BenchKind }) =>
          `The ${a.kind.toUpperCase()} benchmark puts a heavy load on your computer for about ${DURATION[a.kind]} seconds. Fans will get louder.` +
          (a.kind === 'storage' ? ' It writes up to 2 GB to a temporary file and deletes it afterwards.' : '') +
          ' It stops by itself at your temperature limit, and you can stop it at any time.',
        okLabel: 'Start',
      },
      run: (ctx, a: { kind: BenchKind }) => start(ctx, a.kind),
    },
    gpu: {
      confirm: {
        title: 'Start the GPU benchmark?',
        detail: () => 'Renders a heavy 3D scene for about 20 seconds. Fans will get louder. You can stop it at any time.',
        okLabel: 'Start',
      },
      // The scene renders in the app window. The run is tracked here too, so the snapshot carries the
      // live GPU temperature the window checks against the limit.
      async run(ctx) {
        if (running) return { ok: false, message: 'A benchmark is already running.' };
        running = { kind: 'gpu', startedAt: Date.now(), seconds: DURATION.gpu, stopped: false };
        ctx.history.mark('GPU benchmark started');
        return { ok: true, message: 'GPU benchmark started.' };
      },
    },
    recordGpu: {
      async run(ctx, a: { score: number; seconds: number; stoppedEarly?: string }) {
        if (running?.kind === 'gpu') running = undefined;
        const r: BenchResult = { kind: 'gpu', at: Date.now(), score: Math.round(a.score), unit: 'points', seconds: a.seconds, stoppedEarly: a.stoppedEarly };
        results.unshift(r);
        ctx.history.mark(`GPU benchmark: ${r.score} points`);
        return { ok: true, message: `GPU benchmark finished: ${r.score.toLocaleString()} points` };
      },
    },
    stop: {
      async run() {
        if (!running) return { ok: false, message: 'Nothing is running.' };
        stopRun('Stopped by you');
        return { ok: true, message: 'Stopping…' };
      },
    },
  },
});
