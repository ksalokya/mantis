/**
 * The icon near the clock and the small window it opens.
 *
 * macOS and Windows: click opens the mini view, right-click opens the menu.
 * Linux: many desktops only support a menu on tray icons, so the mini view is its first entry.
 */
import { BrowserWindow, Menu, Tray, nativeImage, screen } from 'electron';
import { join } from 'node:path';
import type { HistorySample } from '@mantis/core';

const W = 320;
const H = 430;

export class MiniTray {
  private tray: Tray | undefined;
  private win: BrowserWindow | undefined;
  private hiddenAt = 0;
  private destroyTimer: NodeJS.Timeout | undefined;

  constructor(private o: { load: (w: BrowserWindow) => void; openMain: (screen?: string) => void; toggleOverlay: () => void; quit: () => void }) {}

  create() {
    // macOS draws the image at its own size, so it needs an 18-point one. Windows and Linux scale it to fit.
    const file = process.platform === 'darwin' ? 'tray-mac.png' : 'tray.png';
    const icon = nativeImage.createFromPath(join(__dirname, '../../resources', file));
    this.tray = new Tray(icon);
    this.tray.setToolTip('Mantis');
    const menu = Menu.buildFromTemplate([
      { label: 'Mini view', click: () => this.toggle() },
      { label: 'Open Mantis', click: () => this.o.openMain() },
      { label: 'Toggle overlay', click: () => this.o.toggleOverlay() },
      { type: 'separator' },
      { label: 'Quit', click: () => this.o.quit() },
    ]);
    if (process.platform === 'linux') this.tray.setContextMenu(menu);
    else this.tray.on('right-click', () => this.tray?.popUpContextMenu(menu));
    this.tray.on('click', () => this.toggle());
  }

  /** Called with every history sample, so the text costs no extra readings. */
  update(s: HistorySample, text: boolean) {
    if (!this.tray || this.tray.isDestroyed()) return;
    const pct = (k: string) => (s.v[k] !== undefined ? `${s.v[k].toFixed(0)}%` : '—');
    this.tray.setToolTip(`Mantis · CPU ${pct('cpu.load')} · Memory ${pct('mem.used')}`);
    if (process.platform === 'darwin') this.tray.setTitle(text ? ` ${pct('cpu.load')}  ${pct('mem.used')}` : '', { fontType: 'monospacedDigit' });
  }

  toggle() {
    if (this.win?.isVisible()) return this.hide();
    // Clicking the icon first takes focus away from the open window, which hides it. Do not reopen it then.
    if (Date.now() - this.hiddenAt < 250) return;
    clearTimeout(this.destroyTimer);
    if (!this.win || this.win.isDestroyed()) {
      const w = new BrowserWindow({
        width: W, height: H, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
        skipTaskbar: true, alwaysOnTop: true, title: 'Mantis mini view',
        webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.on('blur', () => this.hide());
      this.o.load(w);
      this.win = w;
      w.once('ready-to-show', () => this.show());
      return;
    }
    this.show();
  }

  hide() {
    if (!this.win || this.win.isDestroyed() || !this.win.isVisible()) return;
    this.win.hide();
    this.hiddenAt = Date.now();
    // Free its memory if it is not opened again soon.
    clearTimeout(this.destroyTimer);
    this.destroyTimer = setTimeout(() => {
      this.win?.destroy();
      this.win = undefined;
    }, 120_000);
  }

  private show() {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.setPosition(...this.position());
    this.win.show();
    this.win.focus();
  }

  /** Next to the icon, kept fully on the screen the icon is on. */
  private position(): [number, number] {
    const b = this.tray!.getBounds();
    // Linux reports no icon position: use the mouse, which has just clicked the menu.
    const known = b.width > 0 && b.height > 0;
    const p = known ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : screen.getCursorScreenPoint();
    const a = screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea;
    const x = Math.min(a.x + a.width - W - 8, Math.max(a.x + 8, p.x - W / 2));
    const y = p.y < a.y + a.height / 2 ? Math.max(a.y + 6, known ? b.y + b.height + 4 : p.y) : a.y + a.height - H - 8;
    return [Math.round(x), Math.round(y)];
  }
}
