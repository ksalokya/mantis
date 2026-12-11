import { useState } from 'react';
import { ART, Card, Chip, Empty, Page, PageSkeleton, Rows, Toast, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { HardwareSnapshot } from '../be';
import { meta } from '../meta';

/** The picture for a category. A computer that is not a laptop shows its board. */
const artFor = (category: string, name: string) => {
  const board = document.documentElement.dataset.theme === 'light' ? ART.motherboard.light : ART.motherboard.dark;
  if (/processor/i.test(category)) return ART.cpu;
  if (/memory/i.test(category)) return ART.memory;
  if (/storage|disk/i.test(category)) return ART.storage;
  if (/graphics/i.test(category)) return ART.gpu;
  if (/network/i.test(category)) return ART.network;
  if (/bios|firmware/i.test(category)) return ART.bios;
  if (/operating|display/i.test(category)) return ART.system;
  return /book|laptop/i.test(name) ? ART.laptop : board;
};

export default function HardwarePage() {
  const { data: d, error } = useSnapshot<HardwareSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const { run, pending, result } = useAction(meta.id);
  const [cat, setCat] = useState(-1);
  const [copied, setCopied] = useState<string>();

  if (error && !d) return <Empty title="Could not read hardware">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  // Up to nine categories fit about one screen as a grid, so the jump list is not needed there.
  const n = d.sections.length;
  const cols = n < 3 ? n : n === 4 ? 2 : n === 7 || n === 8 ? 4 : 3;
  // Narrower windows get at most three columns. The last card takes any places left in its row.
  const few = Math.min(cols, 3);
  const last = (c: number) => (n % c ? c - (n % c) + 1 : 1);
  const jump = (i: number) => {
    setCat(i);
    document.getElementById(`hw-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const copySection = async (i: number) => {
    const sec = d.sections[i];
    const text = `${sec.category}\n${sec.items.map((it) => `${it.name}\n${Object.entries(it.fields).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`).join('\n')}`;
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopied(`Copied ${sec.category}`);
    setTimeout(() => setCopied(undefined), 2500);
  };

  return (
    <Page crumb="Hardware & Cooling" title="Hardware Inventory" width="read" demo={settings.demoTelemetry}
      chips={<><span className="sub">{d.sections.length} categories · {d.deviceCount} devices</span><Chip tone="green"><span className="dot" /> Read once</Chip></>}
      actions={<>
        <button className="btn" disabled={!!pending} onClick={() => run('copy')}>Copy all</button>
        <button className="btn" disabled={!!pending} onClick={() => run('exportJson')}>Export JSON</button>
        <button className="btn" disabled={!!pending} onClick={() => run('exportCsv')}>Export CSV</button>
      </>}>
      <style>{`.hw-cols{columns:2;column-gap:14px}
        .hw-cols>.card{break-inside:avoid;margin-bottom:14px;display:inline-block;width:100%;box-sizing:border-box}
        @media (max-width:1250px){.hw-cols{columns:1}}
        .hw-art{display:none}
        @media (min-width:1200px){
          .m-main:has(.hw),.m-main>.page:has(.hw),.page-body:has(>.hw){display:flex;flex-direction:column}
          .m-main:has(.hw)>*,.page-body:has(>.hw)>*{flex:none}
          .m-main>.page:has(.hw),.page-body:has(>.hw),.page-body>.hw{flex:1 0 auto}
          .hw.fits{grid-template-columns:minmax(0,1fr) !important}
          .hw.fits>.hw-list{display:none}
          .hw>.hw-main{display:flex;flex-direction:column}
          .hw-cols{flex:1;display:grid;grid-template-columns:repeat(var(--few),minmax(0,1fr));grid-auto-rows:auto minmax(96px,1fr) auto;gap:14px;margin-bottom:14px}
          .hw-cols>.card{display:grid;grid-row:span 3;grid-template-rows:subgrid;row-gap:0;margin:0}
          .hw-cols>.card:last-child{grid-column:span var(--few-last)}
          .hw-art{display:block;width:100%;height:100%;min-height:0;object-fit:contain;contain:size}
        }
        @media (min-width:1360px){
          .hw-cols{grid-template-columns:repeat(var(--cols),minmax(0,1fr))}
          .hw-cols>.card:last-child{grid-column:span var(--last)}
        }
        @media (min-width:1600px){
          .hw-cols{grid-auto-rows:auto minmax(130px,1fr) auto}
          .hw-items b{font-size:15px}
        }`}</style>
      <div className={`split fill hw ${n <= 9 ? 'fits' : ''}`} style={{ gridTemplateColumns: '220px minmax(0, 1fr)' }}>
        <Card className="hw-list" style={{ padding: 8, alignSelf: 'start', position: 'sticky', top: 0 }}>
          {d.sections.map((s, i) => (
            <button key={s.category} className="sb-item" aria-current={i === cat ? 'page' : undefined} onClick={() => jump(i)} style={{ justifyContent: 'space-between' }}>
              <span>{s.category}</span><span className="mono sub">{s.items.length}</span>
            </button>
          ))}
        </Card>
        {/* Every category at once; the list on the left jumps to one. */}
        <div className="hw-main" style={{ minWidth: 0 }}>
          <div className="hw-cols" style={{ ['--cols' as string]: cols, ['--last' as string]: last(cols), ['--few' as string]: few, ['--few-last' as string]: last(few) }}>
            {d.sections.map((sec, i) => (
              <Card key={sec.category} id={`hw-${i}`} selected={i === cat} style={{ scrollMarginTop: 12 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="label" style={{ margin: 0 }}>{sec.category}</span>
                  <button className="btn" style={{ padding: '3px 9px' }} onClick={() => copySection(i)}>Copy</button>
                </div>
                <img className="hw-art" src={artFor(sec.category, sec.items[0]?.name ?? '')} alt="" aria-hidden="true" />
                <div className="hw-items">{sec.items.length ? sec.items.map((item, j) => (
                  <div key={j} style={{ marginTop: 10, paddingTop: j ? 10 : 0, borderTop: j ? '1px solid var(--line)' : undefined }}>
                    <b>{item.name || '—'}</b>
                    <div style={{ marginTop: 6 }}><Rows rows={Object.entries(item.fields)} /></div>
                  </div>
                )) : <div className="sub" style={{ marginTop: 8 }}>Nothing the OS reports here.</div>}</div>
              </Card>
            ))}
          </div>
          {d.serialsHidden && <div className="sub">Serial numbers and MAC addresses are hidden by default. Turn them on in Settings › Privacy before exporting if support asks for them.</div>}
        </div>
      </div>
      <Toast message={copied ?? result?.message} ok={copied ? true : result?.ok} />
    </Page>
  );
}
