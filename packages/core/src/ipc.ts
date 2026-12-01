/**
 * IPC contract between the main process (BE) and the renderer (FE).
 * The preload script exposes exactly these calls as window.mantis — nothing else.
 */
import type { ActionResult } from './screen';
import type { OsInfo } from './hardware';
import type { Settings } from './settings';

export const IPC = {
  snapshot: 'mantis:snapshot',
  action: 'mantis:action',
  osInfo: 'mantis:os-info',
  settingsGet: 'mantis:settings:get',
  settingsSet: 'mantis:settings:set',
  settingsChanged: 'mantis:settings:changed',
  appearanceChanged: 'mantis:appearance:changed',
  overlayToggle: 'mantis:overlay:toggle',
  openExternal: 'mantis:open-external',
} as const;

export interface MantisBridge {
  snapshot<T>(screenId: string, params?: Record<string, unknown>): Promise<T>;
  /** Runs a side-effecting action. Main shows its own native confirmation dialog first. */
  action(screenId: string, action: string, args?: unknown): Promise<ActionResult>;
  osInfo(): Promise<OsInfo>;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<Settings>;
  onSettingsChanged(cb: (s: Settings) => void): () => void;
  onAppearanceChanged(cb: (appearance: 'dark' | 'light') => void): () => void;
  toggleOverlay(): Promise<boolean>;
  openExternal(url: string): Promise<void>;
}

declare global {
  interface Window {
    mantis: MantisBridge;
  }
}
