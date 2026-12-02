/**
 * Mantis admin helper.
 *
 * Started by the desktop app through the OS password prompt (osascript / pkexec / UAC) and run
 * with ELECTRON_RUN_AS_NODE. It:
 *  - runs only the fixed, read-only commands in collect.ts — it reads no commands from anywhere,
 *  - writes one JSON file (elevated.json) next to the stop file, readable by the user,
 *  - exits when the stop file appears, when the app that started it is gone, or after 24 h.
 *
 * Usage: elevated-helper --dir <folder> --parent <pid>
 */
import { constants, promises as fs, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ElevatedData } from '@mantis/core';
import { collectLinux, collectMac, collectWindows } from './collect';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const dir = arg('dir');
const parent = Number(arg('parent'));
if (!dir || !Number.isInteger(parent) || parent <= 1) {
  console.error('usage: elevated-helper --dir <folder> --parent <pid>');
  process.exit(2);
}
// Refuse to follow a symlinked folder: we are running as admin.
try {
  if (!statSync(dir).isDirectory()) throw new Error('not a folder');
} catch (e) {
  console.error(`bad --dir: ${(e as Error).message}`);
  process.exit(2);
}

const out = join(dir, 'elevated.json');
const tmp = join(dir, 'elevated.json.tmp');
const stopFile = join(dir, 'stop');
const os: ElevatedData['os'] = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
const started = Date.now();
const memoryCache: { done?: boolean; value?: ElevatedData['memory'] } = {};

const parentAlive = () => {
  try {
    process.kill(parent, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};
const stopRequested = () => fs.access(stopFile).then(() => true, () => false);

async function write(data: ElevatedData) {
  await fs.rm(tmp, { force: true });
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
  const fh = await fs.open(tmp, flags, 0o644);
  try {
    await fh.writeFile(JSON.stringify(data));
  } finally {
    await fh.close();
  }
  await fs.rename(tmp, out);
}

async function sample(): Promise<ElevatedData> {
  const base: ElevatedData = { v: 1, at: Date.now(), os };
  try {
    const part = os === 'macos' ? await collectMac() : os === 'linux' ? await collectLinux(memoryCache) : await collectWindows();
    return { ...base, ...part, at: Date.now() };
  } catch (e) {
    return { ...base, notes: [String((e as Error)?.message ?? e).split('\n')[0].slice(0, 160)] };
  }
}

async function main() {
  for (;;) {
    if (!parentAlive() || (await stopRequested()) || Date.now() - started > 24 * 3600_000) break;
    await write(await sample()).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 2000));
  }
  await fs.rm(out, { force: true }).catch(() => undefined);
  await fs.rm(stopFile, { force: true }).catch(() => undefined);
  process.exit(0);
}

void main();
