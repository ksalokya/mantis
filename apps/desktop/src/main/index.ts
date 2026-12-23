import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeTheme, Notification, screen, shell, type MenuItemConstructorOptions } from 'electron';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { IPC, ISSUES_URL, RELEASES_URL, REPO_URL, RuleEngine, fmtHold, overlaySize, ruleMetric, ruleText, type ActionResult, type Fired, type Settings } from '@mantis/core';
import { createPlatform, type PlatformAdapter, type ScreenContext } from '@mantis/platform';
import { backendById } from './registry';
import { SettingsStore } from './settings-store';
import { FileHistoryStore, batteryOf, collectSample } from './history-store';
import { MiniTray } from './mini-tray';
import { ElevatedManager, elevatedAdds } from './elevated';
import { secrets } from './secret-store';

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL;

// productName "Mantis" names the app (and its Linux window class, so the dock shows the right
// icon). Keep settings and history where earlier versions, named "@mantis/desktop", put them.
app.setPath('userData', join(app.getPath('appData'), '@mantis', 'desktop'));

// On Linux, Chromium's GPU process logs "GetVSyncParametersIfAvailable() failed" (and similar
// GL noise) whenever the compositor doesn't report vsync timing. It's harmless, so keep
// Chromium's own logging to fatal errors only. Set MANTIS_CHROMIUM_LOGS=1 to see everything.
if (process.platform === 'linux' && !process.env.MANTIS_CHROMIUM_LOGS) {
  app.commandLine.appendSwitch('log-level', '3');
}
let win: BrowserWindow | null = null;
let overlay: BrowserWindow | null = null;

const settings = new SettingsStore();
const history = new FileHistoryStore();
let platform: PlatformAdapter = createPlatform({ demo: settings.get().demoTelemetry });
history.isDemo = () => platform.name === 'demo';
const shared = new Map<string, unknown>();
// If the user cancels the password prompt, the switch goes back off so the app never re-asks on its own.
const elevated = new ElevatedManager(() => void settings.set({ elevated: { enabled: false } }).then(applySettings));
shared.set('elevated:status', () => elevated.status());
shared.set('elevated:adds', elevatedAdds);
shared.set('elevated:retry', () => elevated.start());

const ctx = (): ScreenContext => ({
  platform,
  demo: platform.name === 'demo',
  settings: () => settings.get(),
  updateSettings: (p) => settings.set(p),
  history,
  revealInFolder: (p) => shell.showItemInFolder(p),
  copyText: (t) => clipboard.writeText(t),
  saveFile: async (name, content) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: name });
    if (r.canceled || !r.filePath) return undefined;
    await fs.writeFile(r.filePath, content);
    return r.filePath;
  },
  toggleOverlay,
  desktop: {
    notify,
    openMain: showMain,
    savePdf,
    openStartupSettings,
  },
  secrets,
  shared,
});

/** Shows the main window (re-creating it if it was closed), optionally on one screen. */
function showMain(screenId?: string) {
  const id = screenId && backendById.has(screenId) ? screenId : undefined;
  if (!win || win.isDestroyed()) {
    createWindow(id);
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  // The renderer listens for hash changes. id is one of our own screen names, checked above.
  if (id) void win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(id)}`).catch(() => undefined);
}

function notify(title: string, body: string, screenId?: string): boolean {
  if (!Notification.isSupported()) return false;
  const n = new Notification({ title, body });
  n.on('click', () => showMain(screenId));
  n.show();
  return true;
}

/** Prints a report to PDF in a hidden window with scripts turned off. */
async function savePdf(name: string, html: string): Promise<string | undefined> {
  const opts = { defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] };
  const r = win && !win.isDestroyed() ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
  if (r.canceled || !r.filePath) return undefined;
  const tmp = join(app.getPath('temp'), `mantis-report-${process.pid}.html`);
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true } });
  try {
    await fs.writeFile(tmp, html, { mode: 0o600 });
    await w.loadFile(tmp);
    await fs.writeFile(r.filePath, await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 } }));
  } finally {
    w.destroy();
    await fs.rm(tmp, { force: true });
  }
  return r.filePath;
}

/** The OS page where startup apps are turned on and off. */
async function openStartupSettings(): Promise<boolean> {
  try {
    if (process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.LoginItems-Settings.extension');
    else if (process.platform === 'win32') await shell.openExternal('ms-settings:startupapps');
    else return (await shell.openPath(join(process.env.XDG_CONFIG_HOME || join(app.getPath('home'), '.config'), 'autostart'))) === '';
    return true;
  } catch {
    return false;
  }
}

function loadRenderer(w: BrowserWindow, hash = '') {
  if (isDev) w.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`);
  else w.loadFile(join(__dirname, '../renderer/index.html'), { hash });
}

function createWindow(hash = '') {
  win = new BrowserWindow({
    width: 1536,
    height: 900,
    minWidth: 800,
    minHeight: 560,
    show: false,
    title: 'Mantis',
    // Windows and macOS take the icon from the app bundle; Linux needs it on the window.
    ...(process.platform === 'linux' ? { icon: join(__dirname, '../../resources/icon.png') } : {}),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#080B12' : '#F4F7FB',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('close', (e) => {
    if (settings.get().minimizeToTray && !(app as any).quitting) {
      e.preventDefault();
      win?.hide();
    }
  });
  // Links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  loadRenderer(win, hash);
}

/** Where the widget overlay sits: sized to its widgets, in the chosen corner. */
function overlayBounds(o: Settings['overlay']) {
  const { width, height } = overlaySize(o);
  const area = screen.getPrimaryDisplay().workArea;
  return {
    width,
    height,
    x: o.position.endsWith('left') ? area.x + 16 : area.x + area.width - width - 16,
    y: o.position.startsWith('top') ? area.y + 16 : area.y + area.height - height - 16,
  };
}

async function toggleOverlay(): Promise<boolean> {
  if (overlay && !overlay.isDestroyed()) {
    overlay.close();
    overlay = null;
    shared.set('overlay:open', false);
    return false;
  }
  const o = settings.get().overlay;
  overlay = new BrowserWindow({
    ...overlayBounds(o),
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true); // click-through so games keep focus
  overlay.setOpacity(o.opacity);
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  loadRenderer(overlay, 'hud');
  overlay.on('closed', () => shared.set('overlay:open', false));
  shared.set('overlay:open', true);
  return true;
}

const mini = new MiniTray({
  load: (w) => loadRenderer(w, 'mini'),
  openMain: showMain,
  toggleOverlay: () => void toggleOverlay(),
  quit: () => { (app as any).quitting = true; app.quit(); },
});

function applySettings(s: Settings) {
  nativeTheme.themeSource = s.theme === 'auto' ? 'system' : s.theme;
  app.setLoginItemSettings({ openAtLogin: s.startWithOs, openAsHidden: true });
  const wantDemo = s.demoTelemetry;
  if (wantDemo !== (platform.name === 'demo')) {
    // Fans driven on the old data source go back to firmware: demo settings must never reach real fans.
    void releaseFans();
    platform = createPlatform({ demo: wantDemo });
  }
  elevated.sync(s.elevated.enabled && !wantDemo);
  // Widget changes show at once on an open overlay.
  if (overlay && !overlay.isDestroyed()) {
    overlay.setBounds(overlayBounds(s.overlay));
    overlay.setOpacity(s.overlay.opacity);
  }
  BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(IPC.settingsChanged, s));
}

function registerIpc() {
  ipcMain.handle(IPC.snapshot, async (_e, screenId: string, params?: Record<string, unknown>) => {
    const b = backendById.get(screenId);
    if (!b) throw new Error(`Unknown screen: ${screenId}`);
    return b.snapshot(ctx(), params);
  });

  ipcMain.handle(IPC.action, async (e, screenId: string, action: string, args: unknown): Promise<ActionResult> => {
    const spec = backendById.get(screenId)?.actions?.[action];
    if (!spec) return { ok: false, message: `Unknown action ${screenId}.${action}` };
    // Side effects always pass through a native confirmation dialog owned by the main process.
    if (spec.confirm) {
      const parent = BrowserWindow.fromWebContents(e.sender) ?? win!;
      const r = await dialog.showMessageBox(parent, {
        type: 'warning',
        buttons: [spec.confirm.okLabel, 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        message: spec.confirm.title,
        detail: spec.confirm.detail(args),
      });
      if (r.response !== 0) return { ok: false, message: 'Cancelled — nothing was changed.' };
    }
    try {
      return await spec.run(ctx(), args);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle(IPC.osInfo, async () => ({
    ...(await platform.osInfo()),
    appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
  }));
  ipcMain.handle(IPC.settingsGet, () => settings.get());
  ipcMain.handle(IPC.settingsSet, (_e, patch: Partial<Settings>) => settings.set(patch));
  ipcMain.handle(IPC.overlayToggle, () => toggleOverlay());
  ipcMain.handle(IPC.openExternal, (_e, url: string) => {
    if (/^https:\/\//.test(url)) return shell.openExternal(url);
  });
}

/** The user's own rules are checked on every history sample. The Diagnostics screen reads the engine's state. */
const rules = new RuleEngine();
const firedLog: Fired[] = [];
shared.set('rules:status', (id: string) => rules.status(id));
shared.set('rules:log', () => firedLog);

/** Background work: history and rules every 5 s, built-in alerts every 15 s. */
function startCollectors() {
  setInterval(async () => {
    try {
      const sample = await collectSample(platform);
      const s = settings.get();
      for (const f of rules.step(s.alertRules, sample)) {
        const m = ruleMetric(f.rule.metric);
        const text = ruleText(f.rule);
        firedLog.unshift(f);
        firedLog.splice(50);
        history.mark(`Rule: ${text}`);
        if (s.notifications) notify(`Mantis · ${text}`, `Now ${f.value.toFixed(m?.unit === '%' ? 0 : 1)}${m?.unit === '%' ? '%' : ` ${m?.unit}`}.${f.rule.forSec ? ` It has been like this ${fmtHold(f.rule.forSec)}.` : ''}`, 'diagnostics');
      }
      mini.update(sample, s.menuBarText);
      // Demo readings are not this computer's: they never go into its history.
      if (platform.name !== 'demo') await history.append(sample);
    } catch {
      /* skip this sample */
    }
  }, 5000);
  setInterval(() => history.prune(settings.get().historyDays), 3_600_000);

  const logBattery = async () => {
    if (platform.name === 'demo') return;
    const b = batteryOf(await platform.power());
    if (b) await history.logBattery(b);
  };
  setTimeout(() => void logBattery().catch(() => undefined), 20_000);
  setInterval(() => void logBattery().catch(() => undefined), 3_600_000);

  const notified = new Set<string>();
  setInterval(async () => {
    const diag = backendById.get('diagnostics');
    if (!diag || !settings.get().notifications) return;
    try {
      const snap = (await diag.snapshot(ctx())) as { alerts: { id: string; title: string; detail: string; severity: string; screen: string }[] };
      // A problem that cleared may be announced again if it comes back.
      const now = new Set(snap.alerts.map((a) => a.id));
      for (const id of notified) if (!now.has(id)) notified.delete(id);
      for (const a of snap.alerts) {
        if (a.severity === 'info' || notified.has(a.id)) continue;
        notified.add(a.id);
        history.mark(a.title);
        notify(`Mantis · ${a.title}`, a.detail, a.screen);
      }
    } catch {
      /* ignore */
    }
  }, 15_000);
}

/** The standard menus, with a Help menu that points at the Mantis repository instead of Electron's. */
function buildMenu() {
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
    { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Mantis on GitHub', click: () => shell.openExternal(REPO_URL) },
        { label: 'Releases', click: () => shell.openExternal(RELEASES_URL) },
        { label: 'Report a Problem', click: () => shell.openExternal(ISSUES_URL) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  buildMenu();
  registerIpc();
  applySettings(settings.get());
  settings.onChange(applySettings);
  nativeTheme.on('updated', () => {
    const a = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(IPC.appearanceChanged, a));
  });
  createWindow();
  mini.create();
  globalShortcut.register('CommandOrControl+Shift+M', () => void toggleOverlay());
  startCollectors();
  // The overlay and mini view are windows too, so ask for the main one by name.
  app.on('activate', () => showMain());
});

// A second copy quits before it is ready; globalShortcut throws if touched then.
app.on('will-quit', () => { if (app.isReady()) globalShortcut.unregisterAll(); });

/** Hands every fan Mantis touched back to firmware, through the adapter that drove it. */
async function releaseFans(): Promise<void> {
  const releaseAll = shared.get('fan-control:releaseAll') as (() => Promise<string[]>) | undefined;
  if (releaseAll) {
    await releaseAll().catch(() => undefined);
    return;
  }
  const touched = (shared.get('fan-control:touched') as Set<string> | undefined) ?? new Set<string>();
  for (const id of [...touched]) await platform.restoreFanAuto(id).then(() => touched.delete(id), () => undefined);
}

// Electron does not wait for an async before-quit handler, so hold the quit until the fans are handed back.
let fansReleased = false;
app.on('before-quit', (e) => {
  (app as any).quitting = true;
  if (fansReleased) return;
  e.preventDefault();
  void elevated.stop();
  const giveUp = new Promise<void>((r) => setTimeout(r, 5000)); // a hung driver must not stop the app from closing
  void Promise.race([releaseFans(), giveUp]).finally(() => {
    fansReleased = true;
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !settings.get().minimizeToTray) app.quit();
});

if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => showMain());

export { isDev };
