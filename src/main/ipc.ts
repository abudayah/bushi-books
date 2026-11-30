import { app, dialog, ipcMain, shell, systemPreferences, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { GEMINI_FLASH_MODEL, MODEL_CATALOG } from '../shared/catalog';
import { resolveStoryProvider } from '../shared/routing';
import { buildRuntimeInfo } from '../shared/runtime';
import {
  PROGRESS_EVENT,
  UPDATE_EVENT,
  type IpcChannel,
  type IpcRequest,
  type IpcResponse,
} from '../shared/ipc';
import type {
  CloudCachedConfigSummary,
  GeminiTestResult,
  GenerationProgress,
  Skill,
  UpdateStatus,
} from '../shared/types';
import { BookGenerator } from './ai/generator';
import { normalizeVerifiedReferences } from './ai/prompts';
import { chat, listModels, testGeminiConnection } from './ai/textClient';
import { generateImage } from './ai/imageClient';
import { previewGeminiVoice, synthesizeBookPageTts } from './ai/ttsClient';
import { transcribeVoice } from './ai/voiceClient';
import { CloudClient } from './cloud/cloudClient';
import type { CachedCloudConfig } from './cloud/configCache';
import type { SecretStorageAdapter } from './security/secrets';
import { ConfigStore, toSafeConfig } from './store/configStore';
import { CustomSkillsStore } from './store/customSkillsStore';
import { compileLocalCustomSkill } from '../shared/customSkills';
import { DiagnosticsStore } from './store/diagnosticsStore';
import { LibraryStore, toSummary } from './store/libraryStore';
import { ProfileStore } from './store/profileStore';
import { StateStore } from './store/stateStore';
import { hashPin, needsPinMigration } from './security/pin';
import { DadSession } from './security/session';
import { loadSkills } from './skills';
import { exportBookPdf } from './pdf/export';
import { Updater } from './updater';

export interface Services {
  root: string;
  skillsDir: string;
  config: ConfigStore;
  profiles: ProfileStore;
  library: LibraryStore;
  customSkills: CustomSkillsStore;
  state: StateStore;
  diagnostics: DiagnosticsStore;
  session: DadSession;
  generator: BookGenerator;
  updater: Updater;
  cloud: CloudClient;
  window: () => BrowserWindow | null;
}

export function createServices(
  root: string,
  skillsDir: string,
  window: () => BrowserWindow | null,
): Services {
  const config = new ConfigStore(root);
  const profiles = new ProfileStore(root);
  const library = new LibraryStore(root);
  library.purgeExpiredTrash();
  const customSkills = new CustomSkillsStore(root);
  const state = new StateStore(root);
  let logsDir: string | undefined;
  try {
    logsDir = app?.getPath?.('logs');
  } catch {
    logsDir = undefined;
  }
  const diagnostics = new DiagnosticsStore(root, config, logsDir);
  const session = new DadSession();
  let appVersion: string | undefined;
  try {
    appVersion = app?.getVersion?.();
  } catch {
    appVersion = undefined;
  }
  const cloud = new CloudClient({
    userDataDir: root,
    appVersion,
    os: process.platform,
    secretAdapter: loadSafeStorage(),
  });
  const send = (channel: string, payload: unknown) => {
    const win = window();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  kickCloudBackgroundSync(cloud, () => send(CLOUD_STATUS_EVENT, cloud.getStatus()));
  const generator = new BookGenerator({
    config,
    skills: (): Skill[] => loadSkills(skillsDir),
    customSkills: () => customSkills.list(),
    verifiedReferences: () => normalizeVerifiedReferences(cloud.getCachedConfig()?.config.verifiedReferences),
    library,
    profiles,
    state,
    diagnostics,
    emit: (progress: GenerationProgress) => send(PROGRESS_EVENT, progress),
    cloud,
  });
  const updater = new Updater(
    (status: UpdateStatus) => send(UPDATE_EVENT, status),
    (source: string, error: unknown) => diagnostics.recordError(source, error),
    () => generator.hasActiveJobs(),
  );
  return { root, skillsDir, config, profiles, library, customSkills, state, diagnostics, session, generator, updater, cloud, window };
}

/** Offline at startup must never crash the app: config refresh and event upload stay best-effort. */
function kickCloudBackgroundSync(cloud: CloudClient, onSynced?: () => void): void {
  if (!cloud.isActivated()) return;
  void cloud.syncConfig().then(onSynced, onSynced);
  void cloud.flushEvents().catch(() => {});
}

export const CLOUD_STATUS_EVENT = 'cloud:statusChanged';
const FOCUS_SYNC_THROTTLE_MS = 5 * 60_000;
const BACKGROUND_SYNC_INTERVAL_MS = 15 * 60_000;
export const CLOUD_CONFIG_STALE_MS = 15 * 60_000;

export function isCloudConfigStale(cached: CachedCloudConfig | null, nowMs: number): boolean {
  if (!cached) return true;
  const updated = Date.parse(cached.updatedAt);
  return !Number.isFinite(updated) || nowMs - updated > CLOUD_CONFIG_STALE_MS;
}

/** Non-blocking pre-generation refresh so quota, models, and verified references stay current. */
function refreshCloudConfigIfStale(cloud: CloudClient): void {
  if (!cloud.isActivated()) return;
  if (!isCloudConfigStale(cloud.getCachedConfig(), Date.now())) return;
  void cloud.syncConfig().catch(() => {});
}

/**
 * Automatic ETag config sync: throttled on window focus (5 min) plus a 15-min background timer.
 * Returns a cleanup function; the timer is unref'd so it never keeps the process alive.
 */
export function startCloudAutoSync(services: Services): () => void {
  const { cloud } = services;
  let lastAttemptAt = 0;
  const pushStatus = () => {
    const win = services.window();
    if (win && !win.isDestroyed()) win.webContents.send(CLOUD_STATUS_EVENT, cloud.getStatus());
  };
  const sync = (throttled: boolean) => {
    if (!cloud.isActivated()) return;
    const now = Date.now();
    if (throttled && now - lastAttemptAt < FOCUS_SYNC_THROTTLE_MS) return;
    lastAttemptAt = now;
    void cloud.syncConfig().then(pushStatus, pushStatus);
  };
  const onFocus = () => sync(true);
  app.on('browser-window-focus', onFocus);
  const timer = setInterval(() => sync(false), BACKGROUND_SYNC_INTERVAL_MS);
  timer.unref();
  return () => {
    app.removeListener('browser-window-focus', onFocus);
    clearInterval(timer);
  };
}

/** Loaded lazily so non-Electron environments (Vitest) never touch the electron module. */
function loadSafeStorage(): SecretStorageAdapter | null {
  if (!process.versions.electron) return null;
  try {
    const require = createRequire(process.execPath);
    const loaded = require('electron') as { safeStorage?: SecretStorageAdapter };
    if (loaded.safeStorage && typeof loaded.safeStorage.isEncryptionAvailable === 'function') {
      return loaded.safeStorage;
    }
  } catch {
    /* ignore outside the Electron main process */
  }
  return null;
}

function toCloudConfigSummary(cached: CachedCloudConfig | null): CloudCachedConfigSummary | null {
  if (!cached) return null;
  const version = cached.config.version;
  return {
    config: cached.config,
    configVersion: typeof version === 'string' || typeof version === 'number' ? version : null,
    quota: cached.quota,
    updatedAt: cached.updatedAt,
  };
}

/** Many failures return { ok:false } instead of throwing, so the payload has to be inspected too. */
function recordSoftFailure(diagnostics: DiagnosticsStore, channel: string, result: unknown): boolean {
  if (!result || typeof result !== 'object') return false;
  const payload = result as {
    ok?: unknown;
    cancelled?: unknown;
    fallbackToSystem?: unknown;
    message?: unknown;
    detail?: unknown;
  };
  if (payload.cancelled === true) return false;
  if (payload.ok !== false && payload.fallbackToSystem !== true) return false;
  const message = typeof payload.message === 'string' && payload.message ? payload.message : 'Reported failure';
  const detail = typeof payload.detail === 'string' && payload.detail ? payload.detail : undefined;
  diagnostics.recordWarning(channel, message, detail);
  return true;
}

export async function handleTestGemini(
  config: ConfigStore,
  session: DadSession,
  req: { token: string; geminiApiKey?: string },
): Promise<GeminiTestResult> {
  session.require(req.token);
  const current = config.load();
  const api =
    req.geminiApiKey !== undefined
      ? config.applyApiPatch(current.api, { geminiApiKey: req.geminiApiKey })
      : current.api;
  return testGeminiConnection(api);
}

function assertTrustedSender(event: IpcMainInvokeEvent | null | undefined, mainWindow: BrowserWindow | null): void {
  if (!event) return;
  if (mainWindow && !mainWindow.isDestroyed() && event.sender !== mainWindow.webContents) {
    throw new Error('Untrusted IPC sender.');
  }
  const frameUrl = event.senderFrame?.url;
  if (!frameUrl) return;
  const devServer = process.env.VITE_DEV_SERVER_URL;
  const allowed =
    frameUrl.startsWith('file://') ||
    frameUrl.startsWith('bushi://') ||
    (devServer ? frameUrl.startsWith(devServer) : false);
  if (!allowed) {
    throw new Error('Untrusted IPC frame.');
  }
}

export function registerIpc(services: Services): void {
  const { config, profiles, library, customSkills, state, diagnostics, session, generator, updater } = services;

  const handle = <K extends IpcChannel>(
    channel: K,
    handler: (request: IpcRequest<K>, event: IpcMainInvokeEvent) => Promise<IpcResponse<K>> | IpcResponse<K>,
  ): void => {
    ipcMain.handle(channel, async (event, payload: IpcRequest<K>) => {
      const startedAt = Date.now();
      try {
        assertTrustedSender(event, services.window());
        if (payload !== undefined && payload !== null && typeof payload !== 'object') {
          throw new Error('Invalid IPC payload.');
        }
        const result = await handler(payload, event);
        const failed = recordSoftFailure(diagnostics, channel, result);
        diagnostics.recordDebug({
          source: channel,
          message: failed ? 'reported failure' : 'ok',
          durationMs: Date.now() - startedAt,
        });
        return result;
      } catch (error) {
        diagnostics.recordError(channel, error);
        throw new Error(error instanceof Error ? error.message : String(error));
      }
    });
  };

  handle('profiles:list', () => profiles.list());
  handle('profiles:create', (req) => {
    const profile = profiles.create(req);
    if (!state.activeProfileId()) state.setActiveProfile(profile.id);
    return profile;
  });
  handle('profiles:update', (req) => profiles.update(req));
  handle('profiles:remove', (req) => {
    if (typeof req?.id !== 'string' || !req.id) throw new Error('Profile ID is required.');
    profiles.remove(req.id);
    library.removeByProfile(req.id);
    if (state.activeProfileId() === req.id) state.setActiveProfile(profiles.list()[0]?.id ?? null);
    return { ok: true, message: 'Profile removed.' };
  });
  handle('profiles:active', () => {
    const id = state.activeProfileId();
    if (id && profiles.get(id)) return id;
    const first = profiles.list()[0]?.id ?? null;
    state.setActiveProfile(first);
    return first;
  });
  handle('profiles:setActive', (req) => {
    if (req.id && !profiles.get(req.id)) throw new Error('That profile no longer exists.');
    state.setActiveProfile(req.id);
    return { ok: true, message: 'Profile switched.' };
  });

  handle('pin:setup', (req) => {
    const current = config.load();
    if (current.pin !== null) {
      throw new Error('A grown-up PIN is already set.');
    }
    const pin = hashPin(req?.pin ?? '');
    config.save({ ...current, pin });
    return session.unlock(req.pin, pin);
  });
  handle('pin:verify', (req) => {
    const current = config.load();
    const result = session.unlock(req?.pin ?? '', current.pin);
    if (result.ok && current.pin && needsPinMigration(current.pin)) {
      config.save({ ...current, pin: hashPin(req.pin) });
    }
    return result;
  });
  handle('pin:lock', (req) => {
    session.lock(req.token);
    return { ok: true, message: 'Locked.' };
  });
  handle('pin:change', (req) => {
    session.require(req.token);
    const current = config.load();
    if (!current.pin) throw new Error('Create a grown-up PIN first.');
    const pin = session.changePin(req.currentPin, req.newPin, current.pin);
    config.save({ ...current, pin });
    return { ok: true, message: 'PIN updated. Enter it again to continue.' };
  });

  handle('config:get', () => toSafeConfig(config.load()));
  handle('config:runtimeInfo', () => {
    const currentApi = config.load().api;
    return buildRuntimeInfo(
      loadSkills(services.skillsDir),
      resolveStoryProvider(currentApi),
      state.recentGenerationUsage(),
      currentApi.geminiStoryModel,
    );
  });
  handle('config:update', (req) => {
    session.require(req.token);
    return toSafeConfig(config.update(req.patch));
  });
  handle('config:setPreferences', (req) => toSafeConfig(config.updatePreferences(req)));
  handle('config:testGemini', (req) => handleTestGemini(config, session, req));
  handle('config:test', async (req) => {
    session.require(req.token);
    const current = config.load();
    const api = req.api ? config.applyApiPatch(current.api, req.api) : current.api;
    if (!api.apiKey) {
      return { ok: false, message: 'Add an API key first.', models: [], imageOk: null, imageMessage: '' };
    }
    let ok = false;
    let message = '';
    let models: string[] = [];
    try {
      models = await listModels(api);
      ok = true;
      message = `Connected. ${models.length} model(s) visible.`;
    } catch (error) {
      try {
        const first = MODEL_CATALOG.find((m) => m.kind === 'text' && m.enabled);
        const answer = await chat(
          api,
          first?.id ?? 'qwen3.8-flash',
          [{ role: 'user', content: 'Reply with the single word: ready' }],
          { maxTokens: 16, temperature: 0, provider: 'alibaba' },
        );
        ok = true;
        message = `Chat works (${answer.trim().slice(0, 40)}). The model list endpoint is not available.`;
      } catch (chatError) {
        message = error instanceof Error ? error.message : String(error);
        if (chatError instanceof Error) message += ` — ${chatError.message}`;
      }
    }

    let imageOk: boolean | null = null;
    let imageMessage = '';
    const imageModel = 'wan2.7-image-pro';
    try {
      await generateImage(api, imageModel, 'a tiny purple star on a dark purple background, test image', { size: '1K' });
      imageOk = true;
      imageMessage = `Image generation works with ${imageModel}.`;
    } catch (error) {
      imageOk = false;
      imageMessage = error instanceof Error ? error.message : String(error);
    }
    return { ok, message, models, imageOk, imageMessage };
  });

  handle('customSkills:list', () => customSkills.list());
  handle('customSkills:save', (req) => {
    if (!req?.skill || typeof req.skill.rawText !== 'string' || !req.skill.rawText.trim()) {
      throw new Error('Write the skill in plain words first.');
    }
    return customSkills.save(req.skill);
  });
  handle('customSkills:remove', (req) => {
    if (typeof req?.id !== 'string' || !req.id) throw new Error('Custom skill ID is required.');
    customSkills.remove(req.id);
    return { ok: true, message: 'Custom skill deleted.' };
  });
  handle('customSkills:compileLocal', (req) => {
    if (typeof req?.rawText !== 'string' || !req.rawText.trim()) {
      throw new Error('Write the skill in plain words first.');
    }
    return compileLocalCustomSkill(req.rawText);
  });

  handle('library:list', (req) => library.summaries(req ?? {}));
  handle('library:get', (req) => library.get(req.id));
  handle('library:remove', (req) => {
    if (typeof req?.id !== 'string' || !req.id) throw new Error('Book ID is required.');
    const hasPinToken = typeof req.token === 'string' && session.check(req.token);
    library.remove(req.id, { activeProfileId: state.activeProfileId(), hasPinToken });
    return { ok: true, message: 'Book moved to trash.' };
  });
  handle('library:exportBackup', async (req) => {
    session.require(req.token);
    let destination = req.destination;
    if (!destination) {
      const parent = services.window();
      const options = {
        title: 'Choose folder for library backup',
        properties: ['openDirectory' as const, 'createDirectory' as const],
      };
      const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: false, path: null, cancelled: true, count: 0, message: 'Backup cancelled.' };
      }
      destination = join(result.filePaths[0], `bushi-books-backup-${new Date().toISOString().slice(0, 10)}`);
    }
    const { bookCount, path } = library.exportBackup(destination);
    return { ok: true, path, cancelled: false, count: bookCount, message: `Backed up ${bookCount} book(s).` };
  });
  handle('library:importBackup', async (req) => {
    session.require(req.token);
    let source = req.source;
    if (!source) {
      const parent = services.window();
      const options = {
        title: 'Choose Bushi Books backup folder',
        properties: ['openDirectory' as const],
      };
      const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: false, imported: 0, skipped: 0, cancelled: true, message: 'Restore cancelled.' };
      }
      source = result.filePaths[0];
    }
    const { imported, skipped } = library.importBackup(source);
    return {
      ok: true,
      imported,
      skipped,
      cancelled: false,
      message: `Restored ${imported} book(s)${skipped > 0 ? ` (${skipped} skipped)` : ''}.`,
    };
  });
  handle('library:favorite', (req) => toSummary(library.setFavorite(req.id, req.favorite)));
  handle('library:regenerate', (req) => generator.regenerate(req.bookId, req.pageIndex, req.reason));
  handle('reader:explainWord', async (req) => {
    const word = req.word.trim().replace(/[^\p{L}\p{N}'-]/gu, '').slice(0, 48);
    if (!word) throw new Error('Select a word first.');
    const currentConfig = config.load();
    const provider = resolveStoryProvider(currentConfig.api);
    if (!services.cloud.isActivated()) {
      if (provider === 'gemini') {
        if (!currentConfig.api.geminiApiKey) {
          throw new Error('Dad needs to add the Google Gemini API key in Settings first.');
        }
      } else if (!currentConfig.api.apiKey) {
        throw new Error('Dad needs to add the reading API key in Settings first.');
      }
    }
    const model =
      provider === 'gemini'
        ? GEMINI_FLASH_MODEL
        : (MODEL_CATALOG.find((entry) => entry.kind === 'text' && entry.enabled)?.id ?? 'qwen3.8-flash');
    const language = req.language === 'ar' ? 'Arabic' : 'English';
    const answer = await chat(
      currentConfig.api,
      model,
      [
        {
          role: 'system',
          content: `You are a gentle vocabulary helper for children ages 1–12. Explain words simply and safely in ${language}. Give one short definition and one very short example sentence. Never discuss romance, violence, adult topics, or unsafe content. Return plain text only.`,
        },
        {
          role: 'user',
          content: `Word: ${word}\nContext: ${req.context.slice(0, 500)}`,
        },
      ],
      { maxTokens: 120, temperature: 0.2, provider, thinkingTask: 'word', cloud: services.cloud, cloudTask: 'explain' },
    );
    return { word, explanation: answer.trim().slice(0, 500) };
  });

  handle('voice:permission', async () => ({
    granted: process.platform !== 'darwin' || await systemPreferences.askForMediaAccess('microphone'),
  }));

  handle('voice:openMicSettings', async () => {
    if (process.platform !== 'darwin') {
      return { ok: false, message: 'Microphone settings are only available on macOS.' };
    }
    await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
    return { ok: true, message: 'Opened System Settings → Microphone.' };
  });

  handle('voice:transcribe', async (req) => {
    const currentConfig = config.load();
    return transcribeVoice(currentConfig.api, req.audioData, req.language);
  });

  handle('tts:synthesizePage', async (req) => {
    const currentConfig = config.load();
    return synthesizeBookPageTts(
      currentConfig.api,
      library,
      {
        bookId: req.bookId,
        pageIndex: req.pageIndex,
        text: req.text,
        language: req.language,
      },
      services.cloud,
    );
  });

  handle('tts:previewVoice', async (req) => {
    session.require(req.token);
    const currentConfig = config.load();
    const effectiveApi = config.applyApiPatch(currentConfig.api, {
      ...(req.geminiApiKey !== undefined ? { geminiApiKey: req.geminiApiKey } : {}),
      ...(req.ttsVoice !== undefined ? { ttsVoice: req.ttsVoice } : {}),
      ...(req.ttsTone !== undefined ? { ttsTone: req.ttsTone } : {}),
      ...(req.ttsCustomDirection !== undefined ? { ttsCustomDirection: req.ttsCustomDirection } : {}),
      ...(req.ttsSpeed !== undefined ? { ttsSpeed: req.ttsSpeed } : {}),
    });
    return previewGeminiVoice(effectiveApi, {
      language: req.language,
      voice: effectiveApi.ttsVoice,
      tone: effectiveApi.ttsTone,
      customDirection: effectiveApi.ttsCustomDirection,
      speed: effectiveApi.ttsSpeed,
      cloud: services.cloud,
    });
  });

  handle('generate:start', (req) => {
    refreshCloudConfigIfStale(services.cloud);
    return generator.start(req);
  });
  handle('generate:retry', (req) => {
    refreshCloudConfigIfStale(services.cloud);
    return generator.retry(req.bookId);
  });
  handle('generate:cancel', (req) => ({ ok: generator.cancel(req.jobId), message: 'Stopping…' }));
  handle('usage:today', () => state.usage(config.load().limits.dailyBookLimit));

  handle('pdf:export', (req) => exportBookPdf(library, services.window(), req));

  handle('updates:status', () => updater.current());
  handle('updates:check', () => updater.check());
  handle('updates:install', () => updater.install());
  handle('updates:openRelease', () => updater.openRelease());

  handle('app:info', () => ({
    version: app.getVersion(),
    userDataPath: services.root,
    libraryPath: library.dir,
    skillsPath: services.skillsDir,
    platform: process.platform,
    packaged: app.isPackaged,
  }));
  handle('app:openUserData', async () => {
    const message = await shell.openPath(services.root);
    return { ok: !message, message: message || 'Opened the Bushi Books folder.' };
  });

  handle('diagnostics:report', (req) => {
    session.require(req.token);
    return diagnostics.report();
  });

  handle('diagnostics:clear', (req) => {
    session.require(req.token);
    diagnostics.clear();
    return { ok: true, message: 'Diagnostics log cleared.' };
  });

  handle('diagnostics:export', async (req) => {
    session.require(req.token);
    let destination = req.destination;
    if (!destination) {
      const suggested = `bushi-books-diagnostics-${app.getVersion()}-${new Date().toISOString().slice(0, 10)}.json`;
      const options = {
        title: 'Save Bushi Books diagnostics',
        defaultPath: suggested,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      };
      const parent = services.window();
      const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) {
        return { ok: false, filePath: null, cancelled: true, message: 'Export cancelled.' };
      }
      destination = result.filePath;
    }
    const payload = diagnostics.exportPayload({ appVersion: app.getVersion(), platform: process.platform });
    writeFileSync(destination, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return { ok: true, filePath: destination, cancelled: false, message: 'Diagnostics saved.' };
  });

  const { cloud } = services;

  handle('cloud:getStatus', () => cloud.getStatus());
  handle('cloud:activate', async (req) => {
    if (!req || typeof req.apiBaseUrl !== 'string' || typeof req.code !== 'string') {
      throw new Error('Enter the cloud server address and an activation code.');
    }
    const status = await cloud.activate({
      apiBaseUrl: req.apiBaseUrl,
      code: req.code,
      ...(typeof req.label === 'string' && req.label.trim() ? { label: req.label.trim() } : {}),
    });
    kickCloudBackgroundSync(cloud);
    const win = services.window();
    if (win && !win.isDestroyed()) win.webContents.send(CLOUD_STATUS_EVENT, status);
    return status;
  });
  handle('cloud:deactivate', () => {
    cloud.deactivate();
    return cloud.getStatus();
  });
  handle('cloud:syncConfig', async () => {
    if (!cloud.isActivated()) return null;
    return toCloudConfigSummary(await cloud.syncConfig());
  });
  handle('cloud:getCachedConfig', () => toCloudConfigSummary(cloud.getCachedConfig()));
  handle('cloud:compileSkill', (req) => {
    if (typeof req?.rawText !== 'string' || !req.rawText.trim()) {
      throw new Error('Paste the skill text to compile.');
    }
    return cloud.compileSkill(req.rawText);
  });
  handle('cloud:enqueueEvent', (req) => {
    if (!req || typeof req.type !== 'string' || !req.type.trim()) {
      throw new Error('An event type is required.');
    }
    // 'kids' is a UI workspace, not an installation mode: let the client default to the activation mode.
    const mode = req.mode === 'teacher' || req.mode === 'family' ? req.mode : undefined;
    cloud.enqueueEvent({
      type: req.type,
      ...(mode ? { mode } : {}),
      ...(req.payload && typeof req.payload === 'object' ? { payload: req.payload } : {}),
    });
  });
}

export function builtInSkillsPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'skills') : join(app.getAppPath(), 'skills');
}

export function starterBooksPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'starter-books') : join(app.getAppPath(), 'starter-books');
}