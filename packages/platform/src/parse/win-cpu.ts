/**
 * Windows live CPU clock. Node's os.cpus().speed is the fixed base clock, so Mantis reads the
 * "Processor Information" counters instead: live MHz = base frequency × % processor performance.
 * Instance names are "group,core" ("0,5") plus totals ("_Total", "0,_Total").
 */
export interface ProcInfoSample {
  Name: string;
  ProcessorFrequency: number;
  PercentProcessorPerformance: number;
}

const mhzOf = (s: ProcInfoSample) => (Number(s.ProcessorFrequency) * Number(s.PercentProcessorPerformance)) / 100;

export function liveClocks(samples: ProcInfoSample[]): { total?: number; perCpu: number[] } {
  const total = samples.find((s) => s.Name === '_Total');
  const cores = samples
    .map((s) => ({ s, m: s.Name.match(/^(\d+),(\d+)$/) }))
    .filter((x): x is { s: ProcInfoSample; m: RegExpMatchArray } => !!x.m)
    .sort((a, b) => Number(a.m[1]) - Number(b.m[1]) || Number(a.m[2]) - Number(b.m[2]));
  const valid = (v: number) => Number.isFinite(v) && v > 0;
  return {
    total: total && valid(mhzOf(total)) ? mhzOf(total) : undefined,
    // Processor groups are listed in order, so the sorted position is the logical CPU number.
    perCpu: cores.map(({ s }) => mhzOf(s)).map((v) => (valid(v) ? v : NaN)),
  };
}
