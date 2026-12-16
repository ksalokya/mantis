import { useState } from 'react';
import { DASH, HOLD_OPTIONS, RULE_METRICS, fmtHold, ruleMetric, ruleText, type AlertRule, type RuleStatus } from '@mantis/core';
import { Card, Chip, Empty, Toast, useAction } from '@mantis/ui';
import type { DiagnosticsSnapshot } from '../be';
import { meta } from '../meta';

const box = { background: 'var(--panel-2)', border: '1px solid var(--line)', borderRadius: 8, padding: '6px 9px', color: 'var(--ink)', font: 'inherit', fontSize: 13 } as const;
const newId = () => `r${Date.now().toString(36)}`;
const start = (metric: string): AlertRule => {
  const m = ruleMetric(metric)!;
  return { id: newId(), metric, op: m.op, value: m.value, forSec: metric === 'disk.free' || metric === 'battery.pct' ? 0 : 120, enabled: true };
};
const IDEAS = ['cpu.load', 'disk.free', 'battery.pct', 'mem.used'];

const withUnit = (v: number, metric: string) => {
  const u = ruleMetric(metric)?.unit ?? '';
  return u === '%' ? `${v.toFixed(0)}%` : `${v.toFixed(1)} ${u}`;
};

function State({ s, r }: { s: RuleStatus; r: AlertRule }) {
  if (!r.enabled) return <Chip>Off</Chip>;
  if (s.state === 'firing') return <Chip tone="red"><span className="dot" /> Over the limit</Chip>;
  if (s.state === 'waiting') return <Chip tone="orange"><span className="dot" /> Counting</Chip>;
  if (s.state === 'ok') return <Chip tone="green"><span className="dot" /> Watching</Chip>;
  if (s.state === 'new') return <Chip>Starting…</Chip>;
  return <Chip title="This computer has not reported this reading">No reading</Chip>;
}

/** One sentence the user fills in: "Tell me when [CPU use] is [above] [90] % [for 2 minutes]". */
function Sentence({ r, set }: { r: AlertRule; set: (r: AlertRule) => void }) {
  const m = ruleMetric(r.metric)!;
  return (
    <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
      <span>Tell me when</span>
      <select aria-label="What to watch" style={box} value={r.metric} onChange={(e: { target: { value: string } }) => set({ ...start(e.target.value), id: r.id, enabled: r.enabled })}>
        {RULE_METRICS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
      </select>
      <span>is</span>
      <select aria-label="Above or below" style={box} value={r.op} onChange={(e: { target: { value: string } }) => set({ ...r, op: e.target.value as AlertRule['op'] })}>
        <option value="above">above</option><option value="below">below</option>
      </select>
      <input aria-label={`Limit in ${m.unit}`} type="number" className="mono" style={{ ...box, width: 74 }} min={m.min} max={m.max} defaultValue={r.value} key={`${r.id}${r.metric}`}
        onChange={(e: { target: { value: string } }) => { const v = Number(e.target.value); if (e.target.value !== '' && v >= m.min && v <= m.max) set({ ...r, value: v }); }} />
      <span>{m.unit}</span>
      <select aria-label="For how long" style={box} value={r.forSec} onChange={(e: { target: { value: string } }) => set({ ...r, forSec: Number(e.target.value) })}>
        {HOLD_OPTIONS.map((x) => <option key={x} value={x}>{fmtHold(x)}</option>)}
      </select>
    </div>
  );
}

export function Rules({ d, notifications, refresh }: { d: DiagnosticsSnapshot; notifications: boolean; refresh: () => void }) {
  const { run, result, pending } = useAction(meta.id);
  const [draft, setDraft] = useState<AlertRule>(() => start('cpu.load'));
  const [editing, setEditing] = useState<AlertRule>();
  const save = async (rule: AlertRule) => {
    const r = await run('saveRule', { rule });
    refresh();
    return r.ok;
  };
  const unused = IDEAS.filter((id) => !d.rules.some((x) => x.rule.metric === id));

  return (
    <div className="split fill diag-page" style={{ gridTemplateColumns: 'minmax(0, 1fr) 300px' }}>
      <div className="grid" style={{ alignContent: 'start' }}>
        <Card>
          <div className="label" style={{ marginBottom: 10 }}>New rule</div>
          <Sentence r={draft} set={setDraft} />
          <div className="row" style={{ marginTop: 14, justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <span className="row" style={{ flexWrap: 'wrap', gap: 6 }}>{unused.length > 0 && <span className="sub">Ideas:</span>}{unused.map((id) => <button key={id} className="btn" style={{ padding: '3px 9px' }} onClick={() => setDraft(start(id))}>{ruleText(start(id))}</button>)}</span>
            <button className="btn primary" disabled={!!pending} onClick={async () => { if (await save(draft)) setDraft(start(draft.metric)); }}>Add rule</button>
          </div>
        </Card>
        {d.rules.map(({ rule: r, status: s }) => (
          <Card key={r.id}>
            {editing?.id === r.id ? (
              <>
                <Sentence r={editing} set={setEditing} />
                <div className="row" style={{ marginTop: 12 }}><button className="btn primary" onClick={async () => { if (await save(editing)) setEditing(undefined); }}>Save</button><button className="btn" onClick={() => setEditing(undefined)}>Cancel</button></div>
              </>
            ) : (
              <div className="row" style={{ justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <b>{ruleText(r)}</b>
                  <div className="sub" style={{ marginTop: 3 }}>Now {s.value !== undefined ? withUnit(s.value, r.metric) : DASH}{s.lastFired ? ` · last alert ${new Date(s.lastFired).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}</div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <State s={s} r={r} />
                  <button className="btn" onClick={() => save({ ...r, enabled: !r.enabled })}>{r.enabled ? 'Turn off' : 'Turn on'}</button>
                  <button className="btn" onClick={() => setEditing(r)}>Edit</button>
                  <button className="btn" onClick={async () => { await run('deleteRule', { id: r.id }); refresh(); }}>Delete</button>
                </div>
              </div>
            )}
          </Card>
        ))}
        {!d.rules.length && <Empty title="No rules yet" icon="alert">Fill in the sentence above and press Add rule.</Empty>}
      </div>
      <div className="grid" style={{ alignContent: 'start' }}>
        <Card>
          <div className="label">How it works</div>
          <div className="sub" style={{ marginTop: 8 }}>Mantis checks your rules every 5 seconds, also while its window is closed, as long as it stays in the menu bar or tray. After you quit Mantis, nothing is checked.</div>
          <div className="sub" style={{ marginTop: 8 }}>A rule alerts once, then waits until things are normal again. The same rule stays quiet for at least 10 minutes.</div>
          {!notifications && <div className="sub" style={{ marginTop: 8, color: 'var(--orange)' }}>Desktop notifications are off in Settings, so rules are only noted here.</div>}
          <button className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 12 }} disabled={!!pending} onClick={() => run('testNotification')}>Send a test notification</button>
        </Card>
        <Card>
          <div className="label">Alerts since Mantis started</div>
          {d.fired.length ? d.fired.slice(0, 12).map((f, i) => (
            <div key={i} style={{ marginTop: 8, fontSize: 12.5 }}><span className="mono sub">{new Date(f.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> {ruleText(f.rule)} <span className="mono">({withUnit(f.value, f.rule.metric)})</span></div>
          )) : <div className="sub" style={{ marginTop: 8 }}>None.</div>}
        </Card>
      </div>
      <Toast message={result?.message || undefined} ok={result?.ok} />
    </div>
  );
}
