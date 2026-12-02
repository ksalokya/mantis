/**
 * Windows GPU performance counters work for every vendor (Intel, AMD, NVIDIA) without extra tools.
 * Counter instances carry the adapter's LUID, e.g. "pid_1234_luid_0x00000000_0x0000C4F2_phys_0_eng_0_engtype_3D".
 * Pure helpers, tested with sample data.
 */
export interface EngineSample {
  Name: string;
  UtilizationPercentage: number;
}

export interface AdapterMemorySample {
  Name: string;
  DedicatedUsage: number;
  SharedUsage: number;
}

export const luidOf = (instance: string) => instance.match(/luid_(0x[0-9a-f]+_0x[0-9a-f]+)/i)?.[1]?.toLowerCase();

/** Sums 3D-engine utilization per adapter (all processes), capped at 100%. */
export function loadByAdapter(engines: EngineSample[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of engines) {
    if (!/engtype_3D/i.test(e.Name)) continue;
    const luid = luidOf(e.Name);
    if (!luid) continue;
    out.set(luid, Math.min(100, (out.get(luid) ?? 0) + Number(e.UtilizationPercentage)));
  }
  return out;
}

export function memoryByAdapter(mem: AdapterMemorySample[]): Map<string, { dedicated: number; shared: number }> {
  const out = new Map<string, { dedicated: number; shared: number }>();
  for (const m of mem) {
    const luid = luidOf(m.Name);
    if (luid) out.set(luid, { dedicated: Number(m.DedicatedUsage), shared: Number(m.SharedUsage) });
  }
  return out;
}

/**
 * Counters name adapters only by LUID, not by model. With one adapter the match is exact.
 * With an integrated + discrete pair, the adapter using real dedicated VRAM is the discrete card.
 * Returns undefined when it cannot match confidently, so the UI shows "—" rather than a guess.
 */
export function matchAdapters(
  gpus: { id: string; integrated?: boolean }[],
  mem: Map<string, { dedicated: number; shared: number }>,
  load: Map<string, number>,
): Map<string, string | undefined> {
  const luids = [...mem.keys()];
  const out = new Map<string, string | undefined>();
  if (gpus.length === 1 && luids.length === 1) {
    out.set(gpus[0].id, luids[0]);
    return out;
  }
  if (gpus.length === 2 && luids.length === 2 && gpus.some((g) => g.integrated === true) && gpus.some((g) => g.integrated === false)) {
    const [small, big] = [...luids].sort((a, b) => (mem.get(a)?.dedicated ?? 0) - (mem.get(b)?.dedicated ?? 0));
    if ((mem.get(big)?.dedicated ?? 0) > 4 * (mem.get(small)?.dedicated ?? 0)) {
      out.set(gpus.find((g) => g.integrated)!.id, small);
      out.set(gpus.find((g) => g.integrated === false)!.id, big);
      return out;
    }
  }
  for (const g of gpus) out.set(g.id, undefined);
  return out;
}

/** Integrated GPUs by name: Intel UHD/Iris/Arc Graphics (no number), AMD "Radeon(TM) Graphics" / Vega in APUs. */
export function integratedByName(name: string): boolean | undefined {
  if (/intel/i.test(name)) return !/arc.*[ab]\d{3}|arc pro|data center/i.test(name);
  if (/radeon\(tm\) graphics|radeon graphics|vega \d+ graphics|radeon \d{3}m/i.test(name)) return true;
  if (/radeon rx|radeon pro|firepro|instinct/i.test(name)) return false;
  if (/nvidia|geforce|quadro|rtx|gtx/i.test(name)) return false;
  return undefined;
}
