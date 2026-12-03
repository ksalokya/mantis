import { app } from 'electron';
import { promises as fs, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_SETTINGS, type Settings } from '@mantis/core';

/** Settings live in one JSON file in the user's app-data folder. */
export class SettingsStore {
  private file = join(app.getPath('userData'), 'settings.json');
  private value: Settings;
  private listeners = new Set<(s: Settings) => void>();

  constructor() {
    let saved: Partial<Settings> = {};
    try {
      saved = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      /* first run */
    }
    this.value = merge(DEFAULT_SETTINGS, saved);
    // Cloud AI providers were removed: fall back to picking again on the assistant screen.
    const p = this.value.assistant.provider as string | undefined;
    if (p && p !== 'builtin' && p !== 'local') this.value = { ...this.value, assistant: { ...this.value.assistant, provider: undefined, model: '' } };
  }

  get(): Settings {
    return this.value;
  }

  async set(patch: Partial<Settings>): Promise<Settings> {
    this.value = merge(this.value, patch);
    await fs.mkdir(app.getPath('userData'), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(this.value, null, 2));
    for (const l of this.listeners) l(this.value);
    return this.value;
  }

  onChange(l: (s: Settings) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

function merge<T>(base: T, patch: Partial<T>): T {
  const out: any = { ...base };
  for (const [k, v] of Object.entries(patch ?? {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge((base as any)[k] ?? {}, v as any) : v;
  }
  return out;
}
