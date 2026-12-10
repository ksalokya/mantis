import { valueOf, type OsInfo, type StartupApp } from '@mantis/core';
import { defineBackend, programName } from '@mantis/platform';
import { meta } from '../meta';

export interface StartupRow extends StartupApp {
  /** What it uses right now, when it can be matched to a running process. */
  running?: { cpuPct: number; memBytes: number; count: number };
}

export interface StartupSnapshot {
  os: OsInfo['os'];
  rows: StartupRow[];
  notes: string[];
  totals: { on: number; off: number; running: number; memBytes: number };
  uptimeSec: number;
}

export default defineBackend<StartupSnapshot>({
  meta,
  async snapshot(ctx) {
    const [list, procs, os] = await Promise.all([ctx.platform.startupApps(), ctx.platform.processes(), ctx.platform.osInfo()]);
    const rows: StartupRow[] = list.apps.map((a) => {
      const full = a.path?.toLowerCase();
      const same = procs.filter((p) => (!full ? p.name === a.name || p.name === `${a.name}d` : p.path?.toLowerCase() === full || (!p.path?.match(/[\\/]/) && p.name.toLowerCase() === programName(full))));
      return same.length ? { ...a, running: { count: same.length, cpuPct: same.reduce((x, p) => x + p.cpuPct, 0), memBytes: same.reduce((x, p) => x + p.memBytes, 0) } } : a;
    });
    const on = rows.filter((r) => valueOf(r.enabled) !== false);
    // Two entries can start the same program; its memory is counted once.
    const mem = new Map(on.filter((r) => r.running).map((r) => [(r.path ?? r.name).toLowerCase(), r.running!.memBytes]));
    return {
      os: os.os,
      rows,
      notes: list.notes,
      totals: { on: on.length, off: rows.length - on.length, running: mem.size, memBytes: [...mem.values()].reduce((a, b) => a + b, 0) },
      uptimeSec: os.uptimeSec,
    };
  },
  actions: {
    // Mantis only opens the OS page. Turning an entry on or off stays with the user.
    openSettings: {
      async run(ctx) {
        return (await ctx.desktop.openStartupSettings()) ? { ok: true, message: 'Opened the system settings.' } : { ok: false, message: 'This system has no startup settings page Mantis can open.' };
      },
    },
    reveal: {
      async run(ctx, a: { id: string }) {
        const hit = (await ctx.platform.startupApps()).apps.find((x) => x.id === a?.id);
        // Registry keys and services are not files.
        if (!hit || !/^(\/|[A-Z]:\\)/i.test(hit.location)) return { ok: false, message: 'This entry is not a file.' };
        ctx.revealInFolder(hit.location);
        return { ok: true, message: '' };
      },
    },
  },
});
