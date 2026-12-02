import { DarwinAdapter } from './darwin';
import { DemoAdapter } from './demo';
import { LinuxAdapter } from './linux';
import { coalesce } from './coalesce';
import type { PlatformAdapter } from './types';
import { WindowsAdapter } from './win32';

export type { PlatformAdapter, ProcessOptions } from './types';
export { DemoAdapter } from './demo';
export { RateTracker, asArray, cached, powershellJson, run } from './util';
export * from './parse/routes';
export * from './context';
export { elevatedData, setElevatedFile } from './elevated/feed';
export * from './parse/elevated';
export * from './parse/startup';
export * from './parse/battery-report';
export { programName } from './startup';

/** Picks the adapter for the OS Mantis is running on. */
export function createPlatform(opts: { demo?: boolean } = {}): PlatformAdapter {
  if (opts.demo) return new DemoAdapter();
  switch (process.platform) {
    case 'win32':
      return coalesce(new WindowsAdapter());
    case 'darwin':
      return coalesce(new DarwinAdapter());
    default:
      return coalesce(new LinuxAdapter());
  }
}
