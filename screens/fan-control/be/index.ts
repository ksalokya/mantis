import { valueOf, type FanControlCapability, type FanGroup, type FanProfile, type FanSensor, primaryGpu } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';
import { GROUP_LABEL, dutyAt, normalize } from '../curve';

export interface GroupState {
  group: FanGroup;
  fans: (FanSensor & { writable: boolean })[];
  profile: FanProfile;
  /** What Mantis is doing to this group right now. */
  active: { mode: 'firmware' | 'manual' | 'curve'; dutyPct?: number; sourceC?: number; since?: number };
  sources: { id: string; label: string; tempC?: number }[];
}

export interface FanControlSnapshot {
  control: FanControlCapability;
  groups: GroupState[];
}

const groupOf = (f: FanSensor): FanGroup | undefined => (f.type === 'cpu' ? 'cpu' : f.type === 'gpu' ? 'gpu' : f.type === 'chassis' || f.type === 'aio' ? 'chassis' : undefined); // pumps are never curve-controlled

/** Live control state, owned by the main process. */
const running = new Map<FanGroup, { profile: FanProfile; since: number; lastDuty?: number; lastTemp?: number }>();
let loop: ReturnType<typeof setInterval> | undefined;
/**
 * The context of the hardware Mantis is driving. The loop always writes through this one, so switching
 * to demo data cannot send a demo setting to the real fans, and the real fans can still be handed back.
 */
let owner: ScreenContext | undefined;
/** Unconfirmed settings go back to firmware unless the user presses Keep. Kept here so closing the window cannot skip it. */
const rollback = new Map<FanGroup, ReturnType<typeof setTimeout>>();
/** The dialog counts down 15 s and reverts itself; this is the backstop if the window is gone. */
const ROLLBACK_MS = 16_000;

const errText = (e: unknown) => (e instanceof Error ? e.message.split('\n')[0] : String(e));

async function sources(ctx: ScreenContext) {
  const [temps, gpus, cpu] = await Promise.all([ctx.platform.temperatures(), ctx.platform.gpus(), ctx.platform.cpu()]);
  const list = [
    { id: 'cpu', label: 'CPU package', tempC: valueOf(cpu.packageTempC) },
    { id: 'gpu', label: 'GPU core', tempC: primaryGpu(gpus) ? valueOf(primaryGpu(gpus)!.tempC) : undefined },
    { id: 'gpu-hot', label: 'GPU hotspot', tempC: primaryGpu(gpus) ? valueOf(primaryGpu(gpus)!.hotspotC) : undefined },
    { id: 'board', label: 'Motherboard', tempC: temps.filter((t) => t.group === 'board').map((t) => valueOf(t.tempC)).find((x) => x !== undefined) },
    ...temps.map((t) => ({ id: t.id, label: t.label, tempC: valueOf(t.tempC) })),
  ];
  return list.filter((s, i) => list.findIndex((x) => x.id === s.id) === i);
}

function touched(ctx: ScreenContext): Set<string> {
  let s = ctx.shared.get('fan-control:touched') as Set<string> | undefined;
  if (!s) ctx.shared.set('fan-control:touched', (s = new Set()));
  return s;
}

function stopLoop() {
  if (loop) clearInterval(loop);
  loop = undefined;
}

function clearRollback(group: FanGroup) {
  clearTimeout(rollback.get(group));
  rollback.delete(group);
}

const failedText = (failed: string[]) => (failed.length ? ` Could not hand back ${failed.join(', ')}: Mantis tries again when it quits.` : '');

/**
 * Stops driving a group and hands its fans back to firmware. Returns the fans whose hand-back failed;
 * those stay tracked so quitting tries again.
 */
async function release(ctx: ScreenContext, group: FanGroup): Promise<string[]> {
  running.delete(group);
  clearRollback(group);
  if (!running.size) stopLoop();
  const failed: string[] = [];
  const fans = await ctx.platform.fans();
  for (const f of fans.filter((x) => groupOf(x) === group)) {
    if (!touched(ctx).has(f.id)) continue;
    try {
      await ctx.platform.restoreFanAuto(f.id);
      touched(ctx).delete(f.id);
    } catch {
      failed.push(f.label || f.id);
    }
  }
  return failed;
}

/** Hands every fan Mantis touched back to firmware: before switching data source, and on quit. Returns the fans that failed. */
async function releaseAll(): Promise<string[]> {
  stopLoop();
  for (const g of [...rollback.keys()]) clearRollback(g);
  running.clear();
  const ctx = owner;
  if (!ctx) return [];
  const failed: string[] = [];
  for (const id of [...touched(ctx)]) {
    try {
      await ctx.platform.restoreFanAuto(id);
      touched(ctx).delete(id);
    } catch {
      failed.push(id);
    }
  }
  if (!failed.length) owner = undefined;
  return failed;
}

/** One control step for one group. Missing sensor → hand back to firmware. At or above failsafe → 100%. Never below the minimum. Throws if a write fails. */
async function step(ctx: ScreenContext, group: FanGroup, st: NonNullable<ReturnType<typeof running.get>>, cap: FanControlCapability, fans: FanSensor[], src: Awaited<ReturnType<typeof sources>>) {
  const ids = fans.filter((f) => groupOf(f) === group && cap.writableFans.includes(f.id)).map((f) => f.id);
  const temp = src.find((s) => s.id === st.profile.source)?.tempC;
  // Without a reading the failsafe cannot work, in manual mode as much as on a curve.
  if (temp === undefined) {
    const failed = await release(ctx, group);
    ctx.history.mark(`${GROUP_LABEL[group]} fans returned to firmware: ${st.profile.mode === 'manual' ? 'failsafe' : 'curve'} sensor stopped reporting.${failedText(failed)}`);
    return;
  }
  let duty: number;
  if (st.profile.mode === 'manual') {
    duty = st.profile.manualPct;
  } else {
    // Hysteresis: only lower the fans once the temperature has dropped by hysteresisC.
    const target = dutyAt(st.profile.points, temp);
    const holdHigh = st.lastDuty !== undefined && target < st.lastDuty && st.lastTemp !== undefined && st.lastTemp - temp < st.profile.hysteresisC;
    duty = holdHigh ? st.lastDuty! : target;
    if (!holdHigh) st.lastTemp = temp;
  }
  if (temp >= cap.failsafeC) duty = 100; // failsafe covers manual mode too
  duty = Math.max(cap.minDutyPct, Math.min(100, duty));
  st.lastDuty = duty;
  for (const id of ids) {
    touched(ctx).add(id); // before the write, so a half-done write is still handed back
    await ctx.platform.setFanDuty(id, duty);
  }
}

/** One control step for every group. A group whose write fails goes back to firmware. */
async function tick(ctx: ScreenContext) {
  const [cap, fans, src] = await Promise.all([ctx.platform.fanControl(), ctx.platform.fans(), sources(ctx)]);
  for (const [group, st] of running) {
    try {
      await step(ctx, group, st, cap, fans, src);
    } catch (e) {
      const failed = await release(ctx, group).catch(() => [GROUP_LABEL[group]]);
      ctx.history.mark(`${GROUP_LABEL[group]} fans returned to firmware: could not set the speed (${errText(e)}).${failedText(failed)}`);
    }
  }
  if (!running.size) stopLoop();
}

export default defineBackend<FanControlSnapshot>({
  meta,
  async snapshot(ctx) {
    const [control, fans, src] = await Promise.all([ctx.platform.fanControl(), ctx.platform.fans(), sources(ctx)]);
    const profiles = ctx.settings().fanProfiles;
    const groups = (['cpu', 'gpu', 'chassis'] as FanGroup[]).map((group) => {
      const r = running.get(group);
      return {
        group,
        fans: fans.filter((f) => groupOf(f) === group).map((f) => ({ ...f, writable: control.available && control.writableFans.includes(f.id) })),
        profile: r?.profile ?? profiles[group],
        active: r ? { mode: r.profile.mode === 'manual' ? ('manual' as const) : ('curve' as const), dutyPct: r.lastDuty, sourceC: r.lastTemp, since: r.since } : { mode: 'firmware' as const },
        sources: src,
      };
    });
    return { control, groups };
  },
  actions: {
    apply: {
      confirm: {
        title: 'Apply this fan setting?',
        detail: (a: { group: FanGroup; profile: FanProfile; fans: string[]; minDuty: number; failsafe: number; iface: string }) =>
          `${GROUP_LABEL[a.group]} fans (${a.fans.join(', ') || 'none writable'}) will be driven by Mantis through ${a.iface}.\n\n` +
          `• ${a.profile.mode === 'manual' ? `Fixed at ${a.profile.manualPct}%` : `Curve from ${a.profile.source}`}\n` +
          `• Never below the ${a.minDuty}% minimum\n• Full speed at ${a.failsafe} °C (firmware failsafe kept)\n` +
          `• If the sensor stops reporting, control goes back to firmware\n\nYou will have 15 seconds to keep or revert.`,
        okLabel: 'Apply',
      },
      async run(ctx, a: { group: FanGroup; profile: FanProfile }) {
        const cap = await ctx.platform.fanControl();
        if (!cap.available) return { ok: false, message: cap.reason ?? 'Fan control is not available.' };
        // The data source changed since the last apply (real ↔ demo): hand the earlier fans back first.
        if (owner && owner.platform !== ctx.platform) {
          const failed = await releaseAll();
          if (failed.length) return { ok: false, message: `Could not hand the earlier fans (${failed.join(', ')}) back to firmware, so nothing new was applied. Restart Mantis to try again.` };
        }
        const all = await ctx.platform.fans();
        const fans = all.filter((f) => groupOf(f) === a.group && cap.writableFans.includes(f.id));
        if (!fans.length) return { ok: false, message: `No writable ${GROUP_LABEL[a.group]} fan headers.` };
        if (a.profile.mode === 'auto') {
          const failed = await release(owner ?? ctx, a.group);
          if (failed.length) return { ok: false, message: `Could not hand ${failed.join(', ')} back to firmware. Mantis tries again when it quits.` };
          return { ok: true, message: `${GROUP_LABEL[a.group]} fans are back on firmware control.` };
        }
        owner = ctx;
        ctx.shared.set('fan-control:releaseAll', releaseAll);
        const profile: FanProfile = { ...a.profile, points: normalize(a.profile.points, cap.minDutyPct), manualPct: Math.max(cap.minDutyPct, Math.min(100, a.profile.manualPct)) };
        const st = { profile, since: Date.now() };
        running.set(a.group, st);
        // The first write must succeed before the loop takes over, so a failed setting never turns on later.
        try {
          await step(ctx, a.group, st, cap, all, await sources(ctx));
        } catch (e) {
          const failed = await release(ctx, a.group).catch(() => [GROUP_LABEL[a.group]]);
          return { ok: false, message: `Could not set the ${GROUP_LABEL[a.group]} fan speed: ${errText(e)}.${failed.length ? failedText(failed) : ' The fans are back on firmware control.'}` };
        }
        if (!running.has(a.group)) return { ok: false, message: `The ${profile.source} sensor is not reporting, so the ${GROUP_LABEL[a.group]} fans stay on firmware control.` };
        loop ??= setInterval(() => void (owner && tick(owner).catch(() => undefined)), 2000);
        clearRollback(a.group);
        rollback.set(a.group, setTimeout(() => {
          rollback.delete(a.group);
          void release(owner ?? ctx, a.group)
            .then((failed) => ctx.history.mark(`${GROUP_LABEL[a.group]} fan setting was not kept: returned to firmware.${failedText(failed)}`))
            .catch(() => undefined);
        }, ROLLBACK_MS));
        ctx.history.mark(`${GROUP_LABEL[a.group]} fan ${profile.mode} applied`);
        return { ok: true, message: `Applied to ${fans.length} ${GROUP_LABEL[a.group]} fan${fans.length > 1 ? 's' : ''}.`, revertToken: a.group };
      },
    },
    keep: {
      // Confirms an applied setting, so the automatic rollback does not happen.
      async run(_ctx, a: { group: FanGroup }) {
        if (!running.has(a.group)) return { ok: false, message: `The ${GROUP_LABEL[a.group]} fans are already back on firmware control.` };
        clearRollback(a.group);
        return { ok: true, message: `Keeping the ${GROUP_LABEL[a.group]} fan setting.` };
      },
    },
    revert: {
      // Handing fans back to firmware is the safe direction, so it does not ask.
      async run(ctx, a: { group: FanGroup }) {
        const failed = await release(owner ?? ctx, a.group);
        if (failed.length) {
          ctx.history.mark(`${GROUP_LABEL[a.group]} fans: hand-back to firmware failed for ${failed.join(', ')}`);
          return { ok: false, message: `Could not hand ${failed.join(', ')} back to firmware. Mantis tries again when it quits.` };
        }
        ctx.history.mark(`${GROUP_LABEL[a.group]} fans reverted to firmware`);
        return { ok: true, message: `${GROUP_LABEL[a.group]} fans are back on firmware control.` };
      },
    },
    save: {
      // Saving a profile changes nothing on the hardware.
      async run(ctx, a: { group: FanGroup; profile: FanProfile }) {
        const cap = await ctx.platform.fanControl();
        const profiles = { ...ctx.settings().fanProfiles, [a.group]: { ...a.profile, points: normalize(a.profile.points, cap.minDutyPct) } };
        await ctx.updateSettings({ fanProfiles: profiles });
        return { ok: true, message: `Saved the ${GROUP_LABEL[a.group]} profile. It is not applied until you press Apply.` };
      },
    },
  },
});
