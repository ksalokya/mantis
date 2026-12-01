/**
 * A Reading is how every metric travels through Mantis.
 *
 * Mantis never invents a number. A sensor value is one of:
 *  - ok:          a real measurement (0 is a real value, e.g. a fan in zero-RPM mode)
 *  - unavailable: the sensor exists but did not answer this time (timeout, needs admin, driver missing)
 *  - unsupported: this machine / OS has no way to read it
 *
 * The UI shows "—" for unavailable and unsupported, never 0.
 */
/** 'admin' = read by the optional admin helper (see elevated.ts). */
export type Source = 'hardware' | 'os' | 'vendor' | 'admin' | 'demo';

export type Reading<T> =
  | { state: 'ok'; value: T; source: Source; at: number }
  | { state: 'unavailable'; reason: string }
  | { state: 'unsupported'; reason: string };

export const ok = <T>(value: T, source: Source = 'os'): Reading<T> => ({
  state: 'ok',
  value,
  source,
  at: Date.now(),
});

export const unavailable = <T = never>(reason: string): Reading<T> => ({ state: 'unavailable', reason });
export const unsupported = <T = never>(reason: string): Reading<T> => ({ state: 'unsupported', reason });

export const isOk = <T>(r: Reading<T> | undefined): r is Extract<Reading<T>, { state: 'ok' }> =>
  !!r && r.state === 'ok';

/** Value or undefined — never a made-up default. */
export const valueOf = <T>(r: Reading<T> | undefined): T | undefined => (isOk(r) ? r.value : undefined);

export const mapReading = <T, U>(r: Reading<T>, fn: (v: T) => U): Reading<U> =>
  r.state === 'ok' ? { ...r, value: fn(r.value) } : r;

/** Health used for colors across the app: blue normal, orange busy, red critical. */
export type Level = 'normal' | 'healthy' | 'busy' | 'warning' | 'critical' | 'idle' | 'none';

export const levelFor = (value: number | undefined, warn: number, crit: number): Level => {
  if (value === undefined) return 'none';
  if (value >= crit) return 'critical';
  if (value >= warn) return 'busy';
  return 'normal';
};
