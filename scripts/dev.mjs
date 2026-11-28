import { context } from 'esbuild';
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');

const shared = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  sourcemap: true,
  logLevel: 'info',
};

let child = null;
let quitting = false;

function startElectron(url) {
  if (quitting) return;
  if (child) {
    child.removeAllListeners('exit');
    child.kill();
  }
  child = spawn(electronBinary, ['.'], {
    stdio: 'inherit',
    env: { ...process.env, VITE_DEV_SERVER_URL: url, NODE_ENV: 'development' },
  });
  child.on('exit', () => {
    child = null;
    if (!quitting) shutdown();
  });
}

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = `http://localhost:${server.config.server.port}`;
console.log(`[bushi] renderer on ${url}`);

let started = false;
const restartPlugin = {
  name: 'bushi-restart',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length > 0) return;
      if (!started) {
        started = true;
        startElectron(url);
      } else if (child) {
        startElectron(url);
      }
    });
  },
};

const mainCtx = await context({
  ...shared,
  entryPoints: ['src/main/index.ts'],
  outfile: 'dist-electron/main.js',
  plugins: [restartPlugin],
});
const preloadCtx = await context({
  ...shared,
  entryPoints: ['src/preload/index.ts'],
  outfile: 'dist-electron/preload.js',
});

await preloadCtx.watch();
await mainCtx.watch();

async function shutdown() {
  if (quitting) return;
  quitting = true;
  await mainCtx.dispose();
  await preloadCtx.dispose();
  await server.close();
  if (child) child.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);