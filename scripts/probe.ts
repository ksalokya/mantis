/**
 * Prints what Mantis can read on this machine — useful when adding support for new hardware.
 *   pnpm probe          real readings
 *   pnpm probe --demo   demo telemetry
 */
import { createPlatform } from '../packages/platform/src/index';

const demo = process.argv.includes('--demo');
const p = createPlatform({ demo });

const show = (label: string, v: unknown) => console.log(`\n## ${label}\n${JSON.stringify(v, null, 1).slice(0, 1800)}`);

async function main() {
  // Rates need two samples, so read once, wait, read again.
  await Promise.all([p.cpu(), p.disks(), p.network(), p.processes()]);
  await new Promise((r) => setTimeout(r, 1000));
  show('Adapter', p.name);
  show('OS', await p.osInfo());
  const cpu = await p.cpu();
  show('CPU', { ...cpu, cores: cpu.cores.slice(0, 2) });
  show('Memory', await p.memory());
  show('GPUs', await p.gpus());
  const procs = (await p.processes()).sort((a, b) => b.cpuPct - a.cpuPct);
  show(`Processes (${procs.length})`, procs.slice(0, 3));
  show('Disks', await p.disks());
  show('Network', (await p.network()).slice(0, 2));
  show('Power', await p.power());
  show('Temperatures', await p.temperatures());
  show('Fans', await p.fans());
  show('Fan control', await p.fanControl());
  show('Hardware', await p.hardware());
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
