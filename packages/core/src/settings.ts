import type { AlertRule } from './rules';

export type ThemeMode = 'auto' | 'dark' | 'light';
export type InterfaceSize = 'auto' | 100 | 90 | 80;
export type SidebarMode = 'auto' | 'expanded' | 'icons';

export type FanGroup = 'cpu' | 'gpu' | 'chassis';
export type CurvePoint = [tempC: number, dutyPct: number];

export interface FanProfile {
  mode: 'auto' | 'manual' | 'curve';
  preset: 'silent' | 'balanced' | 'performance' | 'custom';
  points: CurvePoint[];
  manualPct: number;
  /** Sensor label (or 'cpu' / 'gpu' / 'board') that drives this group's curve. */
  source: string;
  hysteresisC: number;
}

export interface Thresholds {
  cpuPct: number;
  cpuTempC: number;
  memPct: number;
  gpuTempC: number;
  diskFreePct: number;
  /** Fan below this % of its curve's expected RPM is flagged. */
  fanBelowCurvePct: number;
  batteryHealthPct: number;
}

/** One floating widget. Several can be stacked in the overlay. */
export interface OverlayWidget {
  id: string;
  /** gauge = ring, graph = 60 s line, stat = big number, bars = per-core load, list = top processes, clock = time. */
  kind: 'gauge' | 'graph' | 'stat' | 'bars' | 'list' | 'clock';
  metric: string;
  size: 's' | 'm' | 'l';
  accent: 'cyan' | 'blue' | 'green' | 'orange' | 'purple' | 'red';
}

/** Pixel size of one widget at scale 1 — shared by the preview and the overlay window. */
export const WIDGET_SIZE: Record<OverlayWidget['size'], [number, number]> = { s: [112, 112], m: [196, 112], l: [280, 140] };
export const WIDGET_GAP = 8;

/** Outer size of the overlay window for a set of widgets. */
export function overlaySize(o: Pick<Settings['overlay'], 'widgets' | 'layout' | 'scale'>): { width: number; height: number } {
  const ws = o.widgets.map((w) => WIDGET_SIZE[w.size] ?? WIDGET_SIZE.s);
  if (!ws.length) return { width: 120, height: 60 };
  let w = 0, h = 0;
  if (o.layout === 'row') {
    w = ws.reduce((a, [x]) => a + x, 0) + WIDGET_GAP * (ws.length - 1);
    h = Math.max(...ws.map(([, y]) => y));
  } else if (o.layout === 'column') {
    w = Math.max(...ws.map(([x]) => x));
    h = ws.reduce((a, [, y]) => a + y, 0) + WIDGET_GAP * (ws.length - 1);
  } else {
    // grid: two per row
    for (let i = 0; i < ws.length; i += 2) {
      const pair = ws.slice(i, i + 2);
      w = Math.max(w, pair.reduce((a, [x]) => a + x, 0) + WIDGET_GAP * (pair.length - 1));
      h += Math.max(...pair.map(([, y]) => y)) + (i ? WIDGET_GAP : 0);
    }
  }
  const pad = 8;
  return { width: Math.ceil((w + pad * 2) * o.scale), height: Math.ceil((h + pad * 2) * o.scale) };
}

/** Everything stays on this computer: the built-in rules, or a model the user runs locally (Ollama, LM Studio). */
export type AiProvider = 'builtin' | 'local';

export interface Settings {
  theme: ThemeMode;
  accent: 'cyan' | 'blue' | 'green' | 'orange' | 'purple' | 'system';
  interfaceSize: InterfaceSize;
  sidebar: SidebarMode;
  followHighContrast: boolean;
  refreshMs: number;
  historyDays: number;
  startWithOs: boolean;
  minimizeToTray: boolean;
  notifications: boolean;
  /** The user's own alert rules (Diagnostics › My rules). Checked every 5 s while Mantis runs. */
  alertRules: AlertRule[];
  /** macOS: show CPU and memory as text next to the menu bar icon. */
  menuBarText: boolean;
  /** Clearly labelled simulated readings — off by default. */
  demoTelemetry: boolean;
  showSerials: boolean;
  thresholds: Thresholds;
  overlay: {
    enabled: boolean;
    /** Kept for older saved settings; widgets replace it. */
    metrics: string[];
    opacity: number;
    position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
    compact: boolean;
    widgets: OverlayWidget[];
    layout: 'row' | 'column' | 'grid';
    style: 'glass' | 'dark' | 'light';
    scale: number;
  };
  /** Saved fan profiles. They only take effect after the user applies them and confirms. */
  fanProfiles: Record<FanGroup, FanProfile>;
  /** Optional admin helper for readings the OS hides from normal users. Off until the user turns it on. */
  elevated: { enabled: boolean };
  assistant: {
    enabled: boolean;
    /** Process names are only shared with the assistant after asking. */
    shareProcessNames: 'ask' | 'always' | 'never';
    /** Unset until the user picks one on the AI Assistant screen. An optional server key is kept in the OS key store, not here. */
    provider?: AiProvider;
    model: string;
    /** For local models: an OpenAI-compatible server (Ollama, LM Studio, llama.cpp). */
    baseUrl: string;
  };
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'auto',
  accent: 'cyan',
  interfaceSize: 'auto',
  sidebar: 'icons',
  followHighContrast: true,
  refreshMs: 1000,
  historyDays: 7,
  startWithOs: false,
  minimizeToTray: true,
  notifications: true,
  alertRules: [],
  menuBarText: true,
  demoTelemetry: false,
  showSerials: false,
  thresholds: {
    cpuPct: 90,
    cpuTempC: 90,
    memPct: 90,
    gpuTempC: 83,
    diskFreePct: 10,
    fanBelowCurvePct: 75,
    batteryHealthPct: 70,
  },
  overlay: {
    enabled: false,
    metrics: ['cpu', 'ram', 'gpu', 'cpuTemp', 'gpuTemp', 'down', 'up'],
    opacity: 0.92,
    position: 'top-right',
    compact: false,
    widgets: [
      { id: 'w1', kind: 'gauge', metric: 'cpu', size: 's', accent: 'cyan' },
      { id: 'w2', kind: 'gauge', metric: 'ram', size: 's', accent: 'blue' },
      { id: 'w3', kind: 'graph', metric: 'down', size: 'm', accent: 'green' },
    ],
    layout: 'row',
    style: 'glass',
    scale: 1,
  },
  fanProfiles: {
    cpu: { mode: 'auto', preset: 'balanced', points: [[30, 30], [50, 40], [65, 60], [80, 85], [90, 100]], manualPct: 50, source: 'cpu', hysteresisC: 3 },
    gpu: { mode: 'auto', preset: 'balanced', points: [[30, 30], [50, 40], [65, 60], [80, 85], [90, 100]], manualPct: 50, source: 'gpu', hysteresisC: 3 },
    chassis: { mode: 'auto', preset: 'balanced', points: [[30, 30], [45, 35], [60, 55], [75, 80], [90, 100]], manualPct: 40, source: 'board', hysteresisC: 3 },
  },
  elevated: { enabled: false },
  assistant: {
    enabled: true,
    shareProcessNames: 'ask',
    model: '',
    baseUrl: 'http://localhost:11434/v1',
  },
};
