import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({
  root: resolve(import.meta.dirname),
  build: {
    outDir: resolve(import.meta.dirname, '../runtime-dist'),
    emptyOutDir: true,
    target: 'chrome120',
    rollupOptions: { input: resolve(import.meta.dirname, 'index.html') },
  },
});
