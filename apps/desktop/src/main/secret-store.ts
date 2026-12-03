/** API keys, encrypted with the OS key store (Keychain, DPAPI, libsecret) through Electron safeStorage. */
import { app, safeStorage } from 'electron';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';

const file = () => join(app.getPath('userData'), 'secrets.json');

async function load(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await fs.readFile(file(), 'utf8'));
  } catch {
    return {};
  }
}

export const secrets = {
  async get(name: string) {
    const v = (await load())[name];
    if (!v || !safeStorage.isEncryptionAvailable()) return undefined;
    try {
      return safeStorage.decryptString(Buffer.from(v, 'base64'));
    } catch {
      return undefined;
    }
  },
  async set(name: string, value: string | undefined) {
    const all = await load();
    if (value === undefined || value === '') delete all[name];
    else {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer has no secure key store, so Mantis cannot save the key.');
      all[name] = safeStorage.encryptString(value).toString('base64');
    }
    await fs.writeFile(file(), JSON.stringify(all), { mode: 0o600 });
  },
  async has(name: string) {
    return !!(await load())[name];
  },
};
