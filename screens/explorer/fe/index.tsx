import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtBytes, treemap } from '@mantis/core';
import { Card, Chip, Empty, Icon, Meter, Page, PageSkeleton, Rows, Spinner, Toast, useAction, useSettings, useSnapshot } from '@mantis/ui';
import type { ExplorerItem, ExplorerSnapshot } from '../be';
import { meta } from '../meta';

/** Where space usually goes, per OS. Mantis only points at these; it never deletes. */
const HOGS: Record<string, [string, string][]> = {
  linux: [['Downloads', '~/Downloads keeps every installer and archive you ever fetched.'], ['Trash', '~/.local/share/Trash holds deleted files until you empty it.'], ['App caches', '~/.cache: browsers, package managers and thumbnails.'], ['Containers and VMs', 'Docker images, Flatpak and Snap runtimes, virtual disks.'], ['Developer folders', 'node_modules, build output and old toolchains.']],
  darwin: [['Downloads', 'Every installer and archive you ever fetched.'], ['Trash', 'Deleted files stay until you empty it.'], ['App caches', '~/Library/Caches: browsers, Xcode and updates.'], ['iPhone backups', '~/Library/Application Support/MobileSync.'], ['Developer folders', 'node_modules, DerivedData and old simulators.']],
  win32: [['Downloads', 'Every installer and archive you ever fetched.'], ['Recycle Bin', 'Deleted files stay until you empty it.'], ['Temp files', '%TEMP% and Windows Update leftovers.'], ['Games', 'Steam, Epic and Xbox libraries grow quietly.'], ['Developer folders', 'node_modules, build output and old SDKs.']],
};

const COLORS = ['var(--cyan)', 'var(--blue)', 'var(--purple)', 'var(--green)', 'var(--orange)'];
/** Map height. Large windows give it the height that is left. */
const mapHeight = () => (window.innerWidth >= 1600 ? Math.max(460, window.innerHeight - 400) : 460);

/** Boxes sized by space used. A click selects, a second click opens the folder. */
function Map({ items, rest, selected, onPick }: { items: ExplorerItem[]; rest?: { size: number; count: number }; selected?: string; onPick: (it: ExplorerItem) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(0);
  const [H, setH] = useState(mapHeight);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onResize = () => setH(mapHeight());
    window.addEventListener('resize', onResize);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);
  const shown = items.slice(0, 40);
  const other = items.slice(40).reduce((a, x) => a + x.size, 0) + (rest?.size ?? 0);
  const otherCount = Math.max(0, items.length - 40) + (rest?.count ?? 0);
  const boxes = useMemo(() => treemap([...shown.map((x) => x.size), other], w, H), [items, other, w, H]);
  return (
    <div ref={ref} style={{ position: 'relative', height: H }}>
      {boxes.map((b) => {
        const it = shown[b.index];
        const color = it ? COLORS[b.index % COLORS.length] : 'var(--muted)';
        const on = !!it && it.name === selected;
        const label = it?.name ?? `${otherCount.toLocaleString()} smaller items`;
        const size = it?.size ?? other;
        return (
          <button key={it?.name ?? '…'} disabled={!it} onClick={() => it && onPick(it)} title={`${label} · ${fmtBytes(size)}`} aria-label={`${label}, ${fmtBytes(size)}${it?.dir ? ', folder' : ''}`}
            style={{ position: 'absolute', left: b.x + 1.5, top: b.y + 1.5, width: Math.max(0, b.w - 3), height: Math.max(0, b.h - 3), boxSizing: 'border-box', padding: b.w > 60 && b.h > 30 ? 8 : 0, borderRadius: 7, textAlign: 'left', overflow: 'hidden', cursor: it ? 'pointer' : 'default', color: 'var(--ink)', font: 'inherit',
              background: `color-mix(in srgb, ${color} ${it?.dir ? 24 : 12}%, var(--panel))`, border: `${on ? 2 : 1}px solid color-mix(in srgb, ${color} ${on ? 100 : 45}%, transparent)`, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start' }}>
            {b.w > 60 && b.h > 30 && <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>{label}</span>}
            {b.w > 60 && b.h > 48 && <span className="mono sub" style={{ fontSize: 11 }}>{fmtBytes(size)}</span>}
          </button>
        );
      })}
    </div>
  );
}

export default function ExplorerPage() {
  const [path, setPath] = useState<string[]>([]);
  const [fast, setFast] = useState(true);
  const { data: d, error, refresh } = useSnapshot<ExplorerSnapshot>(meta.id, fast ? meta.refreshMs : 0, { path });
  const [settings] = useSettings();
  const { run, pending, result } = useAction(meta.id);
  const [sel, setSel] = useState<string>();
  // Refresh only while a scan is running; a finished scan does not change.
  useEffect(() => setFast(d?.state === 'scanning'), [d?.state]);

  if (error && !d) return <Empty title="Could not open disk space">{error}</Empty>;
  if (!d) return <PageSkeleton />;
  const start = async (p: string) => {
    setPath([]);
    setSel(undefined);
    await run('scan', { path: p });
    setFast(true);
    refresh();
  };
  const go = (p: string[]) => {
    setPath(p);
    setSel(undefined);
  };
  const v = d.view;
  const cur = v?.items.find((x) => x.name === sel);
  const pick = (it: ExplorerItem) => (it.dir && it.name === sel ? go([...path, it.name]) : setSel(it.name));
  const secs = ((d.finishedAt ?? Date.now()) - (d.startedAt ?? Date.now())) / 1000;
  const reveal = d.os === 'darwin' ? 'Show in Finder' : d.os === 'win32' ? 'Show in Explorer' : 'Show in folder';

  return (
    <Page crumb="Storage" title="What takes space" width="read" demo={settings.demoTelemetry}
      chips={<><span className="sub">Reads names and sizes only · never deletes anything</span>{d.state === 'done' && <Chip tone="green">{d.stats.files.toLocaleString()} files in {secs.toFixed(1)} s</Chip>}</>}
      actions={d.state === 'done' ? <><button className="btn" onClick={async () => { go([]); await run('clear'); refresh(); }}>Other place</button><button className="btn" onClick={() => start(d.root!)}>Scan again</button></> : undefined}>
      {d.state !== 'done' && d.state !== 'scanning' && (
        <>
          {d.state === 'error' && <Card className="alert" style={{ marginBottom: 12 }}>The scan stopped: {d.error}</Card>}
          <div className="section-title" style={{ marginTop: 0 }}>Where should Mantis look?</div>
          <div className="cards">
            {d.places.map((p) => (
              <Card key={p.path} onClick={() => start(p.path)}>
                <div className="row"><Icon name={p.label === 'Home folder' ? 'folder' : 'storage'} /><b>{p.label}</b></div>
                <div className="sub mono" style={{ marginTop: 6, overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.path}</div>
                <div className="sub" style={{ marginTop: 4 }}>{p.usedBytes !== undefined ? `${fmtBytes(p.usedBytes)} used` : 'Your own files — the quickest place to start'}</div>
              </Card>
            ))}
          </div>
          <div className="split fill spread" style={{ marginTop: 14, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', alignItems: 'stretch' }}>
            <Card>
              <div className="label">Drives</div>
              {d.places.filter((p) => p.totalBytes).map((p) => {
                const pct = (p.usedBytes! / p.totalBytes!) * 100;
                return (
                  <div key={p.path} style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="row" style={{ gap: 8 }}><Icon name="storage" size={16} /><span className="mono">{p.path}</span></span>
                      <span className="sub">{fmtBytes(p.usedBytes!)} of {fmtBytes(p.totalBytes!)} · {fmtBytes(p.totalBytes! - p.usedBytes!)} free</span>
                    </div>
                    <div style={{ marginTop: 8 }}><Meter pct={pct} color={pct > 90 ? 'var(--red)' : pct > 80 ? 'var(--orange)' : undefined} /></div>
                  </div>
                );
              })}
              <div className="label" style={{ marginTop: 14, flex: 'none' }}>How it works</div>
              {['Pick a place above. Mantis adds up every folder inside it.', 'Bigger boxes take more space. Click one to open it.', 'Show it in your file manager and decide there what to delete.'].map((t, i) => (
                <div key={i} className="row" style={{ gap: 10, alignItems: 'flex-start', padding: '5px 0' }}>
                  <span className="mono" style={{ color: 'var(--cyan)', width: 16, flex: 'none' }}>{i + 1}</span><span className="sub">{t}</span>
                </div>
              ))}
            </Card>
            <Card>
              <div className="label">Usual space hogs</div>
              {(HOGS[d.os] ?? HOGS.linux).map(([k, t]) => (
                <div key={k} style={{ padding: '9px 0', borderTop: '1px solid var(--line)' }}>
                  <b style={{ fontSize: 13 }}>{k}</b>
                  <div className="sub" style={{ marginTop: 2 }}>{t}</div>
                </div>
              ))}
            </Card>
          </div>
          {d.os === 'darwin' && <Card style={{ marginTop: 14 }}><span className="sub">macOS may ask whether Mantis can read your Desktop, Documents, Downloads or Photos. If you say no, those folders are skipped and the total is lower.</span></Card>}
        </>
      )}

      {d.state === 'scanning' && (
        <Card style={{ textAlign: 'center', padding: 40 }}>
          <Spinner />
          <div style={{ fontSize: 22, marginTop: 14 }} className="mono">{fmtBytes(d.stats.bytes)}</div>
          <div className="sub">{d.stats.files.toLocaleString()} files · {d.stats.folders.toLocaleString()} folders · {secs.toFixed(0)} s</div>
          <div className="sub mono" style={{ marginTop: 10, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.stats.current}</div>
          <button className="btn" style={{ marginTop: 16 }} disabled={!!pending} onClick={async () => { await run('stop'); refresh(); }}>Stop</button>
        </Card>
      )}

      {d.state === 'done' && v && (
        <div className="split" style={{ gridTemplateColumns: 'minmax(0, 1fr) 320px' }}>
          <div className="grid" style={{ alignContent: 'start' }}>
            <Card>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10, flexWrap: 'wrap' }}>
                <nav className="row" aria-label="Folder path" style={{ gap: 4, flexWrap: 'wrap' }}>
                  {[d.root!, ...path].map((p, i) => (
                    <span key={i} className="row" style={{ gap: 4 }}>
                      {i > 0 && <span className="sub">›</span>}
                      <button className="btn" style={{ padding: '3px 9px' }} disabled={i === path.length} onClick={() => go(path.slice(0, i))}>{p}</button>
                    </span>
                  ))}
                </nav>
                <span className="mono">{fmtBytes(v.size)}</span>
              </div>
              {v.items.length || v.rest ? <Map items={v.items} rest={v.rest} selected={sel} onPick={pick} /> : <div className="sub">This folder is empty or could not be read.</div>}
              <div className="sub" style={{ marginTop: 8 }}>Bigger box = more space. Click a folder to select it, click again to open it.</div>
            </Card>
          </div>
          <div className="grid" style={{ alignContent: 'start' }}>
            <Card>
              <div className="label">{cur ? 'Selected' : 'This folder'}</div>
              <div style={{ fontWeight: 600, margin: '8px 0', overflowWrap: 'anywhere' }}>{cur?.name ?? path[path.length - 1] ?? d.root}</div>
              <Rows rows={[['Space', fmtBytes(cur?.size ?? v.size)], ['Share of this folder', cur && v.size ? `${((cur.size / v.size) * 100).toFixed(1)}%` : '100%'], ['Files', (cur?.files ?? v.files).toLocaleString()]]} />
              <div className="row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
                {cur?.dir && <button className="btn primary" onClick={() => go([...path, cur.name])}>Open</button>}
                {(cur || path.length > 0) && <button className="btn" onClick={() => run('reveal', { path: cur ? [...path, cur.name] : path })}>{reveal}</button>}
              </div>
            </Card>
            <Card>
              <div className="label">Biggest here</div>
              <div className="grid" style={{ gap: 10, marginTop: 10 }}>
                {v.items.slice(0, 10).map((x) => (
                  <button key={x.name} onClick={() => pick(x)} style={{ all: 'unset', cursor: 'pointer', display: 'block' }}>
                    <span className="row" style={{ justifyContent: 'space-between', gap: 8 }}><span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.name}{x.dir ? '/' : ''}</span><span className="mono sub">{fmtBytes(x.size)}</span></span>
                    <Meter pct={v.size ? (x.size / v.size) * 100 : 0} color={x.name === sel ? 'var(--ink-2)' : undefined} />
                  </button>
                ))}
              </div>
            </Card>
            {d.stats.denied > 0 && <Card><span className="sub">{d.stats.denied.toLocaleString()} folder{d.stats.denied > 1 ? 's' : ''} could not be opened without permission, so the real total is higher.</span></Card>}
          </div>
        </div>
      )}
      <Toast message={result?.message || undefined} ok={result?.ok} />
    </Page>
  );
}
