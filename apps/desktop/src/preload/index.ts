import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type MantisBridge } from '@mantis/core';

/** The only way the renderer talks to the system. No Node APIs are exposed. */
const bridge: MantisBridge = {
  snapshot: (id, params) => ipcRenderer.invoke(IPC.snapshot, id, params),
  action: (id, action, args) => ipcRenderer.invoke(IPC.action, id, action, args),
  osInfo: () => ipcRenderer.invoke(IPC.osInfo),
  getSettings: () => ipcRenderer.invoke(IPC.settingsGet),
  setSettings: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
  onSettingsChanged: (cb) => {
    const h = (_e: unknown, s: any) => cb(s);
    ipcRenderer.on(IPC.settingsChanged, h);
    return () => ipcRenderer.off(IPC.settingsChanged, h);
  },
  onAppearanceChanged: (cb) => {
    const h = (_e: unknown, a: any) => cb(a);
    ipcRenderer.on(IPC.appearanceChanged, h);
    return () => ipcRenderer.off(IPC.appearanceChanged, h);
  },
  toggleOverlay: () => ipcRenderer.invoke(IPC.overlayToggle),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
};

contextBridge.exposeInMainWorld('mantis', bridge);
