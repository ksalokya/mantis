import { existsSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { byVolumeRank, valueOf } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';
import { find, fullPath, newStats, scan, type Node, type ScanStats } from './scan';

export interface ExplorerItem {
  name: string;
  size: number;
  files: number;
  dir: boolean;
}

export interface ExplorerSnapshot {
  state: 'idle' | 'scanning' | 'done' | 'error';
  error?: string;
  root?: string;
  startedAt?: number;
  finishedAt?: number;
  stats: ScanStats;
  /** Places the user can start from. */
  places: { label: string; path: string; usedBytes?: number; totalBytes?: number }[];
  /** The folder being looked at. */
  view?: { path: string[]; size: number; files: number; items: ExplorerItem[]; rest?: { size: number; count: number } };
  os: NodeJS.Platform;
}

interface Run {
  id: number;
  state: ExplorerSnapshot['state'];
  root: string;
  startedAt: number;
  finishedAt?: number;
  stats: ScanStats;
  tree?: Node;
  error?: string;
  stop: () => void;
}

let run: Run | undefined;
let seq = 0;

function start(root: string) {
  run?.stop();
  const r: Run = { id: ++seq, state: 'scanning', root, startedAt: Date.now(), stats: newStats(), stop: () => undefined };
  run = r;
  const done = (tree?: Node, error?: string) => {
    if (r.state !== 'scanning') return;
    r.finishedAt = Date.now();
    r.tree = tree;
    r.error = error;
    r.state = error ? 'error' : 'done';
  };
  // __dirname exists in the built app only.
  const file = typeof __dirname === 'undefined' ? '' : join(__dirname, 'explorer-worker.js');
  if (file && existsSync(file)) {
    const w = new Worker(file, { workerData: { root } });
    r.stop = () => void w.terminate();
    w.on('message', (m: { stats: ScanStats; tree?: Node; error?: string }) => {
      r.stats = m.stats;
      if (m.tree || m.error) done(m.tree, m.error);
    });
    w.on('error', (e: Error) => done(undefined, e.message));
  } else {
    // No built worker (scripts, tests): same code, same thread.
    let stopped = false;
    r.stop = () => (stopped = true);
    scan(root, r.stats, () => stopped).then((t) => done(t), (e) => done(undefined, (e as Error).message));
  }
}

const isPath = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');

/** Home, then each drive once. */
async function placesOf(ctx: ScreenContext): Promise<ExplorerSnapshot['places']> {
  const places: ExplorerSnapshot['places'] = [{ label: 'Home folder', path: os.homedir() }];
  const seen = new Set<string>();
  for (const d of byVolumeRank(await ctx.platform.disks())) {
    // Volumes that share one pool of space (macOS) are offered once.
    if (!d.mount || seen.has(d.spaceId ?? d.id) || places.length > 6) continue;
    seen.add(d.spaceId ?? d.id);
    const total = valueOf(d.totalBytes), free = valueOf(d.freeBytes);
    places.push({ label: d.name, path: /^[A-Z]:$/i.test(d.mount) ? `${d.mount}\\` : d.mount, usedBytes: total !== undefined && free !== undefined ? total - free : undefined, totalBytes: total });
  }
  return places;
}

export default defineBackend<ExplorerSnapshot>({
  meta,
  async snapshot(ctx, params) {
    const places = await placesOf(ctx);
    const path = isPath(params?.path) ? params!.path as string[] : [];
    const node = run?.tree ? find(run.tree, path) : undefined;
    return {
      state: run?.state ?? 'idle',
      error: run?.error,
      root: run?.root,
      startedAt: run?.startedAt,
      finishedAt: run?.finishedAt,
      stats: run?.stats ?? newStats(),
      places,
      os: process.platform,
      view: node && { path, size: node.size, files: node.files, rest: node.rest, items: node.kids!.map(({ name, size, files, dir }) => ({ name, size, files, dir })) },
    };
  },
  actions: {
    scan: {
      async run(ctx, a: { path: string }) {
        // Only the places offered on the screen can be scanned.
        if (!(await placesOf(ctx)).some((p) => p.path === a?.path)) return { ok: false, message: 'Pick one of the listed places.' };
        start(a.path);
        return { ok: true, message: '' };
      },
    },
    stop: {
      async run() {
        if (run?.state === 'scanning') {
          run.stop();
          run = undefined;
        }
        return { ok: true, message: 'Scan stopped.' };
      },
    },
    clear: {
      async run() {
        run?.stop();
        run = undefined;
        return { ok: true, message: '' };
      },
    },
    reveal: {
      async run(ctx, a: { path: string[] }) {
        if (!run?.tree || !isPath(a?.path) || !a.path.length) return { ok: false, message: 'Nothing selected.' };
        const parent = find(run.tree, a.path.slice(0, -1));
        const last = a.path[a.path.length - 1];
        if (!parent?.kids?.some((k) => k.name === last)) return { ok: false, message: 'That item is not in this scan.' };
        ctx.revealInFolder(fullPath(run.root, a.path));
        return { ok: true, message: '' };
      },
    },
  },
});
