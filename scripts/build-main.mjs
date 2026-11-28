import { build } from 'esbuild';

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'info',
};

await build({ ...shared, entryPoints: ['src/main/index.ts'], outfile: 'dist-electron/main.js' });
await build({ ...shared, entryPoints: ['src/preload/index.ts'], outfile: 'dist-electron/preload.js' });