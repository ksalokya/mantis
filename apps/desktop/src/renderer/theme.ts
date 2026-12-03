import { useEffect, useState } from 'react';
import type { OsInfo, Settings } from '@mantis/core';
import { setRefreshScale } from '@mantis/ui';

/**
 * Applies Light / Dark / Auto. Auto follows the OS appearance on Windows, macOS and Linux
 * (Electron's nativeTheme drives prefers-color-scheme) and updates live when the OS switches.
 */
export function useTheme(settings: Settings) {
  const [os, setOs] = useState<OsInfo>();
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);

  useEffect(() => {
    window.mantis.osInfo().then(setOs);
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemDark(mq.matches);
    mq.addEventListener('change', onChange);
    const off = window.mantis.onAppearanceChanged((a) => setSystemDark(a === 'dark'));
    return () => {
      mq.removeEventListener('change', onChange);
      off();
    };
  }, []);

  const theme = settings.theme === 'auto' ? (systemDark ? 'dark' : 'light') : settings.theme;

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.os = os?.os ?? '';
    const more = window.matchMedia('(prefers-contrast: more)').matches || window.matchMedia('(forced-colors: active)').matches;
    root.dataset.contrast = settings.followHighContrast && more ? 'more' : '';
    root.dataset.accent = settings.accent === 'system' ? 'cyan' : settings.accent;
    setRefreshScale(settings.refreshMs / 1000);
  }, [theme, os, settings.followHighContrast, settings.accent, settings.refreshMs]);

  return { theme, os };
}
