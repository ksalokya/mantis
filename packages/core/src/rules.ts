/** Alert rules the user writes: "tell me when CPU stays above 90% for 2 minutes". */
import type { HistorySample } from './insights';

export interface AlertRule {
  id: string;
  metric: string;
  op: 'above' | 'below';
  value: number;
  /** The condition must hold this long before the rule fires. */
  forSec: number;
  enabled: boolean;
}

export interface RuleMetric {
  id: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  op: AlertRule['op'];
  value: number;
}

/** What a rule can watch. All of these are in every 5-second history sample when the computer reports them. */
export const RULE_METRICS: RuleMetric[] = [
  { id: 'cpu.load', label: 'CPU use', unit: '%', min: 1, max: 100, op: 'above', value: 90 },
  { id: 'mem.used', label: 'Memory use', unit: '%', min: 1, max: 100, op: 'above', value: 90 },
  { id: 'gpu.load', label: 'GPU use', unit: '%', min: 1, max: 100, op: 'above', value: 95 },
  { id: 'cpu.temp', label: 'CPU temperature', unit: '°C', min: 20, max: 120, op: 'above', value: 85 },
  { id: 'gpu.temp', label: 'GPU temperature', unit: '°C', min: 20, max: 120, op: 'above', value: 80 },
  { id: 'disk.free', label: 'Free space on main drive', unit: '%', min: 1, max: 99, op: 'below', value: 10 },
  { id: 'battery.pct', label: 'Battery level', unit: '%', min: 1, max: 100, op: 'below', value: 20 },
  { id: 'power.draw', label: 'Power draw', unit: 'W', min: 1, max: 2000, op: 'above', value: 60 },
  { id: 'net.down', label: 'Download speed', unit: 'Mb/s', min: 0, max: 100000, op: 'above', value: 100 },
  { id: 'net.up', label: 'Upload speed', unit: 'Mb/s', min: 0, max: 100000, op: 'above', value: 20 },
];

export const ruleMetric = (id: string) => RULE_METRICS.find((m) => m.id === id);

export const HOLD_OPTIONS = [0, 30, 60, 120, 300, 600, 1800];
export const fmtHold = (sec: number) => (sec === 0 ? 'right away' : sec < 60 ? `for ${sec} seconds` : `for ${sec / 60} minute${sec === 60 ? '' : 's'}`);

export function ruleText(r: AlertRule): string {
  const m = ruleMetric(r.metric);
  return `${m?.label ?? r.metric} ${r.op} ${r.value}${m?.unit === '%' ? '%' : ` ${m?.unit ?? ''}`}${r.forSec ? ` ${fmtHold(r.forSec)}` : ''}`;
}

/** Same rule again is not announced within this time, so a value hovering at the limit does not spam. */
export const RULE_COOLDOWN_MS = 10 * 60_000;
/** A gap this long between samples (computer asleep) restarts the clock. */
const MAX_GAP_MS = 30_000;

export interface Fired {
  rule: AlertRule;
  value: number;
  at: number;
}

export interface RuleStatus {
  /** Current value; undefined when this computer does not report it. */
  value?: number;
  /** new = saved, but no sample has been checked against it yet. */
  state: 'new' | 'ok' | 'waiting' | 'firing' | 'no-reading';
  since?: number;
  lastFired?: number;
}

/** Feeds on history samples; says which rules fire now. Fires once per breach, then waits for recovery. */
export class RuleEngine {
  private st = new Map<string, { key: string; since?: number; firing: boolean; lastFired?: number; value?: number }>();
  private lastT = 0;

  step(rules: AlertRule[], sample: HistorySample): Fired[] {
    const gap = this.lastT > 0 && sample.t - this.lastT > MAX_GAP_MS;
    this.lastT = sample.t;
    const out: Fired[] = [];
    const ids = new Set(rules.map((r) => r.id));
    for (const id of this.st.keys()) if (!ids.has(id)) this.st.delete(id);
    for (const r of rules) {
      const key = `${r.metric}|${r.op}|${r.value}|${r.forSec}|${r.enabled}`;
      let s = this.st.get(r.id);
      // An edited rule starts fresh.
      if (!s || s.key !== key) this.st.set(r.id, (s = { key, firing: false }));
      const v = sample.v[r.metric];
      s.value = v;
      const hit = r.enabled && v !== undefined && (r.op === 'above' ? v > r.value : v < r.value);
      if (!hit) {
        s.since = undefined;
        s.firing = false;
        continue;
      }
      if (s.since === undefined || gap) s.since = sample.t;
      if (s.firing || sample.t - s.since < r.forSec * 1000) continue;
      s.firing = true;
      if (s.lastFired !== undefined && sample.t - s.lastFired < RULE_COOLDOWN_MS) continue;
      s.lastFired = sample.t;
      out.push({ rule: r, value: v!, at: sample.t });
    }
    return out;
  }

  status(id: string): RuleStatus {
    const s = this.st.get(id);
    if (!s) return { state: 'new' };
    if (s.value === undefined) return { state: 'no-reading', lastFired: s.lastFired };
    return { value: s.value, state: s.firing ? 'firing' : s.since !== undefined ? 'waiting' : 'ok', since: s.since, lastFired: s.lastFired };
  }
}

/** Drops anything malformed before a rule is saved. */
export function cleanRule(r: Partial<AlertRule>): AlertRule | undefined {
  const m = r.metric ? ruleMetric(r.metric) : undefined;
  if (!m || !r.id || !Number.isFinite(r.value)) return undefined;
  return {
    id: String(r.id).slice(0, 40),
    metric: m.id,
    op: r.op === 'below' ? 'below' : 'above',
    value: Math.min(m.max, Math.max(m.min, Number(r.value))),
    forSec: HOLD_OPTIONS.includes(r.forSec as number) ? r.forSec! : 60,
    enabled: r.enabled !== false,
  };
}
