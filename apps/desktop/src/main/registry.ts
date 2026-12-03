/**
 * Every screen backend, registered by id. Adding a screen = one import line here
 * and one in src/renderer/screens.ts.
 */
import overviewBackend from '@mantis/screen-overview/be';
import cpuBackend from '@mantis/screen-cpu/be';
import memoryBackend from '@mantis/screen-memory/be';
import gpuBackend from '@mantis/screen-gpu/be';
import processesBackend from '@mantis/screen-processes/be';
import storageBackend from '@mantis/screen-storage/be';
import networkBackend from '@mantis/screen-network/be';
import powerBackend from '@mantis/screen-power/be';
import thermalsBackend from '@mantis/screen-thermals/be';
import fansBackend from '@mantis/screen-fans/be';
import fanControlBackend from '@mantis/screen-fan-control/be';
import hardwareBackend from '@mantis/screen-hardware/be';
import diagnosticsBackend from '@mantis/screen-diagnostics/be';
import historyBackend from '@mantis/screen-history/be';
import benchmarksBackend from '@mantis/screen-benchmarks/be';
import assistantBackend from '@mantis/screen-assistant/be';
import overlayBackend from '@mantis/screen-overlay/be';
import settingsBackend from '@mantis/screen-settings/be';
import explorerBackend from '@mantis/screen-explorer/be';
import startupBackend from '@mantis/screen-startup/be';
import miniBackend from '@mantis/screen-mini/be';
import type { Backend } from '@mantis/platform';

export const BACKENDS: Backend<any>[] = [
  overviewBackend,
  cpuBackend,
  memoryBackend,
  gpuBackend,
  processesBackend,
  storageBackend,
  networkBackend,
  powerBackend,
  thermalsBackend,
  fansBackend,
  fanControlBackend,
  hardwareBackend,
  diagnosticsBackend,
  historyBackend,
  benchmarksBackend,
  assistantBackend,
  overlayBackend,
  settingsBackend,
  explorerBackend,
  startupBackend,
  miniBackend,
  // screens:be
];

export const backendById = new Map(BACKENDS.map((b) => [b.meta.id, b]));
