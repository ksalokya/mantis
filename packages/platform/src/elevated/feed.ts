/** Reads what the admin helper wrote. Adapters call elevatedData(); undefined means "not available". */
import { readFileSync, statSync } from 'node:fs';
import type { ElevatedData } from '@mantis/core';

let file: string | undefined;
let cache: { read: number; data?: ElevatedData } | undefined;

export const ADMIN_HINT = 'turn on Admin access in Settings';

/** Called by the desktop app when admin access starts (path) or stops (undefined). */
export function setElevatedFile(path: string | undefined) {
  file = path;
  cache = undefined;
}

export function elevatedData(): ElevatedData | undefined {
  if (!file) return undefined;
  if (cache && Date.now() - cache.read < 1000) return cache.data;
  let data: ElevatedData | undefined;
  try {
    if (statSync(file).size < 256 * 1024) {
      const d = JSON.parse(readFileSync(file, 'utf8')) as ElevatedData;
      if (d?.v === 1 && Date.now() - d.at < 15_000) data = d;
    }
  } catch {
    data = undefined;
  }
  cache = { read: Date.now(), data };
  return data;
}
