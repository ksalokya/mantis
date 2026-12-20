import { DEFAULT_SETTINGS, ELEVATED_ADDS, type ElevatedStatus, type FanControlCapability, type OsInfo } from '@mantis/core';
import type { ScreenContext } from '@mantis/platform';
import { defineBackend } from '@mantis/platform';
import { meta } from '../meta';

export type ProviderStatus = 'ok' | 'partial' | 'none' | 'demo';

export interface SettingsSnapshot {
  os: OsInfo;
  adapter: string;
  status: Record<string, { state: ProviderStatus; note: string }>;
  fanControl: FanControlCapability;
  version: string;
  /** Optional admin helper. Undefined where it cannot run (website preview). */
  elevated?: ElevatedStatus & { adds: string[] };
}

function elevatedPart(ctx: ScreenContext, os: OsInfo['os']): SettingsSnapshot['elevated'] {
  const status = ctx.shared.get('elevated:status') as (() => ElevatedStatus) | undefined;
  if (!status) return undefined;
  return { ...status(), adds: ELEVATED_ADDS[os] };
}

let last: SettingsSnapshot | undefined;

export default defineBackend<SettingsSnapshot>({
  meta,
  async snapshot(ctx, params) {
    // The admin-access card polls just its own status; the rest of Settings is read once.
    if (params?.part === 'elevated' && last) return (last = { ...last, elevated: elevatedPart(ctx, last.os.os) });
    const p = ctx.platform;
    const [os, cpu, gpus, temps, fans, power, fanControl, disks] = await Promise.all([p.osInfo(), p.cpu(), p.gpus(), p.temperatures(), p.fans(), p.power(), p.fanControl(), p.disks()]);
    const demo = ctx.demo;
    const s = (ok: boolean, partial: boolean, note: string) => ({ state: (demo ? 'demo' : ok ? 'ok' : partial ? 'partial' : 'none') as ProviderStatus, note: demo ? 'Simulated' : note });
    return (last = {
      os,
      adapter: p.name,
      elevated: elevatedPart(ctx, os.os),
      version: '1.0.0',
      fanControl,
      status: {
        CPU: s(cpu.packageTempC.state === 'ok', true, cpu.packageTempC.state === 'ok' ? 'Load, clocks and temperature' : 'Load and clocks; no temperature'),
        Memory: s(true, true, 'Usage, cache, swap'),
        GPU: s(gpus.some((g) => g.loadPct.state === 'ok'), gpus.length > 0, gpus.length ? gpus.map((g) => g.name).join(', ') : 'No GPU found'),
        Processes: s(true, true, 'Full list'),
        Storage: s(disks.some((d) => d.health.state === 'ok'), disks.length > 0, disks.some((d) => d.health.state === 'ok') ? 'Throughput and health' : 'Throughput; health needs admin'),
        Network: s(true, true, 'Adapters and traffic'),
        Battery: s(power.battery.state === 'ok', power.onAc.state === 'ok', power.battery.state === 'ok' ? 'Battery present' : 'No battery'),
        Temperatures: s(temps.length > 0, false, temps.length ? `${temps.length} sensors` : 'No sensors exposed'),
        Fans: s(fans.length > 0 && fanControl.available, fans.length > 0, fans.length ? `${fans.length} fans · ${fanControl.available ? 'read + write' : 'read-only'}` : 'No fan sensors'),
      },
    });
  },
  actions: {
    elevatedRetry: {
      async run(ctx) {
        const retry = ctx.shared.get('elevated:retry') as (() => Promise<void>) | undefined;
        if (!retry) return { ok: false, message: 'Admin access is only available in the desktop app.' };
        await ctx.updateSettings({ elevated: { enabled: true } });
        await retry();
        return { ok: true, message: 'Asking for your password…' };
      },
    },
    reset: {
      confirm: { title: 'Reset all settings?', detail: () => 'Theme, thresholds, overlay and saved fan profiles go back to their defaults. Your history stays.', okLabel: 'Reset' },
      async run(ctx) {
        await ctx.updateSettings(DEFAULT_SETTINGS);
        return { ok: true, message: 'Settings reset to defaults.' };
      },
    },
  },
});
