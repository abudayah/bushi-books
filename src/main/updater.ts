import { app, shell } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared/types';

export const RELEASES_BASE_URL = 'https://github.com/abudayah/bushi-books/releases';
export const RELEASE_URL = `${RELEASES_BASE_URL}/latest`;
export const UNSUPPORTED_MAC_MESSAGE = 'macOS builds require Apple Silicon (arm64); Intel Macs are not supported.';

export function isUnsupportedMacArch(platform = process.platform, arch = process.arch): boolean {
  return platform === 'darwin' && arch !== 'arm64';
}

export class Updater {
  private status: UpdateStatus;
  private wired = false;

  constructor(
    private readonly emit: (status: UpdateStatus) => void,
    private readonly recordError: (source: string, error: unknown) => void,
    private readonly isBusy: () => boolean = () => false,
  ) {
    const unsupportedMac = isUnsupportedMacArch();
    this.status = {
      state: !unsupportedMac && app.isPackaged ? 'idle' : 'unsupported',
      currentVersion: app.getVersion(),
      newVersion: null,
      percent: 0,
      message: unsupportedMac
        ? UNSUPPORTED_MAC_MESSAGE
        : app.isPackaged
          ? 'Bushi Books checks GitHub Releases for new versions.'
          : 'Auto-update runs in the installed app, not in development.',
      releaseUrl: RELEASE_URL,
    };
  }

  private set(patch: Partial<UpdateStatus>): UpdateStatus {
    this.status = { ...this.status, ...patch };
    this.emit(this.status);
    return this.status;
  }

  private wire(): void {
    if (this.wired) return;
    this.wired = true;
    // Unsigned macOS builds cannot be swapped in-place by Squirrel.Mac; show a clean download link instead.
    const manualMac = process.platform === 'darwin';
    autoUpdater.autoDownload = !manualMac;
    autoUpdater.autoInstallOnAppQuit = !manualMac;
    autoUpdater.on('checking-for-update', () => this.set({ state: 'checking', message: 'Looking for a newer Bushi Books…' }));
    autoUpdater.on('update-available', (info: { version?: string }) =>
      this.set({
        state: 'available',
        newVersion: info.version ?? null,
        percent: 0,
        message: manualMac
          ? `Version ${info.version ?? ''} is available — click Download to get the latest .dmg.`
          : `Version ${info.version ?? ''} is available — downloading.`,
      }),
    );
    autoUpdater.on('update-not-available', () =>
      this.set({ state: 'current', newVersion: null, message: 'You are on the latest version.' }),
    );
    autoUpdater.on('download-progress', (progress: { percent?: number }) =>
      this.set({
        state: 'downloading',
        percent: Math.round(progress.percent ?? 0),
        message: `Downloading update… ${Math.round(progress.percent ?? 0)}%`,
      }),
    );
    autoUpdater.on('update-downloaded', (info: { version?: string }) =>
      this.set({
        state: 'ready',
        newVersion: info.version ?? null,
        percent: 100,
        message: `Version ${info.version ?? ''} is ready. Restart to finish.`,
      }),
    );
    autoUpdater.on('error', (error: Error) => {
      this.recordError('updater', error);
      this.set({
        state: 'error',
        percent: 0,
        message: `Auto-update could not finish (${error.message}). You can download the new version from GitHub Releases.`,
      });
    });
  }

  current(): UpdateStatus {
    return this.status;
  }

  async check(): Promise<UpdateStatus> {
    if (!app.isPackaged || isUnsupportedMacArch()) return this.status;
    if (this.isBusy()) return this.status;
    this.wire();
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      this.recordError('updater:check', error);
      this.set({
        state: 'error',
        message: `Could not reach GitHub Releases (${error instanceof Error ? error.message : String(error)}).`,
      });
    }
    return this.status;
  }

  install(): { ok: boolean; message: string } {
    if (this.isBusy()) {
      return {
        ok: false,
        message: 'A book is currently being written. Please wait until it finishes before installing the update.',
      };
    }
    if (this.status.state !== 'ready') {
      return { ok: false, message: 'No downloaded update is ready yet.' };
    }
    setImmediate(() => autoUpdater.quitAndInstall());
    return { ok: true, message: 'Restarting to install the update…' };
  }

  async openRelease(): Promise<{ ok: boolean; message: string }> {
    if (isUnsupportedMacArch()) {
      this.set({ state: 'unsupported', message: UNSUPPORTED_MAC_MESSAGE });
      return { ok: false, message: UNSUPPORTED_MAC_MESSAGE };
    }
    await shell.openExternal(this.status.newVersion ? `${RELEASES_BASE_URL}/tag/v${this.status.newVersion}` : RELEASE_URL);
    return { ok: true, message: 'Opened the download page.' };
  }
}