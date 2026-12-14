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

/** One control step. Missing sensor → hand back to firmware. At or above failsafe → 100%. Never below the minimum. */
async function tick(ctx: ScreenContext) {
  const cap = await ctx.platform.fanControl();
  const fans = await ctx.platform.fans();
  const src = await sources(ctx);
  for (const [group, st] of running) {
    const ids = fans.filter((f) => groupOf(f) === group && cap.writableFans.includes(f.id)).map((f) => f.id);
    let duty: number;
    const temp = src.find((s) => s.id === st.profile.source)?.tempC;
    if (st.profile.mode === 'manual') {
      duty = st.profile.manualPct;
      if (temp !== undefined && temp >= cap.failsafeC) duty = 100; // failsafe also covers manual mode
    } else {
      if (temp === undefined) {
        for (const id of ids) await ctx.platform.restoreFanAuto(id).catch(() => undefined);
        running.delete(group);
        ctx.history.mark(`${GROUP_LABEL[group]} fans returned to firmware: curve sensor stopped reporting`);
        continue;
      }
      // Hysteresis: only lower the fans once the temperature has dropped by hysteresisC.
      const target = dutyAt(st.profile.points, temp);
      const holdHigh = st.lastDuty !== undefined && target < st.lastDuty && st.lastTemp !== undefined && st.lastTemp - temp < st.profile.hysteresisC;
      duty = holdHigh ? st.lastDuty! : target;
      if (!holdHigh) st.lastTemp = temp;
      if (temp >= cap.failsafeC) duty = 100;
    }
    duty = Math.max(cap.minDutyPct, Math.min(100, duty));
    st.lastDuty = duty;
    for (const id of ids) {
      await ctx.platform.setFanDuty(id, duty);
      touched(ctx).add(id);
    }
  }
  if (!running.size && loop) {
    clearInterval(loop);
    loop = undefined;
  }
}

async function release(ctx: ScreenContext, group: FanGroup) {
  const fans = await ctx.platform.fans();
  for (const f of fans.filter((x) => groupOf(x) === group)) {
    if (touched(ctx).has(f.id)) {
      await ctx.platform.restoreFanAuto(f.id).catch(() => undefined);
      touched(ctx).delete(f.id);
    }
  }
  running.delete(group);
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
        const fans = (await ctx.platform.fans()).filter((f) => groupOf(f) === a.group && cap.writableFans.includes(f.id));
        if (!fans.length) return { ok: false, message: `No writable ${GROUP_LABEL[a.group]} fan headers.` };
        if (a.profile.mode === 'auto') {
          await release(ctx, a.group);
          return { ok: true, message: `${GROUP_LABEL[a.group]} fans are back on firmware control.` };
        }
        const profile: FanProfile = { ...a.profile, points: normalize(a.profile.points, cap.minDutyPct), manualPct: Math.max(cap.minDutyPct, Math.min(100, a.profile.manualPct)) };
        running.set(a.group, { profile, since: Date.now() });
        loop ??= setInterval(() => tick(ctx).catch(() => undefined), 2000);
        await tick(ctx);
        ctx.history.mark(`${GROUP_LABEL[a.group]} fan ${profile.mode} applied`);
        return { ok: true, message: `Applied to ${fans.length} ${GROUP_LABEL[a.group]} fan${fans.length > 1 ? 's' : ''}.`, revertToken: a.group };
      },
    },
    revert: {
      // Handing fans back to firmware is the safe direction, so it does not ask.
      async run(ctx, a: { group: FanGroup }) {
        await release(ctx, a.group);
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
