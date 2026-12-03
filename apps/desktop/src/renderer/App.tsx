import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Empty, Icon, PageSkeleton, useBalancedGrids, useSettings, useSnapshot } from '@mantis/ui';
import { SCREENS } from './screens';
import { Sidebar } from './Sidebar';
import { useTheme } from './theme';

class ScreenBoundary extends Component<{ children: ReactNode; id: string }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(e: Error) {
    return { error: e.message };
  }
  render() {
    return this.state.error ? <Empty title="This screen hit an error">{this.state.error}</Empty> : this.props.children;
  }
}

const startScreen = () => {
  const h = location.hash.replace('#', '');
  return SCREENS.some((s) => s.meta.id === h && !s.meta.popup) ? h : SCREENS[0]?.meta.id ?? '';
};

/** Child screens (meta.parent) show as tabs at the top of their parent screen. */
function HostTabs({ hostId, active, onSelect }: { hostId: string; active: string; onSelect: (id: string) => void }) {
  const host = SCREENS.find((s) => s.meta.id === hostId);
  const tabs = [host, ...SCREENS.filter((s) => s.meta.parent === hostId)].filter((s): s is NonNullable<typeof s> => !!s);
  if (tabs.length < 2) return null;
  return (
    <div className="host-tabs" role="tablist" aria-label={host?.meta.title}>
      {tabs.map(({ meta }) => (
        <button key={meta.id} role="tab" aria-selected={meta.id === active} className="host-tab" onClick={() => onSelect(meta.id)}>
          <Icon name={meta.icon} /> {meta.tabLabel ?? meta.title}
        </button>
      ))}
    </div>
  );
}

/** Overlay (#hud) and tray mini view (#mini): one screen, no sidebar, and none of the main window's polling. */
function Popup({ id, hud }: { id: string; hud?: boolean }) {
  const [settings] = useSettings();
  useTheme(settings);
  const s = SCREENS.find((x) => x.meta.id === id);
  return s ? <Suspense fallback={null}><s.Page hud={hud} /></Suspense> : null;
}

export function App() {
  if (location.hash === '#hud') return <Popup id="overlay" hud />;
  if (location.hash === '#mini') return <Popup id="mini" />;
  return <Shell />;
}

function Shell() {
  const [settings, setSettings] = useSettings();
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1366);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < 1366);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const collapsed = settings.sidebar === 'icons' || (settings.sidebar === 'auto' && narrow);
  const { os } = useTheme(settings);
  const [active, setActive] = useState(startScreen);
  const mainRef = useRef<HTMLElement | null>(null);
  useBalancedGrids(mainRef);
  const hasDiag = SCREENS.some((s) => s.meta.id === 'diagnostics');
  const diag = useSnapshot<{ alerts: { severity: string }[] }>(hasDiag ? 'diagnostics' : '', hasDiag ? 15000 : 0);

  useEffect(() => {
    const go = (e: Event) => setActive((e as CustomEvent<string>).detail);
    const fromHash = () => {
      const h = location.hash.replace('#', '');
      if (SCREENS.some((s) => s.meta.id === h)) setActive(h);
    };
    window.addEventListener('mantis:navigate', go);
    window.addEventListener('hashchange', fromHash);
    return () => {
      window.removeEventListener('mantis:navigate', go);
      window.removeEventListener('hashchange', fromHash);
    };
  }, []);
  useEffect(() => {
    history.replaceState(null, '', `#${active}`);
  }, [active]);


  const screen = SCREENS.find((s) => s.meta.id === active);
  const alerts = diag.data?.alerts.filter((a) => a.severity !== 'info').length;
  const hostId = screen?.meta.parent ?? active;

  return (
    <div className="m-shell" data-sidebar={settings.sidebar} data-collapsed={String(collapsed)} data-size={String(settings.interfaceSize)}>
      <Sidebar screens={SCREENS.filter((s) => !s.meta.parent && !s.meta.popup)} active={hostId} onSelect={setActive} demo={settings.demoTelemetry} os={os} alerts={alerts}
        collapsed={collapsed} onToggle={() => setSettings({ sidebar: collapsed ? 'expanded' : 'icons' })} />
      <main className="m-main" id={`screen-${active}`} ref={mainRef}>
        <HostTabs hostId={hostId} active={active} onSelect={setActive} />
        {screen ? (
          <ScreenBoundary key={active} id={active}>
            <Suspense fallback={<PageSkeleton />}>
              <screen.Page />
            </Suspense>
          </ScreenBoundary>
        ) : (
          <Empty title="No screens registered" />
        )}
      </main>
    </div>
  );
}
