import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Browser build of the same renderer, for the Pedal Lab website.
// `base: './'` keeps every asset path relative, so it works under /pedal-lab/score/.
export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve('dist-web'),
    emptyOutDir: true,
  },
});
