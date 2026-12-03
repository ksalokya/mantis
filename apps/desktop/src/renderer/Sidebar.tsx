import { SCREEN_GROUP_LABELS, type OsInfo, type ScreenGroup } from '@mantis/core';
import { Icon, Logo } from '@mantis/ui';
import type { ScreenEntry } from './screens';

const GROUPS: ScreenGroup[] = ['monitor', 'cooling', 'system', 'tools'];

export function Sidebar({ screens, active, onSelect, demo, os, alerts, collapsed, onToggle }: { screens: ScreenEntry[]; active: string; onSelect: (id: string) => void; demo: boolean; os?: OsInfo; alerts?: number; collapsed: boolean; onToggle: () => void }) {
  return (
    <aside className="m-side" aria-label="Main navigation">
      <div className="sb-head" style={{ paddingTop: os?.os === 'macos' ? 22 : 2 }}>
        <Logo />
      </div>
      <nav className="sb-nav">
        {GROUPS.map((g) => {
          const items = screens.filter((s) => s.meta.group === g);
          if (!items.length) return null;
          return (
            <div key={g} className="sb-list">
              <div className="sb-group sb-hide">{SCREEN_GROUP_LABELS[g]}</div>
              <div className="sb-sep" aria-hidden="true" />
              {items.map(({ meta }) => (
                <button key={meta.id} className="sb-item" aria-current={meta.id === active ? 'page' : undefined} title={meta.title} onClick={() => onSelect(meta.id)}>
                  <Icon name={meta.icon} size={26} />
                  <span className="sb-hide" style={{ flex: 1 }}>{meta.title}</span>
                  {meta.id === 'diagnostics' && !!alerts && <span className="sb-badge sb-hide">{alerts}</span>}
                </button>
              ))}
            </div>
          );
        })}
      </nav>
      {demo && (
        <div className="card sb-hide" style={{ padding: '8px 12px', fontSize: 11.5 }}>
          <div className="row" style={{ color: 'var(--orange)', fontWeight: 600 }}><span className="dot" /> Demo telemetry</div>
          <div className="sub sb-demo-note" style={{ marginTop: 4 }}>All readings are simulated. Turn this off in Settings.</div>
        </div>
      )}
      {/* Collapse arrow lives at the bottom, next to the version. */}
      <div className="sb-foot">
        <span className="mono sub sb-hide" style={{ fontSize: 10.5 }}>
          Mantis 0.9 · {os?.os === 'macos' ? 'macOS' : os?.os === 'windows' ? 'Windows' : os?.os === 'linux' ? 'Linux' : ''}
        </span>
        <button className="sb-toggle" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ transform: collapsed ? 'rotate(180deg)' : undefined, transition: 'transform .2s' }}>
            <path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </aside>
  );
}
