/** `powercfg /batteryreport /xml` — battery wear on Windows, readable without admin rights. */
export function parseBatteryReport(xml: string): { designWh?: number; fullWh?: number; cycles?: number } {
  // The first <Battery> block is the installed battery; later parts of the file are history.
  const b = xml.match(/<Battery>[\s\S]*?<\/Battery>/)?.[0] ?? '';
  const n = (k: string) => {
    const v = Number(b.match(new RegExp(`<${k}>\\s*(\\d+)\\s*</${k}>`))?.[1]);
    return Number.isFinite(v) && v > 0 ? v : undefined;
  };
  const d = n('DesignCapacity');
  const f = n('FullChargeCapacity');
  return { designWh: d && d / 1000, fullWh: f && f / 1000, cycles: n('CycleCount') };
}
