/**
 * The screen contract. Every screen in /screens/<id> is a small package with:
 *   meta.ts      — id, title, sidebar group and icon (shared by FE and BE)
 *   be/index.ts  — runs in the Electron main process; reads data through the platform layer
 *   fe/index.tsx — runs in the renderer; draws the screen from the backend's snapshot
 *
 * The FE never touches the OS. The BE never touches the DOM.
 */

import type { Level } from './reading';

/** A plain-language health check shown in each screen's checks panel. */
export interface Check {
  id: string;
  level: Level;
  title: string;
  detail: string;
}

export type ScreenGroup = 'monitor' | 'cooling' | 'system' | 'tools';

export type IconName =
  | 'overview' | 'cpu' | 'memory' | 'gpu' | 'processes' | 'storage' | 'network' | 'power'
  | 'thermals' | 'fans' | 'curve' | 'hardware' | 'alert' | 'history' | 'gauge' | 'sparkle'
  | 'overlay' | 'settings' | 'rocket' | 'folder';

export interface ScreenMeta {
  id: string;
  title: string;
  group: ScreenGroup;
  icon: IconName;
  order: number;
  /** How often the renderer asks for a fresh snapshot while the screen is open. 0 = on demand. */
  refreshMs: number;
  /**
   * Shown as a tab inside another screen instead of in the sidebar
   * (e.g. Thermals inside "Hardware & Cooling"). The screen keeps its own FE and BE.
   */
  parent?: string;
  /** Opens in its own small window (the tray mini view) — never listed in the sidebar. */
  popup?: boolean;
  /** Label of this screen's tab when it hosts or sits in a tab group. Defaults to title. */
  tabLabel?: string;
}

export interface ActionSpec {
  /** Shown in the confirmation dialog. Side effects never run without it. */
  confirm?: {
    title: string;
    detail: (args: any) => string;
    okLabel: string;
  };
  /** Needs admin / root. The BE checks and refuses instead of elevating silently. */
  needsAdmin?: boolean;
}

export interface ActionResult {
  ok: boolean;
  message: string;
  /** For changes that can be undone (fan curves), the BE returns a revert handle. */
  revertToken?: string;
  /** Extra result for the screen that asked (e.g. a chat reply, a model list). */
  data?: unknown;
}

export type ActionHandler<Ctx> = (ctx: Ctx, args: any) => Promise<ActionResult>;

export interface ScreenBackend<Ctx, Snapshot = unknown> {
  meta: ScreenMeta;
  snapshot: (ctx: Ctx, params?: Record<string, unknown>) => Promise<Snapshot>;
  actions?: Record<string, ActionSpec & { run: ActionHandler<Ctx> }>;
}

export const SCREEN_GROUP_LABELS: Record<ScreenGroup, string> = {
  monitor: 'Monitor',
  cooling: 'Cooling',
  system: 'System',
  tools: 'Tools',
};
