/** Adds up folder sizes. Reads names and sizes only — never file contents, and never changes anything. */
import { promises as fs, type Dirent } from 'node:fs';
import { join, resolve, sep } from 'node:path';

export interface Node {
  name: string;
  size: number;
  files: number;
  dir: boolean;
  /** Biggest first. Small items are folded into `rest`. */
  kids?: Node[];
  rest?: { size: number; count: number };
}

export interface ScanStats {
  files: number;
  folders: number;
  bytes: number;
  denied: number;
  current: string;
}

export const newStats = (): ScanStats => ({ files: 0, folders: 0, bytes: 0, denied: 0, current: '' });

/** Items under 1 MB are not listed one by one; a folder keeps at most this many. */
const MIN_LISTED = 1024 * 1024;
const MAX_KIDS = 200;

/** Folders that repeat other folders or are not real files. */
function skipSet(root: string): Set<string> {
  if (process.platform === 'win32') return new Set();
  // On macOS "/" already shows the Data volume through links; /System/Volumes would count it twice.
  return new Set(['/proc', '/sys', '/dev', '/run', '/System/Volumes', '/Volumes', '/net', '/home/.snapshots'].filter((p) => p !== root));
}

export async function scan(rootPath: string, stats: ScanStats, stopped: () => boolean): Promise<Node> {
  const root = resolve(rootPath);
  const skip = skipSet(root);
  const devs = new Set([(await fs.lstat(root)).dev]);
  // macOS splits the main disk into a system and a data volume that look like one.
  if (process.platform === 'darwin' && root === '/') await fs.lstat('/System/Volumes/Data').then((s) => devs.add(s.dev), () => undefined);
  const links = new Set<string>();
  let active = 0;
  const waiting: (() => void)[] = [];
  // At most 16 folders are read at once, so the scan does not flood the disk.
  const slot = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= 16) await new Promise<void>((r) => waiting.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };

  const walk = async (path: string, name: string): Promise<Node> => {
    const node: Node = { name, size: 0, files: 0, dir: true, kids: [] };
    if (stopped()) return node;
    stats.folders++;
    stats.current = path;
    const subs: string[] = [];
    await slot(async () => {
      let items: Dirent[];
      try {
        items = await fs.readdir(path, { withFileTypes: true });
      } catch {
        stats.denied++;
        return;
      }
      for (const it of items) {
        if (stopped()) return;
        const p = join(path, it.name);
        if (it.isDirectory()) {
          if (!skip.has(p)) subs.push(it.name);
        } else if (it.isFile()) {
          const st = await fs.lstat(p).catch(() => undefined);
          if (!st) continue;
          // One file with several names (hard links) takes space once.
          if (st.nlink > 1) {
            const k = `${st.dev}:${st.ino}`;
            if (links.has(k)) continue;
            links.add(k);
          }
          // Space on disk, not the nominal size: cloud-only and sparse files take less than they say.
          const size = process.platform === 'win32' || st.blocks === undefined ? st.size : st.blocks * 512;
          node.size += size;
          node.files++;
          stats.files++;
          stats.bytes += size;
          keep(node, { name: it.name, size, files: 1, dir: false });
        }
      }
    });
    const kids = await Promise.all(subs.map(async (n) => {
      const p = join(path, n);
      const st = await fs.lstat(p).catch(() => undefined);
      // Stay on this drive: other mounted drives and network folders are their own scan.
      if (!st || (process.platform !== 'win32' && !devs.has(st.dev))) return undefined;
      return walk(p, n);
    }));
    for (const k of kids) {
      if (!k) continue;
      node.size += k.size;
      node.files += k.files;
      keep(node, k);
    }
    node.kids!.sort((a, b) => b.size - a.size);
    for (const x of node.kids!.splice(MAX_KIDS)) fold(node, x);
    return node;
  };
  const fold = (n: Node, k: Node) => {
    if (!k.size) return;
    n.rest = { size: (n.rest?.size ?? 0) + k.size, count: (n.rest?.count ?? 0) + 1 };
  };
  const keep = (n: Node, k: Node) => (k.size >= MIN_LISTED ? n.kids!.push(k) : fold(n, k));

  return walk(root, root);
}

/** Follows folder names down the tree. Undefined when any part is not in the scan. */
export function find(tree: Node, path: string[]): Node | undefined {
  let n: Node | undefined = tree;
  for (const p of path) n = n?.kids?.find((k) => k.name === p && k.dir);
  return n;
}

export const fullPath = (root: string, path: string[]) => (root.endsWith(sep) ? root : root + sep) + path.join(sep);
