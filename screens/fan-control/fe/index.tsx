import { useCallback, useEffect, useState } from 'react';
import { DASH, valueOf, type CurvePoint, type FanGroup, type FanProfile } from '@mantis/core';
import { Card, Chip, ConfirmDialog, Empty, Page, PageSkeleton, Rows, Segmented, Toast, navigate, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { FanControlSnapshot } from '../be';
import { GROUP_LABEL, PRESETS, PRESET_NOTES, dutyAt, normalize } from '../curve';
import { meta } from '../meta';
import { CurveEditor } from './CurveEditor';

function MiniCurve({ points }: { points: CurvePoint[] }) {
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${((p[0] - 20) / 80) * 120},${40 - (p[1] / 100) * 36}`).join(' ');
  return <svg width="100%" height="40" viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true"><path d={d} fill="none" stroke="var(--cyan)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" /></svg>;
}

export default function FanControlPage() {
  const { data: d, error, refresh } = useSnapshot<FanControlSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const { run, pending, result } = useAction(meta.id);
  const [group, setGroup] = useState<FanGroup>('cpu');
  const [draft, setDraft] = useState<FanProfile>();
  const [sel, setSel] = useState<number>();
  const [keepOpen, setKeepOpen] = useState(false);

  const g = d?.groups.find((x) => x.group === group);
  useEffect(() => {
    if (g && !draft) setDraft(g.profile);
  }, [g, draft]);
  useEffect(() => {
    setDraft(undefined);
    setSel(undefined);
  }, [group]);

  const revert = useCallback(async () => {
    setKeepOpen(false);
    await run('revert', { group });
    refresh();
  }, [group, run, refresh]);

  if (error && !d) return <Empty title="Could not read fan control">{error}</Empty>;
  if (!d || !g || !draft) return <PageSkeleton />;

  const cap = d.control;
  const writable = g.fans.filter((f) => f.writable);
  const canWrite = cap.available && writable.length > 0;
  const src = g.sources.find((s) => s.id === draft.source);
  const setPoints = (points: CurvePoint[]) => setDraft({ ...draft, points, preset: 'custom', mode: 'curve' });
  const pt = sel !== undefined ? draft.points[sel] : undefined;
  const nudge = (i: 0 | 1, by: number) => {
    if (sel === undefined) return;
    const next = draft.points.map((p) => [...p] as CurvePoint);
    next[sel][i] += by;
    setPoints(normalize(next, cap.minDutyPct));
  };
  const apply = async () => {
    const r = await run('apply', { group, profile: draft, fans: writable.map((f) => f.label), minDuty: cap.minDutyPct, failsafe: cap.failsafeC, iface: cap.interface });
    refresh();
    if (r.ok && r.revertToken) setKeepOpen(true);
  };

  return (
    <Page crumb="Hardware & Cooling" title="Fan Control" width="read" demo={settings.demoTelemetry}
      chips={<Chip tone={g.active.mode === 'firmware' ? 'muted' : 'cyan'}>{g.active.mode === 'firmware' ? 'Firmware in control' : `Mantis in control · ${g.active.mode}${g.active.dutyPct !== undefined ? ` · ${g.active.dutyPct.toFixed(0)}%` : ''}`}</Chip>}
      actions={<button className="btn" onClick={() => navigate('fans')}>← Fans & Cooling</button>}>
      <Card className={canWrite ? '' : 'alert'} style={{ marginBottom: 14 }}>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <span className="dot" style={{ color: canWrite ? 'var(--cyan)' : 'var(--orange)', marginTop: 6 }} />
          <div className="sub" style={{ fontSize: 12.5 }}>
            {canWrite
              ? <>Control is separate from monitoring. Mantis writes only through <b>{cap.interface}</b> for {writable.length} {GROUP_LABEL[group]} fan{writable.length > 1 ? 's' : ''}. The {cap.minDutyPct}% minimum and the {cap.failsafeC} °C full-speed failsafe always stay on. Every change asks you to confirm and can be reverted.</>
              : <><b>Read-only here.</b> {cap.reason ?? `No writable ${GROUP_LABEL[group]} fan headers were found.`} You can still design and save a curve; it cannot be applied on this system.</>}
          </div>
        </div>
      </Card>

      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12, flexWrap: 'wrap' }}>
        <div className="row">
          <Segmented label="Fan group" value={group} onChange={setGroup} options={(['cpu', 'gpu', 'chassis'] as FanGroup[]).map((x) => ({ value: x, label: GROUP_LABEL[x] }))} />
          <Segmented label="Mode" value={draft.mode} onChange={(mode) => setDraft({ ...draft, mode })} options={[{ value: 'auto', label: 'Automatic' }, { value: 'manual', label: 'Manual' }, { value: 'curve', label: 'Custom curve' }]} />
        </div>
        <span className="sub">{g.fans.length} fan{g.fans.length === 1 ? '' : 's'} · {writable.length} writable{writable.length ? ` via ${cap.interface}` : ''}</span>
      </div>

      <div className="cards">
        {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k) => (
          <Card key={k} selected={draft.preset === k} onClick={() => setDraft({ ...draft, mode: 'curve', preset: k, points: PRESETS[k] })}>
            <div className="row" style={{ justifyContent: 'space-between' }}><b style={{ textTransform: 'capitalize' }}>{k}</b>{g.active.mode === 'curve' && g.profile.preset === k && <Chip tone="cyan">ACTIVE</Chip>}</div>
            <MiniCurve points={PRESETS[k]} />
            <div className="sub">{PRESET_NOTES[k]}</div>
          </Card>
        ))}
        <Card selected={draft.preset === 'custom'} onClick={() => setDraft({ ...draft, mode: 'curve', preset: 'custom' })}>
          <b>Custom</b><MiniCurve points={draft.points} /><div className="sub">Your own points.</div>
        </Card>
      </div>

      <div className="split fill curve-row" style={{ marginTop: 14, gridTemplateColumns: 'minmax(0, 1fr) 300px' }}>
        <Card>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>{GROUP_LABEL[group]} fans · temperature curve</b>
            <div className="row">
              <button className="btn" disabled={draft.mode !== 'curve' || draft.points.length >= 10} onClick={() => { const last = draft.points[draft.points.length - 1]; setPoints(normalize([...draft.points, [Math.min(99, last[0] + 5), last[1]]], cap.minDutyPct)); }}>+ Add point</button>
              <button className="btn" disabled={sel === undefined || draft.points.length <= 2} onClick={() => { setPoints(draft.points.filter((_, i) => i !== sel)); setSel(undefined); }}>Remove point</button>
            </div>
          </div>
          <CurveEditor points={draft.points} onChange={(p) => setPoints(p)} selected={sel} onSelect={setSel} minDuty={cap.minDutyPct} failsafeC={cap.failsafeC}
            currentC={src?.tempC} applied={g.active.mode === 'curve' ? g.profile.points : undefined} disabled={draft.mode !== 'curve'} />
          <div className="sub">— New curve · - - Applied curve · Click empty space to add a point, drag to move</div>
        </Card>
        <div className="grid" style={{ alignContent: 'start' }}>
          <Card>
            <div className="label">Point {sel !== undefined ? `${sel + 1} of ${draft.points.length}` : '—'}</div>
            {pt ? (
              <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 8 }}>
                {(['Temperature', 'Fan speed'] as const).map((lbl, i) => (
                  <div key={lbl}><div className="sub">{lbl}</div>
                    <div className="row"><button className="btn" onClick={() => nudge(i as 0 | 1, -1)} aria-label={`Lower ${lbl}`}>−</button><span className="mono" style={{ minWidth: 48, textAlign: 'center' }}>{pt[i]}{i ? ' %' : ' °C'}</span><button className="btn" onClick={() => nudge(i as 0 | 1, 1)} aria-label={`Raise ${lbl}`}>+</button></div>
                  </div>
                ))}
              </div>
            ) : <div className="sub" style={{ marginTop: 8 }}>Select a point on the curve.</div>}
          </Card>
          <Card>
            <div className="label">Curve settings</div>
            <div style={{ marginTop: 8 }}>
              <label className="sub" htmlFor="src">Source sensor</label>
              <select id="src" className="btn" style={{ width: '100%', marginTop: 4 }} value={draft.source} onChange={(e: { target: { value: string } }) => setDraft({ ...draft, source: e.target.value })}>
                {g.sources.map((s) => <option key={s.id} value={s.id} disabled={s.tempC === undefined}>{s.label}{s.tempC === undefined ? ' — no reading' : ` · ${s.tempC.toFixed(0)} °C`}</option>)}
              </select>
            </div>
            <div style={{ marginTop: 10 }}><Rows rows={[
              ['Hysteresis', <span key="h" className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" style={{ padding: '0 7px' }} onClick={() => setDraft({ ...draft, hysteresisC: Math.max(0, draft.hysteresisC - 1) })}>−</button>{draft.hysteresisC} °C<button className="btn" style={{ padding: '0 7px' }} onClick={() => setDraft({ ...draft, hysteresisC: Math.min(10, draft.hysteresisC + 1) })}>+</button></span>],
              ['Minimum duty', `${cap.minDutyPct}% · locked`],
              ['Failsafe', `${cap.failsafeC} °C → 100% · locked`],
              ['Now', src?.tempC !== undefined ? `${src.tempC.toFixed(0)} °C → ${dutyAt(draft.points, src.tempC).toFixed(0)}%` : DASH],
            ]} /></div>
          </Card>
          <Card>
            <div className="row" style={{ justifyContent: 'space-between' }}><span className="label">Manual speed</span><span className="mono">{draft.manualPct}%</span></div>
            <input type="range" min={cap.minDutyPct} max={100} value={draft.manualPct} disabled={draft.mode !== 'manual'} aria-label="Manual fan speed"
              onChange={(e: { target: { value: string } }) => setDraft({ ...draft, manualPct: Number(e.target.value) })} style={{ width: '100%', accentColor: 'var(--cyan)' }} />
            <div className="sub">Switch the mode to Manual to use a fixed speed.</div>
          </Card>
          <Card>
            <div className="label">Fans in this group</div>
            {g.fans.length === 0 && <div className="sub" style={{ marginTop: 6 }}>None detected.</div>}
            {g.fans.map((f) => <div key={f.id} className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}><span>{f.label}</span><span className="sub mono">{valueOf(f.rpm) !== undefined ? `${valueOf(f.rpm)!.toFixed(0)} RPM` : DASH} · {f.writable ? 'writable' : 'read-only'}</span></div>)}
          </Card>
        </div>
      </div>

      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn" style={{ marginRight: 'auto' }} onClick={() => setDraft({ ...draft, preset: 'balanced', points: PRESETS.balanced })}>Restore default curve</button>
        <button className="btn" disabled={g.active.mode === 'firmware' || !!pending} onClick={revert}>Revert to firmware</button>
        <button className="btn" disabled={!!pending} onClick={() => run('save', { group, profile: draft })}>Save as profile</button>
        <button className="btn primary" disabled={!canWrite || !!pending} title={canWrite ? undefined : cap.reason} onClick={apply}>{draft.mode === 'auto' ? 'Hand back to firmware' : `Apply to ${GROUP_LABEL[group]} fans`}</button>
      </div>

      <ConfirmDialog open={keepOpen} title="Keep these fan settings?" okLabel="Keep" countdown={15} onOk={async () => { setKeepOpen(false); await run('keep', { group }); refresh(); }} onCancel={revert}>
        Listen to your fans and check the temperatures. If you do nothing, Mantis reverts to firmware control in 15 seconds.
      </ConfirmDialog>
      <Toast message={result?.message} ok={result?.ok} />
    </Page>
  );
}
