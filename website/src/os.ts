import { REPO_URL } from '@mantis/core';
import desktop from '../../apps/desktop/package.json';

export type Os = 'windows' | 'macos' | 'linux';
export const VERSION: string = desktop.version;

export const OS_LABEL: Record<Os, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };

/** Best guess of the visitor's OS, used only to pick which download button comes first. */
export function detectOs(): Os {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const p = `${nav.userAgentData?.platform ?? ''} ${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (p.includes('mac')) return 'macos';
  if (p.includes('linux') || p.includes('x11') || p.includes('cros')) return 'linux';
  return 'windows';
}

const REPO = REPO_URL;

/** File names electron-builder gives the installers. Upload them to a GitHub release by hand. */
export const DOWNLOADS: Record<Os, { label: string; file: string; note: string }[]> = {
  windows: [
    { label: 'Installer (x64)', file: 'Mantis-{v}-win-x64.exe', note: 'Windows 10 and 11' },
    { label: 'Installer (ARM64)', file: 'Mantis-{v}-win-arm64.exe', note: 'Snapdragon PCs' },
    { label: 'Portable', file: 'Mantis-{v}-win-x64-portable.exe', note: 'No install' },
  ],
  macos: [{ label: 'Universal DMG', file: 'Mantis-{v}-mac-universal.dmg', note: 'Apple silicon and Intel, macOS 11+' }],
  linux: [
    { label: 'AppImage (x64)', file: 'Mantis-{v}-linux-x64.AppImage', note: 'Any distribution' },
    { label: '.deb', file: 'Mantis-{v}-linux-x64.deb', note: 'Debian, Ubuntu' },
    { label: '.rpm', file: 'Mantis-{v}-linux-x64.rpm', note: 'Fedora, openSUSE' },
  ],
};

export const RELEASES = `${REPO}/releases/latest`;
export const downloadUrl = (file: string) => `${REPO}/releases/download/v${VERSION}/${file.replace('{v}', VERSION)}`;
export const SOURCE = REPO;
