import { valueOf, type ActionResult, type ProcessInfo } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';

export interface ProcessesSnapshot {
  processes: ProcessInfo[];
  totals: { count: number; threads?: number; handles?: number };
  self: number;
}

type Args = { pid: number; name: string };
type Priority = 'low' | 'below' | 'normal' | 'above' | 'high';

async function guard(ctx: ScreenContext, pid: number): Promise<ProcessInfo | ActionResult> {
  const p = (await ctx.platform.processes()).find((x) => x.pid === pid);
  if (!p) return { ok: false, message: 'That process has already exited.' };
  if (p.protected) return { ok: false, message: `${p.name} belongs to the system or another user. Mantis does not elevate itself — use an administrator tool if you really need to change it.` };
  if (pid === process.pid) return { ok: false, message: 'That is Mantis itself.' };
  return p;
}

const isResult = (x: ProcessInfo | ActionResult): x is ActionResult => 'ok' in x;

export default defineBackend<ProcessesSnapshot>({
  meta,
  async snapshot(ctx) {
    const processes = await ctx.platform.processes({ detail: true });
    const sum = (f: (p: ProcessInfo) => number | undefined) => {
      const vals = processes.map(f).filter((x): x is number => x !== undefined);
      return vals.length ? vals.reduce((a, b) => a + b, 0) : undefined;
    };
    return {
      processes,
      totals: { count: processes.length, threads: sum((p) => valueOf(p.threads)), handles: sum((p) => valueOf(p.handles)) },
      self: process.pid,
    };
  },
  actions: {
    end: {
      confirm: { title: 'End this process?', detail: (a: Args) => `${a.name} (PID ${a.pid}) will be asked to close. Unsaved work in it may be lost.`, okLabel: 'End process' },
      async run(ctx, a: Args) {
        const p = await guard(ctx, a.pid);
        if (isResult(p)) return p;
        await ctx.platform.endProcess(a.pid, false);
        return { ok: true, message: `Asked ${a.name} to close.` };
      },
    },
    forceEnd: {
      confirm: { title: 'Force end this process?', detail: (a: Args) => `${a.name} (PID ${a.pid}) will be stopped immediately. Anything unsaved in it is lost.`, okLabel: 'Force end' },
      async run(ctx, a: Args) {
        const p = await guard(ctx, a.pid);
        if (isResult(p)) return p;
        await ctx.platform.endProcess(a.pid, true);
        return { ok: true, message: `${a.name} was stopped.` };
      },
    },
    suspend: {
      confirm: { title: 'Pause this process?', detail: (a: Args & { suspend: boolean }) => (a.suspend ? `${a.name} will stop running until you resume it.` : `${a.name} will continue running.`), okLabel: 'Continue' },
      async run(ctx, a: Args & { suspend: boolean }) {
        const p = await guard(ctx, a.pid);
        if (isResult(p)) return p;
        await ctx.platform.suspendProcess(a.pid, a.suspend);
        return { ok: true, message: a.suspend ? `${a.name} is paused.` : `${a.name} resumed.` };
      },
    },
    resume: {
      // Resuming a paused process is the safe direction, so it does not ask.
      async run(ctx, a: Args) {
        const p = await guard(ctx, a.pid);
        if (isResult(p)) return p;
        await ctx.platform.suspendProcess(a.pid, false);
        return { ok: true, message: `${a.name} resumed.` };
      },
    },
    priority: {
      confirm: { title: 'Change priority?', detail: (a: Args & { priority: Priority }) => `${a.name} will run at ${a.priority} priority until it restarts.`, okLabel: 'Change' },
      async run(ctx, a: Args & { priority: Priority }) {
        const p = await guard(ctx, a.pid);
        if (isResult(p)) return p;
        await ctx.platform.setPriority(a.pid, a.priority);
        return { ok: true, message: `${a.name} now runs at ${a.priority} priority.` };
      },
    },
    reveal: {
      async run(ctx, a: { path?: string }) {
        if (!a.path) return { ok: false, message: 'This process has no readable file location.' };
        ctx.revealInFolder(a.path);
        return { ok: true, message: 'Opened its folder.' };
      },
    },
    copy: {
      async run(ctx, a: { text: string }) {
        ctx.copyText(a.text);
        return { ok: true, message: 'Details copied.' };
      },
    },
  },
});
