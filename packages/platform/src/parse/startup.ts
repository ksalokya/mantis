/** Pure parsers for startup entries on each OS. */

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export interface LaunchdJob {
  label?: string;
  program?: string;
  runAtLoad: boolean;
  disabled: boolean;
}

/** A launchd job file (XML plist). Only the few keys Mantis shows. */
export function parseLaunchdPlist(xml: string): LaunchdJob {
  const str = (k: string) => {
    const m = xml.match(new RegExp(`<key>${k}</key>\\s*<string>([^<]*)</string>`));
    return m ? unxml(m[1]) : undefined;
  };
  const bool = (k: string) => new RegExp(`<key>${k}</key>\\s*<true\\s*/>`).test(xml);
  const args = xml.match(/<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>/);
  // KeepAlive (true or a dictionary of conditions) also starts the job at sign-in.
  const keepAlive = bool('KeepAlive') || /<key>KeepAlive<\/key>\s*<dict>/.test(xml);
  return { label: str('Label'), program: str('Program') ?? str('BundleProgram') ?? (args ? unxml(args[1]) : undefined), runAtLoad: bool('RunAtLoad') || keepAlive, disabled: bool('Disabled') };
}

/** `launchctl print-disabled gui/501`: "label" => disabled | enabled (older macOS: true | false). */
export function parseLaunchctlDisabled(text: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const m of text.matchAll(/"([^"]+)"\s*=>\s*(disabled|enabled|true|false)/g)) out.set(m[1], m[2] === 'disabled' || m[2] === 'true');
  return out;
}

/** A name people recognise: the .app the program lives in, else the last part of the label. */
export function launchdName(label: string, program?: string): string {
  const app = program?.match(/\/([^/]+)\.app\//)?.[1];
  if (app) return app;
  const parts = label.split('.').filter((p) => !/^(agent|daemon|helper|launcher|plist)$/i.test(p));
  return parts[parts.length - 1] || label;
}

export interface DesktopEntry {
  name?: string;
  exec?: string;
  enabled: boolean;
}

/** An XDG autostart .desktop file. */
export function parseDesktopEntry(text: string): DesktopEntry {
  const sect = text.split(/^\[/m).find((s) => s.startsWith('Desktop Entry]')) ?? '';
  const f = (k: string) => sect.match(new RegExp(`^${k}\\s*=\\s*(.*)$`, 'm'))?.[1].trim();
  return { name: f('Name'), exec: f('Exec'), enabled: f('Hidden') !== 'true' && f('X-GNOME-Autostart-enabled') !== 'false' };
}

/** `systemd-analyze blame` / `--user`: "  1min 2.345s foo.service". Gives milliseconds per unit. */
export function parseBlame(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^((?:[\d.]+(?:h|min|ms|us|s)\s+)+)(\S+)$/);
    if (!m) continue;
    let ms = 0;
    for (const p of m[1].matchAll(/([\d.]+)(h|min|ms|us|s)/g)) ms += Number(p[1]) * { h: 3_600_000, min: 60_000, s: 1000, ms: 1, us: 0.001 }[p[2] as 'h' | 'min' | 's' | 'ms' | 'us'];
    out.set(m[2], ms);
  }
  return out;
}

/** The program out of a Windows Run command: quoted path, or everything up to .exe. */
export function exeFromCommand(cmd: string): string {
  const q = cmd.match(/^\s*"([^"]+)"/);
  if (q) return q[1];
  return (cmd.match(/^\s*(.+?\.(?:exe|bat|cmd|com|vbs|ps1|lnk))(?:\s|,|$)/i)?.[1] ?? cmd.trim().split(/\s+/)[0]).trim();
}

/** Task Manager's on/off switch: first byte of the StartupApproved value. Odd = turned off. No value = on. */
export const approvedEnabled = (firstByte: number | null | undefined) => firstByte === null || firstByte === undefined || firstByte % 2 === 0;
