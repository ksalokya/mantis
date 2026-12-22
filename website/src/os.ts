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

/**
 * File names the release workflow (.github/workflows/release.yml) uploads to the GitHub release.
 * electron-builder spells the arch the way each package format expects, so Linux names differ.
 */
export const DOWNLOADS: Record<Os, { label: string; file: string; note: string }[]> = {
  windows: [
    { label: 'Installer (x64)', file: 'Mantis-{v}-win-x64.exe', note: 'Windows 10 and 11, Intel and AMD' },
    { label: 'Installer (ARM64)', file: 'Mantis-{v}-win-arm64.exe', note: 'Windows 11 on ARM' },
  ],
  macos: [{ label: 'DMG (Universal)', file: 'Mantis-{v}-mac-universal.dmg', note: 'Apple silicon and Intel, macOS 11+' }],
  linux: [
    { label: 'AppImage (x64)', file: 'Mantis-{v}-linux-x86_64.AppImage', note: 'Any distribution' },
    { label: 'AppImage (ARM64)', file: 'Mantis-{v}-linux-arm64.AppImage', note: 'Any distribution' },
    { label: '.deb (x64)', file: 'Mantis-{v}-linux-amd64.deb', note: 'Debian, Ubuntu' },
    { label: '.deb (ARM64)', file: 'Mantis-{v}-linux-arm64.deb', note: 'Debian, Ubuntu' },
    { label: '.rpm (x64)', file: 'Mantis-{v}-linux-x86_64.rpm', note: 'Fedora' },
    { label: '.rpm (ARM64)', file: 'Mantis-{v}-linux-aarch64.rpm', note: 'Fedora' },
  ],
};

export const RELEASES = `${REPO}/releases/latest`;
export const downloadUrl = (file: string) => `${REPO}/releases/download/v${VERSION}/${file.replace('{v}', VERSION)}`;
export const SOURCE = REPO;
