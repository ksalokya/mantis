/**
 * Shares readings between callers.
 *
 * Several things ask for the same reading in the same second: the open screen, the overlay,
 * the 5-second history sampler and the alert check. Each one used to run its own tools
 * (ps, ioreg, PowerShell…). Wrapped, a reading taken less than `ttlMs` ago — or still being
 * taken — is handed to every caller, so the computer does the work once.
 */
import type { PlatformAdapter, ProcessOptions } from './types';

const READS = ['osInfo', 'cpu', 'memory', 'gpus', 'disks', 'network', 'power', 'temperatures', 'fans', 'fanControl', 'hardware'] as const;

export function coalesce(inner: PlatformAdapter, ttlMs = 800): PlatformAdapter {
  const memo = new Map<string, { at: number; p: Promise<unknown> }>();
  const share = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.p as Promise<T>;
    const p = fn();
    memo.set(key, { at: Date.now(), p });
    p.catch(() => memo.delete(key));
    return p;
  };
  // Callers sort and filter lists in place, so each gets its own copy of the array.
  const copy = <T>(v: T): T => (Array.isArray(v) ? ([...v] as T) : v);

  const wrapped: Record<string, unknown> = {};
  for (const m of READS) {
    const fn = (inner as unknown as Record<string, (() => Promise<unknown>) | undefined>)[m];
    if (typeof fn === 'function') wrapped[m] = () => share(m, () => fn.call(inner)).then(copy);
  }
  wrapped.processes = (opts: ProcessOptions = {}) => {
    // A detailed list also answers a light request.
    const d = memo.get('processes:detail');
    if (!opts.detail && d && Date.now() - d.at < ttlMs) return (d.p as Promise<never>).then(copy);
    return share(`processes:${opts.detail ? 'detail' : 'light'}`, () => inner.processes(opts)).then(copy);
  };
  // Everything else (fan control, name) goes straight to the real adapter.
  const out = new Proxy(inner, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && prop in wrapped) return wrapped[prop];
      const v = Reflect.get(target, prop, receiver);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return out;
}
