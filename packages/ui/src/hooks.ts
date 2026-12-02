import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, type ActionResult, type Settings } from '@mantis/core';

let refreshScale = 1;
/** Settings › Refresh interval scales every screen's own cadence (1 s screens follow it exactly). */
export const setRefreshScale = (s: number) => {
  refreshScale = Math.max(0.5, Math.min(5, s));
};

/**
 * Asks the screen's backend for a snapshot, then again every refreshMs while the window is visible.
 * Keeps the last good snapshot on screen if one refresh fails.
 */
export function useSnapshot<T>(screenId: string, refreshMs: number, params?: Record<string, unknown>) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const key = JSON.stringify(params ?? {});
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    if (!screenId) return;
    try {
      const snap = await window.mantis.snapshot<T>(screenId, params);
      if (alive.current) {
        setData(snap);
        setError(undefined);
      }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenId, key]);

  useEffect(() => {
    alive.current = true;
    refresh();
    if (!refreshMs) return () => { alive.current = false; };
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, refreshMs * refreshScale);
    return () => {
      alive.current = false;
      clearInterval(t);
    };
  }, [refresh, refreshMs]);

  return { data, error, loading: data === undefined && !error, refresh };
}

/** Rolling buffer for sparklines. Missing readings are kept as gaps (undefined). */
export function useSeries(value: number | undefined, length = 60, tick?: unknown): (number | undefined)[] {
  const [series, setSeries] = useState<(number | undefined)[]>([]);
  useEffect(() => {
    // Skip the moments before the first reading, so charts start at the left edge instead of after a blank gap.
    setSeries((s) => (!s.length && value === undefined ? s : [...s.slice(-(length - 1)), value]));
    // tick lets callers push one sample per snapshot even if the value is unchanged
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick ?? value]);
  return series;
}

/** Several named series at once, keyed by id (cores, fans, adapters). */
export function useSeriesMap(values: Record<string, number | undefined>, length = 60, tick?: unknown) {
  const [map, setMap] = useState<Record<string, (number | undefined)[]>>({});
  useEffect(() => {
    setMap((m) => {
      const next: Record<string, (number | undefined)[]> = {};
      for (const [k, v] of Object.entries(values)) next[k] = !m[k]?.length && v === undefined ? [] : [...(m[k] ?? []).slice(-(length - 1)), v];
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  return map;
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => Promise<void>] {
  const [s, setS] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => {
    window.mantis.getSettings().then(setS);
    return window.mantis.onSettingsChanged(setS);
  }, []);
  const patch = useCallback(async (p: Partial<Settings>) => setS(await window.mantis.setSettings(p)), []);
  return [s, patch];
}

/**
 * Runs a side-effecting action on the screen's backend.
 * The main process shows its own confirmation dialog first; cancelling returns ok:false.
 */
export function useAction(screenId: string) {
  const [pending, setPending] = useState<string>();
  const [result, setResult] = useState<ActionResult>();
  const run = useCallback(
    async (action: string, args?: unknown) => {
      setPending(action);
      try {
        const r = await window.mantis.action(screenId, action, args);
        setResult(r);
        setTimeout(() => setResult(undefined), 4000);
        return r;
      } finally {
        setPending(undefined);
      }
    },
    [screenId],
  );
  return { run, pending, result };
}

/** Opens another screen, e.g. a hotspot on Overview opening the CPU screen. */
export const navigate = (screenId: string) => window.dispatchEvent(new CustomEvent('mantis:navigate', { detail: screenId }));

/** The OS Mantis runs on, read once — used to tailor help text in empty states. */
export function useOsName(): 'windows' | 'macos' | 'linux' | undefined {
  const [os, setOs] = useState<'windows' | 'macos' | 'linux'>();
  useEffect(() => {
    window.mantis.osInfo().then((o) => setOs(o.os)).catch(() => undefined);
  }, []);
  return os;
}

/** Step-by-step help for missing temperature and fan sensors, per OS. */
export function sensorSteps(os: 'windows' | 'macos' | 'linux' | undefined): string[] {
  if (os === 'windows') return [
    'Install LibreHardwareMonitor (free and open source).',
    'Run it as administrator and leave it open in the tray.',
    'Come back here — Mantis reads its sensors automatically within a few seconds.',
  ];
  if (os === 'linux') return [
    'Install lm-sensors (for example: sudo apt install lm-sensors).',
    'Run sudo sensors-detect and accept the suggested drivers.',
    'Restart Mantis. Sensors appear under /sys/class/hwmon.',
  ];
  if (os === 'macos') return [
    'macOS keeps temperature and fan sensors behind the SMC.',
    'Reading them needs a signed helper with admin rights, which Mantis does not install.',
    'Load, memory, storage, network and battery still work normally.',
  ];
  return [];
}

/**
 * Balances every ".cards" grid inside root: as many columns as fit, then spread the items so
 * rows are even (16 cores → 2 rows of 8, not 13 + 3) and cards always fill the full width.
 */
export function useBalancedGrids(root: { current: HTMLElement | null }) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let frame = 0;
    const layout = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        el.querySelectorAll<HTMLElement>('.cards').forEach((g) => {
          const n = g.children.length;
          if (!n) return;
          const dense = g.classList.contains('dense');
          const min = dense ? 128 : 240;
          const gap = dense ? 8 : 12;
          const fit = Math.max(1, Math.floor((g.clientWidth + gap) / (min + gap)));
          const rows = Math.ceil(n / fit);
          const cols = Math.ceil(n / rows);
          const want = `repeat(${cols}, minmax(0, 1fr))`;
          if (g.style.gridTemplateColumns !== want) g.style.gridTemplateColumns = want;
        });
      });
    };
    const ro = new ResizeObserver(layout);
    ro.observe(el);
    const mo = new MutationObserver(layout);
    mo.observe(el, { childList: true, subtree: true });
    layout();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
    };
  }, [root]);
}
