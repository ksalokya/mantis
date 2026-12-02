/** Lists what starts with the computer. Reads files and registry keys only — nothing here changes an entry. */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { basename, join } from 'node:path';
import { ok, unavailable, unsupported, type StartupApp, type StartupList } from '@mantis/core';
import { approvedEnabled, exeFromCommand, launchdName, parseBlame, parseDesktopEntry, parseLaunchctlDisabled, parseLaunchdPlist } from './parse/startup';
import { asArray, powershellJson, run } from './util';

const list = (dir: string) => fs.readdir(dir).catch(() => [] as string[]);

async function mac(): Promise<StartupList> {
  const home = os.homedir();
  const uid = process.getuid?.() ?? 501;
  const [userOff, sysOff] = await Promise.all([
    run('launchctl', ['print-disabled', `gui/${uid}`], 4000).then(parseLaunchctlDisabled, () => new Map<string, boolean>()),
    run('launchctl', ['print-disabled', 'system'], 4000).then(parseLaunchctlDisabled, () => new Map<string, boolean>()),
  ]);
  const dirs: { dir: string; source: string; scope: StartupApp['scope']; off: Map<string, boolean> }[] = [
    { dir: join(home, 'Library/LaunchAgents'), source: 'Launch agent (you)', scope: 'user', off: userOff },
    { dir: '/Library/LaunchAgents', source: 'Launch agent (everyone)', scope: 'computer', off: userOff },
    { dir: '/Library/LaunchDaemons', source: 'Background service', scope: 'computer', off: sysOff },
  ];
  const apps: StartupApp[] = [];
  let unread = 0;
  for (const d of dirs) {
    for (const f of (await list(d.dir)).filter((x) => x.endsWith('.plist'))) {
      const file = join(d.dir, f);
      let xml = await fs.readFile(file, 'utf8').catch(() => '');
      // Binary plists are converted by macOS' own tool.
      if (xml.startsWith('bplist')) xml = await run('plutil', ['-convert', 'xml1', '-o', '-', file], 3000).catch(() => '');
      if (!xml) {
        unread++;
        continue;
      }
      const j = parseLaunchdPlist(xml);
      if (!j.runAtLoad) continue; // only runs on a timer or on demand
      const label = j.label ?? f.replace(/\.plist$/, '');
      apps.push({
        id: file, name: launchdName(label, j.program), path: j.program, source: d.source, location: file, scope: d.scope, kind: 'background',
        enabled: ok(!(d.off.get(label) ?? j.disabled)),
        startMs: unsupported('macOS does not report how long each item takes'),
      });
    }
  }
  const notes = ['Apps you added under System Settings › General › Login Items are not listed: macOS only shows those to an app after an extra permission, which Mantis does not ask for. Use the button to see them.'];
  if (unread) notes.push(`${unread} item${unread > 1 ? 's' : ''} could not be read without admin rights.`);
  return { apps, notes };
}

async function linux(): Promise<StartupList> {
  const apps: StartupApp[] = [];
  const config = process.env.XDG_CONFIG_HOME || join(os.homedir(), '.config');
  // A file in the user's folder overrides the system one of the same name.
  const seen = new Set<string>();
  for (const d of [{ dir: join(config, 'autostart'), scope: 'user' as const }, { dir: '/etc/xdg/autostart', scope: 'computer' as const }]) {
    for (const f of (await list(d.dir)).filter((x) => x.endsWith('.desktop'))) {
      if (seen.has(f)) continue;
      seen.add(f);
      const file = join(d.dir, f);
      const e = parseDesktopEntry(await fs.readFile(file, 'utf8').catch(() => ''));
      apps.push({ id: file, name: e.name ?? f.replace(/\.desktop$/, ''), path: e.exec?.split(/\s+/)[0], source: 'Autostart', location: file, scope: d.scope, kind: 'app', enabled: ok(e.enabled), startMs: unsupported('Only services are timed') });
    }
  }
  for (const user of [true, false]) {
    const flag = user ? ['--user'] : [];
    const [units, blame] = await Promise.all([
      run('systemctl', [...flag, 'list-unit-files', '--type=service', '--state=enabled', '--no-legend', '--no-pager'], 4000).catch(() => ''),
      run('systemd-analyze', [...flag, 'blame', '--no-pager'], 4000).then(parseBlame, () => new Map<string, number>()),
    ]);
    for (const line of units.split('\n')) {
      const unit = line.trim().split(/\s+/)[0];
      if (!unit?.endsWith('.service')) continue;
      const ms = blame.get(unit);
      apps.push({ id: `systemd:${user ? 'user' : 'system'}:${unit}`, name: unit.replace(/\.service$/, ''), source: user ? 'User service' : 'System service', location: unit, scope: user ? 'user' : 'computer', kind: 'background', enabled: ok(true), startMs: ms !== undefined ? ok(ms) : unavailable('Not timed at the last start') });
    }
  }
  return { apps, notes: apps.length ? [] : ['No autostart entries or enabled services were found.'] };
}

const WIN = `
$out = @()
$keys = @(
  @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','user','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'),
  @('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','computer','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'),
  @('HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run','computer','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32')
)
foreach ($k in $keys) {
  $item = Get-Item $k[0] -ErrorAction SilentlyContinue
  if ($item) { $ap = Get-Item $k[2] -ErrorAction SilentlyContinue
    foreach ($n in $item.GetValueNames()) { if ($n) { $b = $null; if ($ap) { $v = $ap.GetValue($n); if ($v) { $b = [int]$v[0] } }
      $out += [pscustomobject]@{ name=$n; cmd=[string]$item.GetValue($n); where=$k[0]; scope=$k[1]; b=$b; src='reg' } } } }
}
$dirs = @(
  @([Environment]::GetFolderPath('Startup'),'user','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder'),
  @([Environment]::GetFolderPath('CommonStartup'),'computer','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder')
)
$sh = New-Object -ComObject WScript.Shell
foreach ($d in $dirs) { if ($d[0]) { $ap = Get-Item $d[2] -ErrorAction SilentlyContinue
  foreach ($f in (Get-ChildItem $d[0] -File -ErrorAction SilentlyContinue)) { if ($f.Name -ne 'desktop.ini') {
    $t = $f.FullName; if ($f.Extension -eq '.lnk') { $l = $sh.CreateShortcut($f.FullName).TargetPath; if ($l) { $t = $l } }
    $b = $null; if ($ap) { $v = $ap.GetValue($f.Name); if ($v) { $b = [int]$v[0] } }
    $out += [pscustomobject]@{ name=$f.BaseName; cmd=('"' + $t + '"'); where=$f.FullName; scope=$d[1]; b=$b; src='folder' } } } }
}
ConvertTo-Json -InputObject @($out) -Compress`;

async function windows(): Promise<StartupList> {
  const rows = asArray(await powershellJson<any>(WIN, 15_000));
  return {
    apps: rows.map((r: any) => ({
      id: `${r.where}|${r.name}`, name: String(r.name), path: exeFromCommand(String(r.cmd ?? '')), source: r.src === 'reg' ? 'Registry Run key' : 'Startup folder', location: String(r.where),
      scope: r.scope === 'user' ? 'user' as const : 'computer' as const, kind: 'app' as const, enabled: ok(approvedEnabled(r.b)),
      startMs: unavailable('Windows only shows startup impact in Task Manager'),
    })),
    notes: ['Store apps and scheduled tasks can also start with Windows. Those are listed in Windows Settings › Apps › Startup.'],
  };
}

export async function readStartupApps(): Promise<StartupList> {
  const r = await (process.platform === 'darwin' ? mac() : process.platform === 'win32' ? windows() : linux());
  r.apps.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return r;
}

/** For matching a startup entry to a running process. */
export const programName = (path: string) => basename(path.replace(/\\/g, '/')).toLowerCase();
