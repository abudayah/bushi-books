import { build } from 'esbuild';

const apiUrl = process.env.BUSHI_CLOUD_URL?.trim().replace(/\\/+$/, '');

if (process.env.CI && (!apiUrl || !/^https:\\/\\//i.test(apiUrl))) {
  throw new Error(
    'BUSHI_CLOUD_URL must be set to the deployed HTTPS Bushi Books API URL when building in CI.',
  );
}

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'info',
  // Bake the deployment API URL into the main process; unset keeps a runtime env lookup for dev.
  define: apiUrl ? { 'process.env.BUSHI_CLOUD_URL': JSON.stringify(apiUrl) } : {},
};

await build({ ...shared, entryPoints: ['src/main/index.ts'], outfile: 'dist-electron/main.js' });
await build({ ...shared, entryPoints: ['src/preload/index.ts'], outfile: 'dist-electron/preload.js' });
