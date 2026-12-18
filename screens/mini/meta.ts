import type { ScreenMeta } from '@mantis/core';

/** The small window that opens from the tray / menu bar icon. */
export const meta: ScreenMeta = { id: 'mini', title: 'Mini view', group: 'tools', icon: 'overlay', order: 99, refreshMs: 2000, popup: true };
