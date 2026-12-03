/**
 * Starts and stops the optional admin helper (packages/platform/src/elevated/helper.ts).
 *
 * The OS asks for the password — Mantis never sees it:
 *  - macOS:   osascript "do shell script … with administrator privileges"
 *  - Linux:   pkexec (polkit)
 *  - Windows: UAC, via Start-Process -Verb RunAs
 * The helper runs read-only commands only and writes one JSON file in Mantis' data folder.
 */
import { app } from 'electron';
import { spawn } from 'node:child_process';
import { promises as fs, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ELEVATED_ADDS, type ElevatedData, type ElevatedStatus } from '@mantis/core';
import { elevatedData, setElevatedFile } from '@mantis/platform';

const osKey = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';

export class ElevatedManager {
  private state: ElevatedStatus['state'] = 'off';
  private detail = 'Off. Mantis runs without admin rights.';
  private startedAt = 0;
  private timer: NodeJS.Timeout | undefined;
  readonly dir = join(app.getPath('userData'), 'admin-helper');

  constructor(private onDenied: () => void) {}

  status(): ElevatedStatus {
    const d = this.state === 'running' || this.state === 'starting' ? elevatedData() : undefined;
    return { state: this.state, detail: this.detail, provides: d ? provides(d) : [], notes: d?.notes ?? [], at: d?.at };
  }

  /** Called whenever settings change. Never re-prompts after the user declined; "Try again" does that. */
  sync(enabled: boolean) {
    if (enabled && (this.state === 'off' || this.state === 'stopped')) void this.start();
    if (!enabled && (this.state === 'starting' || this.state === 'running' || this.state === 'stopped' || this.state === 'error')) void this.stop();
  }

  async start() {
    if (this.state === 'starting' || this.state === 'running') return;
    this.set('starting', 'Waiting for the password prompt…');
    await fs.mkdir(this.dir, { recursive: true });
    await fs.rm(join(this.dir, 'stop'), { force: true });
    await fs.rm(join(this.dir, 'elevated.json'), { force: true });
    setElevatedFile(join(this.dir, 'elevated.json'));
    this.startedAt = Date.now();

    const helper = join(__dirname, 'elevated-helper.js');
    if (!existsSync(helper)) return this.fail('error', 'The helper is missing from this build.');
    const args = ['--dir', this.dir, '--parent', String(process.pid)];
    let child;
    try {
      child = launch(process.execPath, helper, args);
    } catch (e) {
      return this.fail('error', (e as Error).message);
    }
    let stderr = '';
    child.stderr?.on('data', (b: Buffer) => (stderr += b.toString()));
    child.on('error', (e: NodeJS.ErrnoException) => this.fail('error', e.code === 'ENOENT' ? `${process.platform === 'linux' ? 'pkexec' : 'The OS prompt tool'} is not installed` : e.message));
    child.on('exit', (code) => {
      if (this.state !== 'starting') return;
      // osascript and Windows' Start-Process return once the helper is launched; pkexec stays until the helper exits.
      if (/cancel|-128|denied|not authori[sz]ed/i.test(stderr) || code === 126) this.fail('denied', 'The password prompt was cancelled.');
      else if (code === 127 && process.platform === 'linux') this.fail('error', 'No polkit agent answered. Run a desktop session with a polkit agent, or start Mantis from one.');
      else if (code && code !== 0) this.fail('error', stderr.trim().split('\n').pop() || `Prompt exited with code ${code}`);
    });

    clearInterval(this.timer);
    this.timer = setInterval(() => this.watch(), 1000);
  }

  async stop() {
    clearInterval(this.timer);
    await fs.writeFile(join(this.dir, 'stop'), '').catch(() => undefined);
    setElevatedFile(undefined);
    this.set('off', 'Off. Mantis runs without admin rights.');
  }

  private watch() {
    const d = elevatedData();
    if (this.state === 'starting') {
      if (d && d.at >= this.startedAt - 1000) this.set('running', 'Running. The helper reads sensors every 2 seconds.');
      else if (Date.now() - this.startedAt > 120_000) this.fail('error', 'The helper did not start within two minutes.');
    } else if (this.state === 'running' && !d) {
      this.set('stopped', 'The helper stopped. Turn admin access off and on to start it again.');
    }
  }

  private fail(state: 'denied' | 'error', detail: string) {
    if (this.state !== 'starting') return;
    clearInterval(this.timer);
    setElevatedFile(undefined);
    this.set(state, detail);
    if (state === 'denied') this.onDenied();
  }

  private set(state: ElevatedStatus['state'], detail: string) {
    this.state = state;
    this.detail = detail;
  }
}

function provides(d: ElevatedData): string[] {
  const out: string[] = [];
  if (d.cpuPowerW !== undefined) out.push('CPU power');
  if (d.gpuPowerW !== undefined) out.push('GPU power');
  if (d.clusters?.length) out.push('Live clock speed');
  if (d.cpuTempC !== undefined) out.push('CPU temperature');
  if (d.fans?.length) out.push(`${d.fans.length} fan${d.fans.length > 1 ? 's' : ''}`);
  if (d.disks?.some((x) => x.healthy !== undefined || x.wearPct !== undefined)) out.push('Drive health and wear');
  if (d.disks?.some((x) => x.tempC !== undefined)) out.push('Drive temperature');
  if (d.memory?.length) out.push('Memory module details');
  return out;
}

export const elevatedAdds = () => ELEVATED_ADDS[osKey];

const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function launch(exe: string, helper: string, args: string[]) {
  if (process.platform === 'darwin') {
    const cmd = `ELECTRON_RUN_AS_NODE=1 nohup ${[exe, helper, ...args].map(sh).join(' ')} >/dev/null 2>&1 &`;
    const as = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    const script = `do shell script ${as(cmd)} with prompt ${as('Mantis wants to read power, clock speed and sensor data. It only reads; it changes nothing.')} with administrator privileges`;
    return spawn('/usr/bin/osascript', ['-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
  }
  if (process.platform === 'win32') {
    const q = (s: string) => `"${s}"`;
    const inner = `/s /c "set ELECTRON_RUN_AS_NODE=1&& ${[exe, helper].map(q).join(' ')} --dir ${q(args[1])} --parent ${args[3]}"`;
    const ps = `$ErrorActionPreference='Stop'; Start-Process -FilePath $env:ComSpec -ArgumentList '${inner.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden`;
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  }
  return spawn('pkexec', ['env', 'ELECTRON_RUN_AS_NODE=1', exe, helper, ...args], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
}
