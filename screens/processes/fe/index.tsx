import { useMemo, useState } from 'react';
import { DASH, fmtBytes, fmtNum, fmtRate, valueOf, type ProcessInfo } from '@mantis/core';
import { Card, Chip, Empty, Page, PageSkeleton, Rows, Segmented, Sparkline, Toast, useAction, useSeries, useSettings, useSnapshot } from '@mantis/ui';
import type { ProcessesSnapshot } from '../be';
import { meta } from '../meta';

type Filter = 'all' | 'apps' | 'background' | 'high';
type SortKey = 'name' | 'pid' | 'cpuPct' | 'memBytes' | 'disk' | 'net' | 'threads';
type Mode = 'list' | 'tree';

const COLS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' }, { key: 'pid', label: 'PID' }, { key: 'cpuPct', label: 'CPU' },
  { key: 'memBytes', label: 'Memory' }, { key: 'disk', label: 'Disk' }, { key: 'net', label: 'Network' }, { key: 'threads', label: 'Threads' },
];

const sortVal = (p: ProcessInfo, k: SortKey): number | string =>
  k === 'name' ? p.name.toLowerCase() : k === 'disk' ? valueOf(p.diskBytesPerSec) ?? -1 : k === 'net' ? valueOf(p.netBytesPerSec) ?? -1 : k === 'threads' ? valueOf(p.threads) ?? -1 : (p[k] as number);

export default function ProcessesPage() {
  const { data: d, error, refresh } = useSnapshot<ProcessesSnapshot>(meta.id, meta.refreshMs);
  const [settings] = useSettings();
  const { run, pending, result } = useAction(meta.id);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [mode, setMode] = useState<Mode>('list');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'cpuPct', desc: true });
  const [selPid, setSelPid] = useState<number>();

  const rows = useMemo(() => {
    if (!d) return [];
    let list = d.processes;
    if (q) list = list.filter((p) => `${p.name} ${p.pid} ${p.path ?? ''}`.toLowerCase().includes(q.toLowerCase()));
    if (filter === 'apps') list = list.filter((p) => !p.protected && p.memBytes > 30 * 2 ** 20);
    if (filter === 'background') list = list.filter((p) => p.protected || p.memBytes <= 30 * 2 ** 20);
    if (filter === 'high') list = list.filter((p) => p.cpuPct > 5);
    const sorted = [...list].sort((a, b) => {
      const x = sortVal(a, sort.key), y = sortVal(b, sort.key);
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1);
    });
    if (mode === 'list') return sorted.map((p) => ({ p, depth: 0 }));
    const byParent = new Map<number, ProcessInfo[]>();
    const pids = new Set(sorted.map((p) => p.pid));
    for (const p of sorted) {
      const parent = pids.has(p.ppid) && p.ppid !== p.pid ? p.ppid : 0;
      byParent.set(parent, [...(byParent.get(parent) ?? []), p]);
    }
    const out: { p: ProcessInfo; depth: number }[] = [];
    const walk = (pid: number, depth: number) => (byParent.get(pid) ?? []).forEach((c) => { out.push({ p: c, depth }); if (depth < 12) walk(c.pid, depth + 1); });
    walk(0, 0);
    return out;
  }, [d, q, filter, sort, mode]);

  const sel = d?.processes.find((p) => p.pid === selPid) ?? rows[0]?.p;
  const selCpu = useSeries(sel?.cpuPct, 60, d);
  const selMem = useSeries(sel?.memBytes, 60, d);

  if (error && !d) return <Empty title="Could not list processes">{error}</Empty>;
  if (!d) return <PageSkeleton />;

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!sel) return;
    await run(action, { pid: sel.pid, name: sel.name, path: sel.path, ...extra });
    refresh();
  };
  const details = sel ? `${sel.name}\nPID ${sel.pid}\nParent ${sel.ppid}\nPath ${sel.path ?? '—'}\nUser ${sel.user ?? '—'}\nCPU ${sel.cpuPct.toFixed(1)}%\nMemory ${fmtBytes(sel.memBytes)}` : '';

  return (
    <Page crumb="Monitor" title="Processes" demo={settings.demoTelemetry}
      chips={<><span className="sub mono">{d.totals.count} processes{d.totals.threads ? ` · ${fmtNum(d.totals.threads)} threads` : ''}{d.totals.handles ? ` · ${fmtNum(d.totals.handles)} handles` : ''}</span><Chip tone="green"><span className="dot" /> Live</Chip></>}
      actions={<Segmented label="View" value={mode} onChange={setMode} options={[{ value: 'list', label: 'List' }, { value: 'tree', label: 'Tree' }]} />}>
      <div className="row" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        <input aria-label="Search processes" placeholder="Search name, PID, path…" value={q} onChange={(e: { target: { value: string } }) => setQ(e.target.value)}
          style={{ flex: '1 1 260px', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 9, padding: '8px 12px', color: 'var(--ink)' }} />
        <Segmented label="Filter" value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'apps', label: 'Apps' }, { value: 'background', label: 'Background' }, { value: 'high', label: 'High CPU' }]} />
      </div>
      <div className="split proc-split" style={{ gridTemplateColumns: 'minmax(0, 1fr) 300px' }}>
        <Card className="proc-table" style={{ padding: 0, overflow: 'auto' }}>
          <table className="table">
            <thead><tr>{COLS.map((c) => (
              <th key={c.key} style={{ cursor: 'pointer' }} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : c.key !== 'name' }))}>
                {c.label}{sort.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : ''}
              </th>))}<th>Priority</th></tr></thead>
            <tbody>
              {rows.slice(0, 400).map(({ p, depth }) => (
                <tr key={p.pid} aria-selected={sel?.pid === p.pid} onClick={() => setSelPid(p.pid)} style={{ cursor: 'pointer' }}>
                  <td style={{ paddingLeft: 10 + depth * 14, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{depth ? '└ ' : ''}{p.name}{p.protected && <span className="sub"> · system</span>}</td>
                  <td className="mono sub">{p.pid}</td>
                  <td className="mono" style={{ color: p.cpuPct > 25 ? 'var(--orange)' : 'var(--cyan)' }}>{p.cpuPct.toFixed(1)}%</td>
                  <td className="mono">{fmtBytes(p.memBytes)}</td>
                  <td className="mono" title={p.diskBytesPerSec.state !== 'ok' ? p.diskBytesPerSec.reason : undefined}>{p.diskBytesPerSec.state === 'ok' ? fmtRate(p.diskBytesPerSec.value) : DASH}</td>
                  <td className="mono" title={p.netBytesPerSec.state !== 'ok' ? p.netBytesPerSec.reason : undefined}>{p.netBytesPerSec.state === 'ok' ? fmtRate(p.netBytesPerSec.value) : DASH}</td>
                  <td className="mono">{valueOf(p.threads) ?? DASH}</td>
                  <td>{valueOf(p.priority) ?? DASH}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 400 && <div className="sub" style={{ padding: 10 }}>Showing 400 of {rows.length}. Search to narrow down.</div>}
        </Card>
        {sel && (
          <Card className="proc-detail">
            <div className="row" style={{ justifyContent: 'space-between' }}><b>{sel.name}</b><span className="mono sub">PID {sel.pid}</span></div>
            <div className="mono sub" style={{ wordBreak: 'break-all', margin: '6px 0' }}>{sel.path ?? 'Path not readable'}</div>
            <Sparkline values={selCpu} min={0} max={100} />
            <Sparkline values={selMem} color="var(--blue)" dashed />
            <div className="sub" style={{ marginBottom: 10 }}>CPU solid · memory dashed · this session</div>
            <Rows rows={[['User', sel.user ?? DASH], ['Parent PID', String(sel.ppid)], ['CPU', `${sel.cpuPct.toFixed(1)}%`], ['Memory', fmtBytes(sel.memBytes)], ['Threads', String(valueOf(sel.threads) ?? DASH)], ['Handles', String(valueOf(sel.handles) ?? DASH)]]} />
            <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 14 }}>
              <button className="btn" disabled={!!pending || sel.protected} onClick={() => act('end')}>End task</button>
              <button className="btn" disabled={!!pending || sel.protected} onClick={() => act('suspend', { suspend: true })}>Suspend</button>
              <button className="btn" disabled={!!pending || sel.protected} title="Continue a suspended process" onClick={() => act('resume')}>Resume</button>
              <select className="btn" aria-label="Priority" disabled={!!pending || sel.protected} value="" onChange={(e: { target: { value: string } }) => e.target.value && act('priority', { priority: e.target.value })}>
                <option value="">Priority…</option><option value="low">Low</option><option value="below">Below normal</option><option value="normal">Normal</option><option value="above">Above normal</option><option value="high">High</option>
              </select>
              <button className="btn" disabled={!sel.path} onClick={() => act('reveal')}>Open location</button>
              <button className="btn" onClick={() => run('copy', { text: details })}>Copy details</button>
              <button className="btn danger" style={{ gridColumn: '1 / -1' }} disabled={!!pending || sel.protected} onClick={() => act('forceEnd')}>Force end</button>
            </div>
            <div className="sub" style={{ marginTop: 10 }}>Actions run with your current rights and always ask first. System processes need an administrator tool.</div>
          </Card>
        )}
      </div>
      <Toast message={result?.message} ok={result?.ok} />
    </Page>
  );
}
