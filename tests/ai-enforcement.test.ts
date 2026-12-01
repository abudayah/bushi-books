import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CloudClient } from '../src/main/cloud/cloudClient';
import { createServices, registerIpc, type Services } from '../src/main/ipc';
import type { SecretStorageAdapter } from '../src/main/security/secrets';

const ipcHandlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getVersion: () => '1.0.15',
    getAppPath: () => process.cwd(),
    getPath: () => '',
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown, payload: unknown) => Promise<unknown>) => {
      ipcHandlers.set(channel, handler);
    }),
  },
  shell: { openPath: vi.fn(async () => '') },
  systemPreferences: { askForMediaAccess: vi.fn(async () => true) },
}));

const CLOUD_BASE = 'https://cloud.example.com';
const TOKEN = 'bb_inst_enforcement_token';
const ALL_CAPABILITIES = {
  canGenerateStories: true,
  canTranscribeVoice: true,
  canGenerateImages: true,
  canRegenerateImages: true,
  canUseReadAloud: true,
  canPreviewVoices: true,
  developerModeEnabled: false,
};

let root = '';
let previousUrl: string | undefined;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-enforce-'));
  ipcHandlers.clear();
  previousUrl = process.env.BUSHI_CLOUD_URL;
  process.env.BUSHI_CLOUD_URL = CLOUD_BASE;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (previousUrl === undefined) delete process.env.BUSHI_CLOUD_URL;
  else process.env.BUSHI_CLOUD_URL = previousUrl;
  rmSync(root, { recursive: true, force: true });
});

function fakeAdapter(): SecretStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (buf) => buf.toString('utf8').slice(4),
  };
}

interface Call {
  url: string;
  body: Record<string, unknown> | null;
}

function mockServer(capabilities: Record<string, boolean> = ALL_CAPABILITIES) {
  const calls: Call[] = [];
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, body });
    const json = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/activate')) {
      return json({ installationId: 'inst_1', token: TOKEN, displayName: 'Family', capabilities });
    }
    if (url.endsWith('/config')) return json({ config: { version: 1, capabilities }, quota: null });
    if (url.endsWith('/generate')) return json({ text: 'ok', model: 'qwen-test', quota: null });
    throw new Error(`unexpected cloud URL: ${url}`);
  }) as typeof fetch;
  return calls;
}

function setup(capabilities: Record<string, boolean> = ALL_CAPABILITIES): { services: Services; calls: Call[] } {
  const calls = mockServer(capabilities);
  const services = createServices(root, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
  registerIpc(services);
  // A local key must never act as a bypass for an unactivated installation.
  services.config.update({ api: { apiKey: 'sk-local-dad', geminiApiKey: 'AIzaSy-local-dad' } });
  return { services, calls };
}

async function activate() {
  await ipcHandlers.get('cloud:activate')!(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });
}

const AUDIO = `data:audio/webm;codecs=opus;base64,${Buffer.from('child-voice').toString('base64')}`;

/** Every renderer-reachable AI operation, with the payload the IPC channel expects. */
const AI_OPERATIONS: { channel: string; payload: unknown; denial: string }[] = [
  { channel: 'generate:start', payload: { profileId: 'p1', title: 'T', idea: 'I', format: 'chapter', genre: 'adventure', language: 'en', pageCount: 4, age: 7 }, denial: 'activation-required' },
  { channel: 'generate:retry', payload: { bookId: 'book_1' }, denial: 'activation-required' },
  { channel: 'library:regenerate', payload: { bookId: 'book_1', pageIndex: null }, denial: 'activation-required' },
  { channel: 'reader:explainWord', payload: { word: 'lantern', context: '', language: 'en' }, denial: 'activation-required' },
  { channel: 'voice:transcribe', payload: { audioData: AUDIO, language: 'en' }, denial: 'activation-required' },
  { channel: 'tts:synthesizePage', payload: { bookId: 'book_1', pageIndex: 1, text: 'Hello', language: 'en' }, denial: 'activation-required' },
  { channel: 'tts:previewVoice', payload: { token: 'dad-token', language: 'en' }, denial: 'activation-required' },
  { channel: 'cloud:compileSkill', payload: { rawText: 'Teach kindness gently.' }, denial: 'activation-required' },
];

describe('main-process AI authorization', () => {
  it('rejects every AI operation before activation, without any network call', async () => {
    const { calls } = setup();
    for (const operation of AI_OPERATIONS) {
      await expect(
        ipcHandlers.get(operation.channel)!(null, operation.payload),
        `${operation.channel} must be gated`,
      ).rejects.toThrow(`bushi-access:${operation.denial}`);
    }
    expect(calls).toHaveLength(0);
  });

  it('rejects every AI operation when the server disabled all capabilities', async () => {
    setup({
      canGenerateStories: false,
      canTranscribeVoice: false,
      canGenerateImages: false,
      canRegenerateImages: false,
      canUseReadAloud: false,
      canPreviewVoices: false,
      developerModeEnabled: false,
    });
    await activate();
    for (const operation of AI_OPERATIONS) {
      await expect(
        ipcHandlers.get(operation.channel)!(null, operation.payload),
        `${operation.channel} must honour the server capability set`,
      ).rejects.toThrow('bushi-access:capability-disabled');
    }
  });

  it('gates image regeneration separately from first-pass generation', async () => {
    setup({ ...ALL_CAPABILITIES, canRegenerateImages: false });
    await activate();
    await expect(
      ipcHandlers.get('library:regenerate')!(null, { bookId: 'book_1', pageIndex: null }),
    ).rejects.toThrow('bushi-access:capability-disabled');
  });

  it('gates read-aloud and voice preview independently', async () => {
    setup({ ...ALL_CAPABILITIES, canUseReadAloud: false });
    await activate();
    await expect(
      ipcHandlers.get('tts:synthesizePage')!(null, { bookId: 'book_1', pageIndex: 1, text: 'Hi', language: 'en' }),
    ).rejects.toThrow('bushi-access:capability-disabled');
    // Voice preview stays available while read-aloud is off.
    const preview = ipcHandlers.get('tts:previewVoice')!(null, { token: 'dad-token', language: 'en' });
    await expect(preview).resolves.toBeTruthy();
  });

  it('fails closed for an activated installation that is offline', async () => {
    const { services } = setup();
    await activate();
    const offline = new CloudClient({
      userDataDir: root,
      apiBaseUrl: CLOUD_BASE,
      secretAdapter: fakeAdapter(),
      autoFlush: false,
      isOnline: () => false,
    });
    await offline.activate({ code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });
    services.cloud = offline;
    await expect(
      ipcHandlers.get('voice:transcribe')!(null, { audioData: AUDIO, language: 'en' }),
    ).rejects.toThrow('bushi-access:offline');
    expect(offline.getStatus().accessState).toBe('activated');
  });

  it('keeps local reading, preferences and PDF export available without activation', async () => {
    const { services, calls } = setup();
    await expect(ipcHandlers.get('library:list')!(null, {})).resolves.toBeTruthy();
    const config = await ipcHandlers.get('config:setPreferences')!(null, { theme: 'ocean', uiLanguage: 'ar' });
    expect(config).toMatchObject({ theme: 'ocean', uiLanguage: 'ar' });
    expect(services.cloud.getStatus().accessState).toBe('read-only');
    expect(calls).toHaveLength(0);
  });
});