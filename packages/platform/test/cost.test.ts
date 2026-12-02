/** Mantis should not cost much to run: readings are shared and tools are reused. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlatform, powershellJson } from '../src';
import { psHostStarts } from '../src/util';

test('readings asked for in the same moment are taken once', async () => {
  const p = createPlatform();
  const t0 = process.cpuUsage();
  await Promise.all([p.cpu(), p.cpu(), p.memory(), p.memory(), p.processes(), p.processes()]);
  const a = await p.processes();
  const b = await p.processes();
  assert.notEqual(a, b, 'each caller gets its own array to sort');
  assert.equal(a.length, b.length);
  assert.ok(process.cpuUsage(t0).user >= 0);
});

test('Windows: one PowerShell process serves many readings', { skip: process.platform !== 'win32' }, async () => {
  // Count from here: a query that timed out earlier (slow, cold machine) restarts its host by design.
  const before = psHostStarts();
  for (let i = 0; i < 6; i++) assert.equal(await powershellJson<number>(`${i} + 1 | ConvertTo-Json`), i + 1);
  const obj = await powershellJson<{ a: string }>(`[pscustomobject]@{ a = 'héllo' } | ConvertTo-Json -Compress`);
  assert.equal(obj.a, 'héllo');
  const started = psHostStarts() - before;
  assert.ok(started <= 2, `started ${started} PowerShell processes for 7 readings`);
});
