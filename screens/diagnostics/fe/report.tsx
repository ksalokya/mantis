import { useEffect, useState } from 'react';
import { Card, Chip, PageSkeleton, Toast, useAction } from '@mantis/ui';
import type { Report } from '../be';
import { meta } from '../meta';

export function ReportView() {
  const { run, pending, result } = useAction(meta.id);
  const [hideNames, setHide] = useState(false);
  const [r, setR] = useState<Report>();
  useEffect(() => {
    let on = true;
    void window.mantis.action(meta.id, 'report', { format: 'preview', hideNames }).then((x) => { if (on && x.ok) setR(x.data as Report); });
    return () => { on = false; };
  }, [hideNames]);
  if (!r) return <PageSkeleton />;
  const save = (format: 'pdf' | 'text' | 'copy') => run('report', { format, hideNames });
  return (
    <div className="split" style={{ gridTemplateColumns: 'minmax(0, 1fr) 300px' }}>
      <Card>
        <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0, fontSize: 19 }}>{r.title}</h2>{r.demo && <Chip tone="orange">Demo data</Chip>}</div>
        <div className="sub">{r.created}</div>
        <div style={{ margin: '14px 0 4px', fontWeight: 600 }}>{r.verdict}</div>
        {r.sections.map((s) => (
          <section key={s.title} style={{ marginTop: 18 }}>
            <div className="label">{s.title}</div>
            {s.note && <div className="sub" style={{ marginTop: 4 }}>{s.note}</div>}
            <div style={{ marginTop: 6, display: 'grid', gap: 0 }}>
              {s.rows.map(([k, v], i) => (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 30%) 1fr', gap: 12, padding: '6px 0', borderBottom: '1px solid var(--line)', fontSize: 13 }}><span className="sub">{k}</span><span style={{ overflowWrap: 'anywhere' }}>{v}</span></div>
              ))}
            </div>
          </section>
        ))}
      </Card>
      <div className="grid" style={{ alignContent: 'start' }}>
        <Card>
          <div className="label">Save it</div>
          <div className="grid" style={{ gap: 8, marginTop: 10 }}>
            <button className="btn primary" style={{ justifyContent: 'center' }} disabled={!!pending} onClick={() => save('pdf')}>Save as PDF</button>
            <button className="btn" style={{ justifyContent: 'center' }} disabled={!!pending} onClick={() => save('text')}>Save as text</button>
            <button className="btn" style={{ justifyContent: 'center' }} disabled={!!pending} onClick={() => save('copy')}>Copy text</button>
          </div>
        </Card>
        <Card>
          <label className="row" style={{ cursor: 'pointer', gap: 8 }}><input type="checkbox" checked={hideNames} onChange={(e: { target: { checked: boolean } }) => setHide(e.target.checked)} style={{ accentColor: 'var(--cyan)' }} /> Hide app and computer names</label>
          <div className="sub" style={{ marginTop: 8 }}>Turn this on before you share the report outside your home or team. The report is made here and is not sent anywhere.</div>
        </Card>
      </div>
      <Toast message={result?.message || undefined} ok={result?.ok} />
    </div>
  );
}
