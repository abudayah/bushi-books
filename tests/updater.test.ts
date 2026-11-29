import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { openExternal, checkForUpdates, quitAndInstall } = vi.hoisted(() => ({
  openExternal: vi.fn().mockResolvedValue(undefined),
  checkForUpdates: vi.fn().mockResolvedValue(undefined),
  quitAndInstall: vi.fn(),
}));

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: () => '1.0.11',
  },
  shell: {
    openExternal,
  },
}));

vi.mock('electron-updater', () => ({
  autoUpdater: {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    on: vi.fn(),
    checkForUpdates,
    quitAndInstall,
  },
}));

import { isUnsupportedMacArch, RELEASE_URL, UNSUPPORTED_MAC_MESSAGE, Updater } from '../src/main/updater';

describe('Updater', () => {
  const originalPlatform = process.platform;
  const originalArch = process.arch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform });
    Object.defineProperty(process, 'arch', { value: originalArch });
  });

  it('detects unsupported Intel Mac architecture', () => {
    expect(isUnsupportedMacArch('darwin', 'x64')).toBe(true);
    expect(isUnsupportedMacArch('darwin', 'arm64')).toBe(false);
    expect(isUnsupportedMacArch('win32', 'x64')).toBe(false);
  });

  it('reports unsupported and refuses to open release page on Intel Macs', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    Object.defineProperty(process, 'arch', { value: 'x64' });

    const emitted: Array<{ state: string; message: string }> = [];
    const updater = new Updater(
      (status) => emitted.push({ state: status.state, message: status.message }),
      vi.fn(),
    );

    expect(updater.current().state).toBe('unsupported');
    expect(updater.current().message).toBe(UNSUPPORTED_MAC_MESSAGE);

    const checked = await updater.check();
    expect(checked.state).toBe('unsupported');
    expect(checkForUpdates).not.toHaveBeenCalled();

    const opened = await updater.openRelease();
    expect(opened).toEqual({ ok: false, message: UNSUPPORTED_MAC_MESSAGE });
    expect(openExternal).not.toHaveBeenCalled();
    expect(emitted.at(-1)).toEqual({ state: 'unsupported', message: UNSUPPORTED_MAC_MESSAGE });
  });

  it('opens release page on Apple Silicon Macs', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    Object.defineProperty(process, 'arch', { value: 'arm64' });

    const updater = new Updater(vi.fn(), vi.fn());
    expect(updater.current().state).toBe('idle');

    const opened = await updater.openRelease();
    expect(opened.ok).toBe(true);
    expect(openExternal).toHaveBeenCalledWith(RELEASE_URL);
  });
});
