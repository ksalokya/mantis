import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base` lets the site be served from GitHub Pages at /<repo>/ as well as from a domain root.
export default defineConfig({
  base: process.env.SITE_BASE ?? '/',
  plugins: [react()],
});
