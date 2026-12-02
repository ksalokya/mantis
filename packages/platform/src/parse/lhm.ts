/**
 * LibreHardwareMonitor (Windows) publishes every sensor over WMI. It supports Intel and AMD
 * processors and NVIDIA, AMD and Intel graphics. These helpers group its flat sensor list
 * by hardware. Pure, so they are tested with sample data.
 *
 * Identifiers look like: /intelcpu/0/temperature/2, /amdcpu/0/load/1, /gpu-amd/0/clock/0,
 * /gpu-intel-integrated/0/load/0, /gpu-nvidia/0/fan/1.
 */
export interface LhmSensor {
  Identifier: string;
  Name: string;
  SensorType: string;
  Value: number;
  Parent: string;
}

export interface LhmHardware {
  Identifier: string;
  Name: string;
  HardwareType?: string;
}

export const hardwareOf = (id: string) => id.split('/').slice(0, 3).join('/');

export function lhmVendor(hwId: string): 'intel' | 'amd' | 'nvidia' | 'other' {
  if (/intel/i.test(hwId)) return 'intel';
  if (/amd/i.test(hwId)) return 'amd';
  if (/nvidia/i.test(hwId)) return 'nvidia';
  return 'other';
}

export const isGpu = (hwId: string) => /^\/gpu-/i.test(hwId);
export const isCpu = (hwId: string) => /^\/(intelcpu|amdcpu|cpu)\//i.test(hwId);

export function pick(sensors: LhmSensor[], hw: string, type: string, name: RegExp): number | undefined {
  return sensors.find((s) => hardwareOf(s.Identifier) === hw && s.SensorType === type && name.test(s.Name))?.Value;
}

/**
 * Per-core readings, keyed by physical core. LHM names them "CPU Core #3" or "Core #3",
 * and on Intel hybrid chips "P-Core #3" / "E-Core #3". 1-based in LHM, 0-based here.
 */
export function perCore(sensors: LhmSensor[], hw: string, type: string): { p: Map<number, number>; e: Map<number, number> } {
  const p = new Map<number, number>();
  const e = new Map<number, number>();
  for (const s of sensors) {
    if (hardwareOf(s.Identifier) !== hw || s.SensorType !== type) continue;
    const m = s.Name.match(/^(?:CPU |(P|E)-)?Core #(\d+)$/i);
    if (m) (m[1]?.toUpperCase() === 'E' ? e : p).set(Number(m[2]) - 1, s.Value);
  }
  return { p, e };
}

/**
 * Maps physical cores to Windows logical CPU numbers. Windows lists the two threads of a core next
 * to each other, and Intel hybrid chips list performance cores before efficiency cores.
 * Returns undefined when the counts do not add up, so nothing is guessed.
 */
export function logicalLayout(pCores: number, eCores: number, logical: number): { p: number[][]; e: number[][] } | undefined {
  for (const tpc of [2, 1]) {
    if (pCores * tpc + eCores === logical) {
      return {
        p: Array.from({ length: pCores }, (_, k) => Array.from({ length: tpc }, (_, j) => k * tpc + j)),
        e: Array.from({ length: eCores }, (_, k) => [pCores * tpc + k]),
      };
    }
  }
  return undefined;
}

/** AMD CCD temperatures: "CCD1 (Tdie)", "CCD2 (Tdie)" → [t1, t2]. */
export function ccdTemps(sensors: LhmSensor[], hw: string): number[] {
  return sensors
    .filter((s) => hardwareOf(s.Identifier) === hw && s.SensorType === 'Temperature' && /^CCD\s*\d+/i.test(s.Name))
    .sort((a, b) => Number(a.Name.match(/\d+/)![0]) - Number(b.Name.match(/\d+/)![0]))
    .map((s) => s.Value);
}

export interface LhmGpu {
  hw: string;
  name: string;
  vendor: 'intel' | 'amd' | 'nvidia' | 'other';
  integrated: boolean;
  loadPct?: number;
  tempC?: number;
  hotspotC?: number;
  memUsedBytes?: number;
  memTotalBytes?: number;
  powerW?: number;
  clockMHz?: number;
  fanPct?: number;
}

const MB = 1024 * 1024;

export function lhmGpus(sensors: LhmSensor[], hardware: LhmHardware[]): LhmGpu[] {
  const ids = [...new Set(sensors.map((s) => hardwareOf(s.Identifier)).filter(isGpu))];
  return ids.map((hw) => {
    const memUsed = pick(sensors, hw, 'SmallData', /^(GPU Memory Used|D3D Dedicated Memory Used)$/i);
    const memTotal = pick(sensors, hw, 'SmallData', /^(GPU Memory Total)$/i);
    return {
      hw,
      name: hardware.find((h) => h.Identifier === hw)?.Name ?? hw,
      vendor: lhmVendor(hw),
      integrated: /integrated/i.test(hw),
      loadPct: pick(sensors, hw, 'Load', /^(GPU Core|D3D 3D)$/i),
      tempC: pick(sensors, hw, 'Temperature', /^GPU Core$/i),
      hotspotC: pick(sensors, hw, 'Temperature', /hot ?spot|junction/i),
      memUsedBytes: memUsed !== undefined ? memUsed * MB : undefined,
      memTotalBytes: memTotal !== undefined ? memTotal * MB : undefined,
      powerW: pick(sensors, hw, 'Power', /^(GPU Package|GPU Power|GPU Core|GPU Board Power)$/i),
      clockMHz: pick(sensors, hw, 'Clock', /^GPU Core$/i),
      fanPct: pick(sensors, hw, 'Control', /^GPU Fan/i),
    };
  });
}
