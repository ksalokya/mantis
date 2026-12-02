import os from 'node:os';

/** Per-core CPU load from os.cpus() tick deltas. Works the same on Windows, macOS and Linux. */
export class CpuSampler {
  private prev = os.cpus().map((c) => c.times);

  sample(): number[] {
    const now = os.cpus().map((c) => c.times);
    const loads = now.map((t, i) => {
      const p = this.prev[i] ?? t;
      const idle = t.idle - p.idle;
      const total = t.user + t.nice + t.sys + t.irq + t.idle - (p.user + p.nice + p.sys + p.irq + p.idle);
      return total > 0 ? Math.max(0, Math.min(100, (1 - idle / total) * 100)) : 0;
    });
    this.prev = now;
    return loads;
  }
}
