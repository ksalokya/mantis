import type { ActionSpec, ActionResult, BatteryDay, HistorySample, ScreenBackend, ScreenMeta, Settings } from '@mantis/core';
import type { PlatformAdapter } from './types';

export type { HistorySample } from '@mantis/core';

export interface HistoryStore {
  /** Averages into at most maxPoints (default 600). Pass Infinity for every sample. */
  query(metrics: string[], fromMs: number, toMs: number, maxPoints?: number): Promise<HistorySample[]>;
  mark(event: string): void;
  sizeBytes(): Promise<number>;
  /** One battery reading per day, oldest first. Not deleted with the rest of the history. */
  battery(): Promise<BatteryDay[]>;
}

/** Things only the desktop shell can do. Kept apart so scripts and previews can stub them in one place. */
export interface DesktopApi {
  notify(title: string, body: string): boolean;
  /** Shows the main window, optionally on one screen. */
  openMain(screenId?: string): void;
  /** Asks where to save, then prints the HTML to a PDF. Undefined when cancelled. */
  savePdf(defaultName: string, html: string): Promise<string | undefined>;
  /** Opens the OS page where the user can change startup apps. */
  openStartupSettings(): Promise<boolean>;
}

/** Does nothing — for scripts, tests and previews. */
export const NO_DESKTOP: DesktopApi = { notify: () => false, openMain: () => undefined, savePdf: async () => undefined, openStartupSettings: async () => false };

/** Everything a screen backend may use. Screens never import Electron directly. */
export interface ScreenContext {
  platform: PlatformAdapter;
  demo: boolean;
  settings(): Settings;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
  history: HistoryStore;
  revealInFolder(path: string): void;
  copyText(text: string): void;
  saveFile(defaultName: string, content: string): Promise<string | undefined>;
  toggleOverlay(): Promise<boolean>;
  desktop: DesktopApi;
  /** Secrets (API keys) encrypted with the OS key store. The renderer never reads them back. */
  secrets: {
    get(name: string): Promise<string | undefined>;
    set(name: string, value: string | undefined): Promise<void>;
    has(name: string): Promise<boolean>;
  };
  /** Shared state between screens, e.g. diagnostics reads fan-control's active curve. */
  shared: Map<string, unknown>;
}

export type Backend<S = unknown> = ScreenBackend<ScreenContext, S>;

export function defineBackend<S>(b: {
  meta: ScreenMeta;
  snapshot: (ctx: ScreenContext, params?: Record<string, unknown>) => Promise<S>;
  actions?: Record<string, ActionSpec & { run: (ctx: ScreenContext, args: any) => Promise<ActionResult> }>;
}): Backend<S> {
  return b;
}
