import { createRequire } from 'node:module';

/**
 * Deployment configuration, baked in by scripts/build-main.mjs (or read from the environment
 * during development). The API base URL is never a user preference.
 */
export function cloudApiBaseUrl(): string {
  return (process.env.BUSHI_CLOUD_URL ?? '').trim().replace(/\/+$/, '');
}

/** Offline must be distinguishable from unactivated, so connectivity is read from Electron net. */
export function isElectronOnline(): boolean {
  if (!process.versions.electron) return true;
  try {
    const require = createRequire(process.execPath);
    const loaded = require('electron') as { net?: { isOnline?: () => boolean } };
    if (typeof loaded.net?.isOnline === 'function') return loaded.net.isOnline();
  } catch {
    /* assume online if the net module is unavailable */
  }
  return true;
}