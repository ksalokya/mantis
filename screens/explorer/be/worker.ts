/** Runs the folder scan in its own thread, so counting a million files never slows the app. */
import { parentPort, workerData } from 'node:worker_threads';
import { newStats, scan } from './scan';

let stop = false;
const stats = newStats();
parentPort!.on('message', (m) => { if (m === 'stop') stop = true; });
const timer = setInterval(() => parentPort!.postMessage({ stats }), 500);
scan((workerData as { root: string }).root, stats, () => stop)
  .then((tree) => parentPort!.postMessage({ stats, tree }), (e) => parentPort!.postMessage({ stats, error: String((e as Error).message ?? e) }))
  .finally(() => {
    clearInterval(timer);
    parentPort!.close();
  });
