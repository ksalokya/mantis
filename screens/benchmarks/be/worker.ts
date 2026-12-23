/** Worker-thread entry. Built to out/main/benchmark-worker.js by electron-vite. */
import { parentPort, workerData } from 'node:worker_threads';
import { cpuKernel, memoryKernel } from './bench';

// The kernels never yield, so a 'stop' message would never be read. The parent flips a shared flag instead.
// No message listener is registered, so the thread exits once it has posted its result.
const { kind, seconds, stop } = workerData as { kind: 'cpu' | 'memory'; seconds: number; stop: SharedArrayBuffer };
const flag = new Int32Array(stop);
const stopped = () => Atomics.load(flag, 0) === 1;
const result = kind === 'cpu' ? cpuKernel(seconds, stopped) : memoryKernel(seconds, stopped);
parentPort?.postMessage(result);
