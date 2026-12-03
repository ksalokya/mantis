import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

// Workspace packages ship TypeScript source, so they are bundled, not externalized.
const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'));
const workspace = Object.keys(pkg.dependencies).filter((d) => d.startsWith('@mantis/'));

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: workspace })],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'benchmark-worker': resolve(__dirname, '../../screens/benchmarks/be/worker.ts'),
          'explorer-worker': resolve(__dirname, '../../screens/explorer/be/worker.ts'),
          // Optional admin helper — started only when the user turns on Admin access in Settings.
          'elevated-helper': resolve(__dirname, '../../packages/platform/src/elevated/helper.ts'),
        },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: workspace })],
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    build: {
      rollupOptions: { input: resolve(__dirname, 'src/renderer/index.html') },
    },
  },
});
