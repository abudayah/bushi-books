import { build } from 'esbuild';

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'info',
  // Bake the deployment API URL into the main process; unset keeps a runtime env lookup for dev.
  define: process.env.BUSHI_CLOUD_URL
    ? { 'process.env.BUSHI_CLOUD_URL': JSON.stringify(process.env.BUSHI_CLOUD_URL) }
    : {},
};

await build({ ...shared, entryPoints: ['src/main/index.ts'], outfile: 'dist-electron/main.js' });
await build({ ...shared, entryPoints: ['src/preload/index.ts'], outfile: 'dist-electron/preload.js' });