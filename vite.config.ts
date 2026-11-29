import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./src/renderer', import.meta.url));
const outDir = fileURLToPath(new URL('./dist', import.meta.url));
const publicDir = fileURLToPath(new URL('./public', import.meta.url));

export default defineConfig({
  root,
  publicDir,
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    outDir,
    emptyOutDir: true,
    target: 'chrome140',
    sourcemap: true,
  },
  server: {
    port: 5273,
    strictPort: true,
  },
});