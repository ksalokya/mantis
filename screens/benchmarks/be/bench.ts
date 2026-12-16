/**
 * Pure benchmark kernels. They run inside worker threads (see worker.ts) so the app stays responsive,
 * and each one stops on its own after `seconds`.
 */

/** Integer + floating-point mix. Returns operations per second for one thread. */
export function cpuKernel(seconds: number, shouldStop: () => boolean = () => false): number {
  const end = Date.now() + seconds * 1000;
  let ops = 0;
  let acc = 1;
  let f = 1.0001;
  while (Date.now() < end && !shouldStop()) {
    for (let i = 0; i < 100_000; i++) {
      acc = (acc * 1103515245 + 12345) >>> 0;
      f = f * 1.0000001 + (acc & 0xff) * 1e-9;
    }
    ops += 100_000;
  }
  if (f === 42) console.log(acc); // keep the optimizer honest
  return ops / seconds;
}

/** Memory copy bandwidth with 64 MB buffers. Returns GB/s. */
export function memoryKernel(seconds: number, shouldStop: () => boolean = () => false): number {
  const size = 64 * 1024 * 1024;
  const a = Buffer.alloc(size, 1);
  const b = Buffer.alloc(size);
  const start = Date.now();
  const end = start + seconds * 1000;
  let bytes = 0;
  while (Date.now() < end && !shouldStop()) {
    a.copy(b);
    b.copy(a);
    bytes += size * 2;
  }
  return bytes / ((Date.now() - start) / 1000) / 1e9;
}
