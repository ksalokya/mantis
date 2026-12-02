import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';

/** Runs a command without a shell. Throws on timeout or non-zero exit. */
export function run(cmd: string, args: string[], timeoutMs = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      // Keep stdout on the error: some tools (smartctl) exit non-zero with useful output.
      if (err) reject(Object.assign(err, { stdout: stdout?.toString() ?? '' }));
      else resolve(stdout.toString());
    });
  });
}

/**
 * A PowerShell process kept running between readings (Windows).
 *
 * Starting powershell.exe costs a few hundred milliseconds of CPU. Mantis reads counters every
 * second, so starting a new one each time was most of its own CPU use on Windows. Scripts are
 * sent over stdin instead; the output ends at a marker line. If anything goes wrong the host
 * is restarted on the next call.
 */
class PsHost {
  private child: ChildProcess | undefined;
  private buf = '';
  private seq = 0;
  private waiting: { marker: string; done: (s: string) => void; fail: (e: Error) => void } | undefined;
  queue: Promise<unknown> = Promise.resolve();
  busy = 0;
  starts = 0;

  private start() {
    const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-NoLogo', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.starts++;
    c.stdout!.setEncoding('utf8');
    c.stdout!.on('data', (d: string) => this.onData(d));
    c.on('error', () => this.reset(new Error('PowerShell could not start')));
    c.on('exit', () => this.reset(new Error('PowerShell exited')));
    // Never keep Mantis (or a CLI script) alive just for this process.
    c.unref();
    (c.stdin as unknown as { unref?: () => void }).unref?.();
    (c.stdout as unknown as { unref?: () => void }).unref?.();
    c.stdin!.write("[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ProgressPreference='SilentlyContinue'\n");
    this.child = c;
  }

  private reset(e: Error) {
    this.child = undefined;
    this.buf = '';
    const w = this.waiting;
    this.waiting = undefined;
    w?.fail(e);
  }

  private onData(d: string) {
    const w = this.waiting;
    if (!w) return;
    this.buf += d;
    const i = this.buf.indexOf(w.marker);
    if (i < 0) return;
    const out = this.buf.slice(0, i);
    this.buf = '';
    this.waiting = undefined;
    w.done(out);
  }

  exec(script: string, timeoutMs: number): Promise<string> {
    this.busy++;
    const p = this.queue.then(() => this.execOne(script, timeoutMs)).finally(() => this.busy--);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private execOne(script: string, timeoutMs: number): Promise<string> {
    if (!this.child) this.start();
    const marker = `__MANTIS_END_${++this.seq}__`;
    const b64 = Buffer.from(script, 'utf16le').toString('base64');
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        const c = this.child;
        this.reset(new Error('PowerShell timed out'));
        c?.kill();
      }, timeoutMs);
      this.waiting = {
        marker,
        done: (s) => { clearTimeout(timer); resolve(s); },
        fail: (e) => { clearTimeout(timer); reject(e); },
      };
      this.buf = '';
      this.child!.stdin!.write(
        `try { & ([ScriptBlock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${b64}')))) | Out-String -Width 1000000 } catch { '' }; '${marker}'\n`,
      );
    });
  }
}

/** Two hosts, so a slow query (e.g. disk counters) does not hold up the next one. */
const psPool: PsHost[] = [];
let psDisabled = false;

/** How many PowerShell processes have been started (tests check it stays small). */
export const psHostStarts = () => psPool.reduce((a, h) => a + h.starts, 0);

/** Runs a PowerShell script (Windows) and parses its JSON output. */
export async function powershellJson<T = any>(script: string, timeoutMs = 8000): Promise<T> {
  const full = `$ProgressPreference='SilentlyContinue';$ErrorActionPreference='SilentlyContinue';${script}`;
  let out: string;
  if (!psDisabled && process.platform === 'win32') {
    while (psPool.length < 2) psPool.push(new PsHost());
    const host = psPool.reduce((a, b) => (b.busy < a.busy ? b : a));
    try {
      out = await host.exec(full, timeoutMs);
    } catch (e) {
      // Host could not start at all: fall back to one process per call.
      if (host.starts > 5) psDisabled = true;
      throw e;
    }
  } else {
    const encoded = Buffer.from(full, 'utf16le').toString('base64');
    out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], timeoutMs);
  }
  const text = out.trim();
  return (text ? JSON.parse(text) : null) as T;
}

export const asArray = <T>(v: T | T[] | null | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

export async function readText(path: string): Promise<string | undefined> {
  try {
    return (await fs.readFile(path, 'utf8')).trim();
  } catch {
    return undefined;
  }
}

export async function readNum(path: string): Promise<number | undefined> {
  const t = await readText(path);
  if (t === undefined || t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

export async function listDir(path: string): Promise<string[]> {
  try {
    return await fs.readdir(path);
  } catch {
    return [];
  }
}

export async function exists(path: string): Promise<boolean> {
  try {
    await fs.access(path);
    return true;
  } catch {
    return false;
  }
}

export async function writable(path: string): Promise<boolean> {
  try {
    await fs.access(path, 2 /* W_OK */);
    return true;
  } catch {
    return false;
  }
}

/** Caches slow calls (PowerShell, system_profiler) for ttl ms and de-duplicates concurrent calls. */
export function cached<T>(ttlMs: number, fn: () => Promise<T>): () => Promise<T> {
  let at = 0;
  let value: T | undefined;
  let inflight: Promise<T> | undefined;
  return async () => {
    if (value !== undefined && Date.now() - at < ttlMs) return value;
    if (inflight) return inflight;
    inflight = fn()
      .then((v) => {
        value = v;
        at = Date.now();
        return v;
      })
      .finally(() => {
        inflight = undefined;
      });
    return inflight;
  };
}

/**
 * Turns ever-growing counters (bytes, ticks) into per-second rates.
 * The first sample has no rate — it returns undefined rather than 0.
 */
export class RateTracker {
  private last = new Map<string, { v: number; t: number }>();

  rate(key: string, counter: number, now = Date.now()): number | undefined {
    const prev = this.last.get(key);
    this.last.set(key, { v: counter, t: now });
    if (!prev) return undefined;
    const dt = (now - prev.t) / 1000;
    if (dt <= 0 || counter < prev.v) return undefined;
    return (counter - prev.v) / dt;
  }
}

export const errMsg = (e: unknown): string => (e instanceof Error ? e.message.split('\n')[0] : String(e));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
