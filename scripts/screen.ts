/**
 * Runs one screen's backend outside Electron and prints its snapshot.
 *   pnpm screen cpu
 *   pnpm screen fans --demo
 */
import { DEFAULT_SETTINGS, type Settings } from '../packages/core/src/index';
import { NO_DESKTOP, createPlatform, type HistoryStore, type ScreenContext } from '../packages/platform/src/index';

const id = process.argv[2];
const demo = process.argv.includes('--demo');
if (!id) {
  console.error('Usage: pnpm screen <screen-id> [--demo]');
  process.exit(1);
}

let settings: Settings = { ...DEFAULT_SETTINGS, demoTelemetry: demo };
const history: HistoryStore = { query: async () => [], mark: () => undefined, sizeBytes: async () => 0, battery: async () => [] };
const ctx: ScreenContext = {
  platform: createPlatform({ demo }),
  demo,
  settings: () => settings,
  updateSettings: async (p) => (settings = { ...settings, ...p }),
  history,
  revealInFolder: () => undefined,
  copyText: () => undefined,
  saveFile: async () => undefined,
  toggleOverlay: async () => false,
  desktop: NO_DESKTOP,
  secrets: (() => { const m = new Map<string, string>(); return { get: async (k: string) => m.get(k), set: async (k: string, v?: string) => void (v ? m.set(k, v) : m.delete(k)), has: async (k: string) => m.has(k) }; })(), shared: new Map(),
};

async function main() {
  const mod = await import(`../screens/${id}/be/index.ts`);
  const backend = mod.default;
  await backend.snapshot(ctx); // first call primes rate counters
  await new Promise((r) => setTimeout(r, 1100));
  const snap = await backend.snapshot(ctx);
  console.log(JSON.stringify(snap, null, 1).slice(0, Number(process.env.MAX ?? 4000)));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
