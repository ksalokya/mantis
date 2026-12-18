import { DASH } from '@mantis/core';
import { Chip, Logo, Meter, Skeleton, levelColor, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { MiniSnapshot } from '../be';
import { meta } from '../meta';

export default function MiniPage() {
  const { data: d, error, refresh } = useSnapshot<MiniSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const { run } = useAction(meta.id);
  const open = (screen?: string) => run('open', { screen });

  return (
    <div style={{ height: '100vh', boxSizing: 'border-box', padding: 14, background: 'var(--panel)', color: 'var(--ink)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="row" style={{ gap: 8 }}><Logo size={20} word={false} /><b>mantis</b></span>
        {settings.demoTelemetry ? <Chip tone="orange">Demo</Chip> : d?.battery ? <span className="mono sub">Battery {d.battery.percent}%{d.battery.charging ? ' ⚡' : ''}</span> : null}
      </div>
      {!d ? (error ? <div className="sub">{error}</div> : <><Skeleton h={34} /><Skeleton h={34} /><Skeleton h={34} /></>) : (
        <>
          <div className="grid" style={{ gap: 10 }}>
            {d.rows.map((r) => (
              <button key={r.id} onClick={() => open(r.screen)} style={{ all: 'unset', cursor: 'pointer', display: 'block' }}>
                <span className="row" style={{ justifyContent: 'space-between', marginBottom: 4 }}><span style={{ fontSize: 12.5 }}>{r.label}</span><span className="mono" style={{ fontSize: 12.5, color: r.level === 'normal' ? undefined : levelColor(r.level) }}>{r.value}</span></span>
                <Meter pct={r.pct} color={levelColor(r.level)} />
              </button>
            ))}
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 12.5 }}><span>Network</span><span className="mono">↓ {d.net?.down ?? DASH} ↑ {d.net?.up ?? DASH}</span></div>
          </div>
          <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, flex: 1, minHeight: 0, overflow: 'hidden' }}>
            <div className="label">Busiest apps</div>
            {d.top.map((p, i) => (
              <div key={`${p.name}${i}`} className="row" style={{ justifyContent: 'space-between', marginTop: 6, fontSize: 12.5 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span><span className="mono">{p.cpuPct.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="row" style={{ marginTop: 'auto' }}>
        <button className="btn primary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => open()}>Open Mantis</button>
        <button className="btn" onClick={async () => { await run('overlay'); refresh(); }}>{d?.overlayOpen ? 'Hide overlay' : 'Overlay'}</button>
      </div>
    </div>
  );
}
