/** Worker-thread entry. Built to out/main/benchmark-worker.js by electron-vite. */
import { parentPort, workerData } from 'node:worker_threads';
import { cpuKernel, memoryKernel } from './bench';

const { kind, seconds } = workerData as { kind: 'cpu' | 'memory'; seconds: number };
let stop = false;
parentPort?.on('message', (m) => {
  if (m === 'stop') stop = true;
});
const result = kind === 'cpu' ? cpuKernel(seconds, () => stop) : memoryKernel(seconds, () => stop);
parentPort?.postMessage(result);
