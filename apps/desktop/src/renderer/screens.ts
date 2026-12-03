/**
 * Every screen front end, in sidebar order. Pages are loaded lazily so the
 * app opens fast. Adding a screen = one entry here and one in main/registry.ts.
 */
import { lazy } from 'react';
import { meta as overviewMeta } from '@mantis/screen-overview/meta';
import { meta as cpuMeta } from '@mantis/screen-cpu/meta';
import { meta as memoryMeta } from '@mantis/screen-memory/meta';
import { meta as gpuMeta } from '@mantis/screen-gpu/meta';
import { meta as processesMeta } from '@mantis/screen-processes/meta';
import { meta as storageMeta } from '@mantis/screen-storage/meta';
import { meta as networkMeta } from '@mantis/screen-network/meta';
import { meta as powerMeta } from '@mantis/screen-power/meta';
import { meta as thermalsMeta } from '@mantis/screen-thermals/meta';
import { meta as fansMeta } from '@mantis/screen-fans/meta';
import { meta as fanControlMeta } from '@mantis/screen-fan-control/meta';
import { meta as hardwareMeta } from '@mantis/screen-hardware/meta';
import { meta as diagnosticsMeta } from '@mantis/screen-diagnostics/meta';
import { meta as historyMeta } from '@mantis/screen-history/meta';
import { meta as benchmarksMeta } from '@mantis/screen-benchmarks/meta';
import { meta as assistantMeta } from '@mantis/screen-assistant/meta';
import { meta as overlayMeta } from '@mantis/screen-overlay/meta';
import { meta as settingsMeta } from '@mantis/screen-settings/meta';
import { meta as explorerMeta } from '@mantis/screen-explorer/meta';
import { meta as startupMeta } from '@mantis/screen-startup/meta';
import { meta as miniMeta } from '@mantis/screen-mini/meta';
import type { ScreenMeta } from '@mantis/core';

export interface ScreenEntry {
  meta: ScreenMeta;
  Page: ReturnType<typeof lazy>;
}

export const SCREENS: ScreenEntry[] = [
  { meta: overviewMeta, Page: lazy(() => import('@mantis/screen-overview/fe')) },
  { meta: cpuMeta, Page: lazy(() => import('@mantis/screen-cpu/fe')) },
  { meta: memoryMeta, Page: lazy(() => import('@mantis/screen-memory/fe')) },
  { meta: gpuMeta, Page: lazy(() => import('@mantis/screen-gpu/fe')) },
  { meta: processesMeta, Page: lazy(() => import('@mantis/screen-processes/fe')) },
  { meta: storageMeta, Page: lazy(() => import('@mantis/screen-storage/fe')) },
  { meta: networkMeta, Page: lazy(() => import('@mantis/screen-network/fe')) },
  { meta: powerMeta, Page: lazy(() => import('@mantis/screen-power/fe')) },
  { meta: thermalsMeta, Page: lazy(() => import('@mantis/screen-thermals/fe')) },
  { meta: fansMeta, Page: lazy(() => import('@mantis/screen-fans/fe')) },
  { meta: fanControlMeta, Page: lazy(() => import('@mantis/screen-fan-control/fe')) },
  { meta: hardwareMeta, Page: lazy(() => import('@mantis/screen-hardware/fe')) },
  { meta: diagnosticsMeta, Page: lazy(() => import('@mantis/screen-diagnostics/fe')) },
  { meta: historyMeta, Page: lazy(() => import('@mantis/screen-history/fe')) },
  { meta: benchmarksMeta, Page: lazy(() => import('@mantis/screen-benchmarks/fe')) },
  { meta: assistantMeta, Page: lazy(() => import('@mantis/screen-assistant/fe')) },
  { meta: overlayMeta, Page: lazy(() => import('@mantis/screen-overlay/fe')) },
  { meta: settingsMeta, Page: lazy(() => import('@mantis/screen-settings/fe')) },
  { meta: explorerMeta, Page: lazy(() => import('@mantis/screen-explorer/fe')) },
  { meta: startupMeta, Page: lazy(() => import('@mantis/screen-startup/fe')) },
  { meta: miniMeta, Page: lazy(() => import('@mantis/screen-mini/fe')) },
  // screens:fe
].sort((a: ScreenEntry, b: ScreenEntry) => a.meta.order - b.meta.order);
