import { app, BrowserWindow, net, protocol, session, shell } from 'electron';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { ASSET_SCHEME } from '../shared/ipc';
import { buildPdfHtml } from './pdf/template';
import { builtInSkillsPath, createServices, registerIpc, startCloudAutoSync, starterBooksPath, type Services } from './ipc';

protocol.registerSchemesAsPrivileged([
  {
    scheme: ASSET_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

let mainWindow: BrowserWindow | null = null;
let services: Services | null = null;
let stopCloudAutoSync: (() => void) | null = null;

function iconPath(): string {
  return app.isPackaged
    ? join(app.getAppPath(), 'dist', 'icon.png')
    : join(app.getAppPath(), 'public', 'icon.png');
}

function registerAssetProtocol(current: Services): void {
  protocol.handle(ASSET_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'app') return new Response('Not found', { status: 404 });
      const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

      if (parts[0] === 'print' && parts.length === 2 && parts[1].endsWith('.html')) {
        const bookId = parts[1].slice(0, -5);
        const book = current.library.get(bookId);
        if (!book) return new Response('Not found', { status: 404 });
        return new Response(buildPdfHtml(book), {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }

      if (parts[0] === 'library' && parts.length >= 3) {
        const bookId = parts[1];
        const relative = parts.slice(2).join('/');
        const target = current.library.assetPath(bookId, relative);
        if (relative.startsWith('tts-cache/')) {
          const bytes = readFileSync(target);
          const contentType = relative.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav';
          return new Response(bytes, {
            status: 200,
            headers: {
              'content-type': contentType,
              'content-length': String(bytes.byteLength),
              'accept-ranges': 'bytes',
            },
          });
        }
        return await net.fetch(pathToFileURL(target).toString());
      }

      return new Response('Not found', { status: 404 });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 900,
    minWidth: 1040,
    minHeight: 720,
    backgroundColor: '#140B24',
    title: 'Bushi Books',
    icon: iconPath(),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 18, y: 18 },
    show: false,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  const devServer = process.env.VITE_DEV_SERVER_URL;
  const appEntry = devServer ?? pathToFileURL(join(app.getAppPath(), 'dist', 'index.html')).toString();
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url === appEntry) return;
    if (devServer && url.startsWith(devServer)) return;
    if (url.startsWith(`${ASSET_SCHEME}://`)) return;
    event.preventDefault();
  });

  if (devServer) {
    void mainWindow.loadURL(devServer);
  } else {
    void mainWindow.loadFile(join(app.getAppPath(), 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  void app.whenReady().then(() => {
    app.setName('Bushi Books');
    const root = app.getPath('userData');
    services = createServices(root, builtInSkillsPath(), () => mainWindow);
    services.library.seedStarterBooks(starterBooksPath());
    registerAssetProtocol(services);
    registerIpc(services);
    session.defaultSession.setPermissionCheckHandler((webContents, permission, _origin, details) => {
      const mediaType = (details as { mediaType?: string } | undefined)?.mediaType;
      return permission === 'media' && webContents === mainWindow?.webContents && mediaType === 'audio';
    });
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const mediaTypes = (details as { mediaTypes?: string[] } | undefined)?.mediaTypes ?? [];
      const audioOnly = mediaTypes.includes('audio') && !mediaTypes.includes('video');
      callback(permission === 'media' && webContents === mainWindow?.webContents && audioOnly);
    });
    if (process.platform === 'darwin' && app.dock) {
      try {
        app.dock.setIcon(iconPath());
      } catch {
        /* icon is cosmetic */
      }
    }
    createWindow();
    stopCloudAutoSync = startCloudAutoSync(services);

    if (app.isPackaged) {
      setTimeout(() => void services?.updater.check(), 4000);
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => {
    stopCloudAutoSync?.();
    stopCloudAutoSync = null;
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}