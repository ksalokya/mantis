import type { HardwareSection } from '@mantis/core';
import { defineBackend, type ScreenContext } from '@mantis/platform';
import { meta } from '../meta';

export interface HardwareSnapshot {
  sections: HardwareSection[];
  deviceCount: number;
  serialsHidden: boolean;
}

const SERIAL = /serial|uuid|mac|machine id/i;

/** Serial numbers, UUIDs and MAC addresses are hidden unless the user turns them on in Settings. */
async function read(ctx: ScreenContext): Promise<HardwareSnapshot> {
  const hide = !ctx.settings().showSerials;
  const sections = (await ctx.platform.hardware()).map((s) => ({
    ...s,
    items: s.items.map((i) => ({
      ...i,
      fields: Object.fromEntries(Object.entries(i.fields).map(([k, v]) => [k, hide && SERIAL.test(k) ? 'Hidden' : v])),
    })),
  }));
  return { sections, deviceCount: sections.reduce((a, s) => a + s.items.length, 0), serialsHidden: hide };
}

const toText = (s: HardwareSection[]) =>
  s.map((sec) => `## ${sec.category}\n${sec.items.map((i) => `${i.name}\n${Object.entries(i.fields).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`).join('\n')}`).join('\n\n');

const toCsv = (s: HardwareSection[]) => {
  const q = (x: string) => `"${x.replace(/"/g, '""')}"`;
  const rows = ['category,device,field,value'];
  for (const sec of s) for (const i of sec.items) for (const [k, v] of Object.entries(i.fields)) rows.push([sec.category, i.name, k, v].map(q).join(','));
  return rows.join('\n');
};

export default defineBackend<HardwareSnapshot>({
  meta,
  snapshot: read,
  actions: {
    copy: {
      async run(ctx) {
        ctx.copyText(toText((await read(ctx)).sections));
        return { ok: true, message: 'Hardware list copied.' };
      },
    },
    exportJson: {
      async run(ctx) {
        const file = await ctx.saveFile('mantis-hardware.json', JSON.stringify((await read(ctx)).sections, null, 2));
        return file ? { ok: true, message: `Saved to ${file}` } : { ok: false, message: 'Export cancelled.' };
      },
    },
    exportCsv: {
      async run(ctx) {
        const file = await ctx.saveFile('mantis-hardware.csv', toCsv((await read(ctx)).sections));
        return file ? { ok: true, message: `Saved to ${file}` } : { ok: false, message: 'Export cancelled.' };
      },
    },
  },
});
