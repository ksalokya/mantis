import type { OverlayWidget, ScreenMeta } from '@mantis/core';

export const meta: ScreenMeta = { id: 'overlay', title: 'Floating Overlay', group: 'tools', icon: 'overlay', order: 32, refreshMs: 1000, parent: 'settings', tabLabel: 'Overlay widgets' };

/** Kept for older saved settings. */
export const OVERLAY_METRICS: { id: string; label: string }[] = [
  { id: 'cpu', label: 'CPU' }, { id: 'ram', label: 'RAM' }, { id: 'gpu', label: 'GPU' }, { id: 'cpuTemp', label: 'CPU temp' },
  { id: 'gpuTemp', label: 'GPU temp' }, { id: 'down', label: 'Down' }, { id: 'up', label: 'Up' },
];

export interface WidgetMetric {
  id: string;
  label: string;
  /** Which widget styles make sense for this reading. */
  kinds: OverlayWidget['kind'][];
  /** Range for gauges (percent 0–100, temperatures 0–110). */
  max?: number;
}

export const WIDGET_METRICS: WidgetMetric[] = [
  { id: 'cpu', label: 'CPU load', kinds: ['gauge', 'graph', 'stat'], max: 100 },
  { id: 'cores', label: 'CPU cores', kinds: ['bars'] },
  { id: 'ram', label: 'Memory', kinds: ['gauge', 'graph', 'stat'], max: 100 },
  { id: 'gpu', label: 'GPU load', kinds: ['gauge', 'graph', 'stat'], max: 100 },
  { id: 'cpuTemp', label: 'CPU temperature', kinds: ['gauge', 'graph', 'stat'], max: 110 },
  { id: 'gpuTemp', label: 'GPU temperature', kinds: ['gauge', 'graph', 'stat'], max: 110 },
  { id: 'down', label: 'Download', kinds: ['graph', 'stat'] },
  { id: 'up', label: 'Upload', kinds: ['graph', 'stat'] },
  { id: 'disk', label: 'Disk activity', kinds: ['graph', 'stat'] },
  { id: 'battery', label: 'Battery', kinds: ['gauge', 'stat'], max: 100 },
  { id: 'power', label: 'Power draw', kinds: ['graph', 'stat'] },
  { id: 'top', label: 'Top processes', kinds: ['list'] },
  { id: 'clock', label: 'Clock', kinds: ['clock'] },
];

export const KIND_LABEL: Record<OverlayWidget['kind'], string> = { gauge: 'Ring', graph: 'Graph', stat: 'Number', bars: 'Bars', list: 'List', clock: 'Clock' };
