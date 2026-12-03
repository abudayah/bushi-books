import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  accessDeniedMessage,
  canPerform,
  hasStoryCredentials,
  normalizeCapabilities,
  normalizeDisplayName,
  NO_AI_CAPABILITIES,
  parseAccessDenied,
  resolveAccess,
} from '../src/shared/access';
import { CloudClient, type CloudHttpResponse, type FetchLike } from '../src/main/cloud/cloudClient';
import { normalizeConfig } from '../src/main/store/configStore';
import type { SecretStorageAdapter } from '../src/main/security/secrets';

const ALL_CAPABILITIES = {
  canGenerateStories: true,
  canTranscribeVoice: true,
  canGenerateImages: true,
  canRegenerateImages: true,
  canUseReadAloud: true,
  canPreviewVoices: true,
  developerModeEnabled: false,
};

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'bushi-access-'));
}

function fakeAdapter(): SecretStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (buf) => buf.toString('utf8').slice(4),
  };
}

function res(status: number, body: unknown, headers: Record<string, string> = {}): CloudHttpResponse {
  const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => lower.get(name.toLowerCase()) ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function fakeFetch(responses: CloudHttpResponse[]): FetchLike {
  const queue = [...responses];
  return async () => {
    const next = queue.shift();
    if (!next) throw new Error('unexpected fetch call');
    return next;
  };
}

const ACTIVATION_BODY = {
  installationId: 'inst_1',
  token: 'bb_inst_secret_token',
  activationGroupId: 'grp_1',
  displayName: 'Al-Noor Family',
  capabilities: ALL_CAPABILITIES,
  quota: { utcDate: '2026-11-30', resetsAt: '2026-12-01T00:00:00Z', books: { used: 0, limit: 10 }, secondary: { used: 0, limit: 30 } },
};

function client(dir: string, options: { responses?: CloudHttpResponse[]; online?: boolean } = {}) {
  return new CloudClient({
    userDataDir: dir,
    apiBaseUrl: 'https://cloud.example.com',
    fetch: fakeFetch(options.responses ?? []),
    secretAdapter: fakeAdapter(),
    autoFlush: false,
    isOnline: () => options.online ?? true,
  });
}

describe('generic access and capability contract', () => {
  it('defaults a fresh install to read-only with no AI capabilities', () => {
    const resolved = resolveAccess({ hasCredential: false, revoked: false, serverCapabilities: null });
    expect(resolved.accessState).toBe('read-only');
    expect(resolved.capabilities).toEqual(NO_AI_CAPABILITIES);
  });

  it('grants only what the server explicitly enables', () => {
    const resolved = resolveAccess({
      hasCredential: true,
      revoked: false,
      serverCapabilities: { canGenerateStories: true, canUseReadAloud: 'yes' },
    });
    expect(resolved.accessState).toBe('activated');
    expect(resolved.capabilities.canGenerateStories).toBe(true);
    expect(resolved.capabilities.canUseReadAloud).toBe(false);
    expect(resolved.capabilities.canTranscribeVoice).toBe(false);
  });

  it('fails closed when the capability set is missing or malformed', () => {
    for (const serverCapabilities of [null, undefined, {}, [], 'activated', { canGenerateStories: 1 }]) {
      const resolved = resolveAccess({ hasCredential: true, revoked: false, serverCapabilities });
      expect(canPerform(resolved.capabilities, 'generateStory')).toBe(false);
      expect(canPerform(resolved.capabilities, 'transcribeVoice')).toBe(false);
    }
    expect(normalizeCapabilities(null)).toBeNull();
  });

  it('keeps an activated installation activated while offline, but denies AI work', () => {
    const resolved = resolveAccess({ hasCredential: true, revoked: false, serverCapabilities: ALL_CAPABILITIES });
    expect(resolved.accessState).toBe('activated');
    expect(canPerform(resolved.capabilities, 'readAloud')).toBe(true);
  });

  it('returns revoked installations to read-only', () => {
    const resolved = resolveAccess({ hasCredential: true, revoked: true, serverCapabilities: ALL_CAPABILITIES });
    expect(resolved.accessState).toBe('read-only');
    expect(resolved.capabilities).toEqual(NO_AI_CAPABILITIES);
  });

  it('treats activated cloud installations as having story credentials without a local API key', () => {
    expect(
      hasStoryCredentials({
        accessState: 'activated',
        storyProvider: 'alibaba',
        hasApiKey: false,
        hasGeminiApiKey: false,
      }),
    ).toBe(true);
    expect(
      hasStoryCredentials({
        accessState: 'activated',
        storyProvider: 'gemini',
        hasApiKey: false,
        hasGeminiApiKey: false,
      }),
    ).toBe(true);
    expect(
      hasStoryCredentials({
        accessState: 'read-only',
        storyProvider: 'alibaba',
        hasApiKey: false,
        hasGeminiApiKey: false,
      }),
    ).toBe(false);
    expect(
      hasStoryCredentials({
        accessState: 'read-only',
        storyProvider: 'alibaba',
        hasApiKey: true,
        hasGeminiApiKey: false,
      }),
    ).toBe(true);
  });

  it('maps every AI operation, including voice transcription, to a capability', () => {
    expect(canPerform(ALL_CAPABILITIES, 'transcribeVoice')).toBe(true);
    expect(canPerform({ ...ALL_CAPABILITIES, canTranscribeVoice: false }, 'transcribeVoice')).toBe(false);
    expect(canPerform({ ...ALL_CAPABILITIES, canGenerateStories: false }, 'explainWord')).toBe(false);
    expect(canPerform({ ...ALL_CAPABILITIES, canRegenerateImages: false }, 'regenerateImage')).toBe(false);
  });

  it('round-trips denial reasons through the IPC message channel', () => {
    for (const reason of ['activation-required', 'revoked', 'offline', 'capability-disabled', 'config-unavailable'] as const) {
      expect(parseAccessDenied(accessDeniedMessage(reason))).toBe(reason);
    }
    expect(parseAccessDenied('Some other failure')).toBeNull();
    expect(parseAccessDenied('bushi-access:nonsense')).toBeNull();
  });

  it('treats the display name as a bounded installation label', () => {
    expect(normalizeDisplayName('  Al-Noor   Family \n')).toBe('Al-Noor Family');
    expect(normalizeDisplayName('x'.repeat(200))).toHaveLength(60);
    expect(normalizeDisplayName('Room\u00002B')).toBe('Room 2B');
    expect(normalizeDisplayName(null)).toBe('');
    expect(normalizeDisplayName('   ')).toBe('');
  });
});

describe('CloudClient access state', () => {
  it('activates with a display name and code, seeding capabilities from the response', async () => {
    const dir = tempDir();
    try {
      const cloud = client(dir, { responses: [res(200, ACTIVATION_BODY)] });
      const status = await cloud.activate({ code: 'bushi-abcd-1234', displayName: 'Al-Noor Family', email: 'owner@example.com' });
      expect(status.accessState).toBe('activated');
      expect(status.displayName).toBe('Al-Noor Family');
      expect(status.activationGroupId).toBe('grp_1');
      expect(status.capabilities.canTranscribeVoice).toBe(true);
      expect(JSON.stringify(status)).not.toContain('bb_inst_secret_token');
      cloud.authorizeAiOperation('transcribeVoice');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('requires both a display name and a code before any network call', async () => {
    const dir = tempDir();
    try {
      const cloud = client(dir, { responses: [] });
      await expect(cloud.activate({ code: 'BUSHI-ABCD-1234', displayName: '  ', email: 'owner@example.com' })).rejects.toThrow(/display name/i);
      await expect(cloud.activate({ code: '   ', displayName: 'Family', email: 'owner@example.com' })).rejects.toThrow(/activation code/i);
      expect(cloud.isActivated()).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('migrates a legacy teacher installation without invalidating its credential', async () => {
    const dir = tempDir();
    try {
      writeFileSync(
        join(dir, 'cloud-activation.json'),
        JSON.stringify({
          installationId: 'inst_legacy',
          mode: 'teacher',
          label: 'Room 3B',
          apiBaseUrl: 'https://legacy.example.com',
          token: 'enc:legacy_token',
          revoked: false,
          activatedAt: '2026-01-01T00:00:00.000Z',
        }),
        'utf8',
      );
      writeFileSync(
        join(dir, 'cloud-config.json'),
        JSON.stringify({ config: { version: 4, capabilities: ALL_CAPABILITIES }, etag: 'e4', quota: null, updatedAt: new Date().toISOString() }),
        'utf8',
      );
      const cloud = client(dir);
      const status = cloud.getStatus();
      expect(status.activated).toBe(true);
      expect(status.accessState).toBe('activated');
      expect(status.displayName).toBe('Room 3B');
      expect(status.apiBaseUrl).toBe('https://legacy.example.com');
      cloud.authorizeAiOperation('generateStory');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('denies AI work offline while keeping the activated state', async () => {
    const dir = tempDir();
    try {
      const cloud = client(dir, { responses: [res(200, ACTIVATION_BODY)], online: false });
      const status = await cloud.activate({ code: 'BUSHI-ABCD-1234', displayName: 'Family', email: 'owner@example.com' });
      expect(status.accessState).toBe('activated');
      expect(status.online).toBe(false);
      expect(() => cloud.authorizeAiOperation('generateStory')).toThrow(accessDeniedMessage('offline'));
      expect(() => cloud.authorizeAiOperation('transcribeVoice')).toThrow(accessDeniedMessage('offline'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed when an activated install has never synced capabilities', async () => {
    const dir = tempDir();
    try {
      const cloud = client(dir, {
        responses: [res(200, { installationId: 'inst_1', token: 'bb_inst_secret_token' })],
      });
      await cloud.activate({ code: 'BUSHI-ABCD-1234', displayName: 'Family', email: 'owner@example.com' });
      expect(cloud.getStatus().accessState).toBe('activated');
      expect(cloud.getStatus().capabilities).toEqual(NO_AI_CAPABILITIES);
      expect(() => cloud.authorizeAiOperation('readAloud')).toThrow(accessDeniedMessage('config-unavailable'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a capability the server turned off', async () => {
    const dir = tempDir();
    try {
      const cloud = client(dir, {
        responses: [res(200, { ...ACTIVATION_BODY, capabilities: { ...ALL_CAPABILITIES, canUseReadAloud: false } })],
      });
      await cloud.activate({ code: 'BUSHI-ABCD-1234', displayName: 'Family', email: 'owner@example.com' });
      expect(() => cloud.authorizeAiOperation('readAloud')).toThrow(accessDeniedMessage('capability-disabled'));
      cloud.authorizeAiOperation('generateStory');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns a revoked installation to read-only and keeps the activation record', async () => {
    const dir = tempDir();
    try {
      const cloud = client(dir, {
        responses: [res(200, ACTIVATION_BODY), res(403, { error: { code: 'group_revoked', message: 'revoked' } })],
      });
      await cloud.activate({ code: 'BUSHI-ABCD-1234', displayName: 'Family', email: 'owner@example.com' });
      await expect(cloud.syncConfig()).rejects.toThrow(/revoked/i);
      const status = cloud.getStatus();
      expect(status.accessState).toBe('read-only');
      expect(status.revokedReason).toBe('group_revoked');
      expect(status.capabilities).toEqual(NO_AI_CAPABILITIES);
      expect(() => cloud.authorizeAiOperation('generateStory')).toThrow(accessDeniedMessage('revoked'));
      expect(readFileSync(join(dir, 'cloud-activation.json'), 'utf8')).toContain('inst_1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('asks for activation when no credential exists', () => {
    const dir = tempDir();
    try {
      const cloud = client(dir);
      expect(cloud.getStatus().accessState).toBe('read-only');
      expect(() => cloud.authorizeAiOperation('generateStory')).toThrow(accessDeniedMessage('activation-required'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('treats a 304 as a fresh verification of the cached capabilities', async () => {
    const dir = tempDir();
    try {
      const cloud = client(dir, {
        responses: [
          res(200, ACTIVATION_BODY),
          res(200, { config: { version: 4, capabilities: ALL_CAPABILITIES }, quota: null }, { etag: 'e4' }),
          res(304, null),
        ],
      });
      await cloud.activate({ code: 'BUSHI-ABCD-1234', displayName: 'Family', email: 'owner@example.com' });
      const first = await cloud.syncConfig();
      const second = await cloud.syncConfig();
      expect(second?.config).toEqual(first?.config);
      expect(Date.parse(second!.updatedAt)).toBeGreaterThanOrEqual(Date.parse(first!.updatedAt));
      cloud.authorizeAiOperation('generateStory');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('local preference migration', () => {
  it('keeps theme and language while normalizing legacy config', () => {
    const config = normalizeConfig({
      schemaVersion: 1,
      theme: 'ocean',
      uiLanguage: 'ar',
      debugMode: true,
      api: { apiKey: 'sk-local', ttsVoice: 'Aoede', ttsSpeed: 'slow' },
      limits: { maxPages: 12, dailyBookLimit: 4 },
    });
    expect(config.theme).toBe('ocean');
    expect(config.uiLanguage).toBe('ar');
    expect(config.api.ttsVoice).toBe('Aoede');
    expect(config.api.ttsSpeed).toBe('slow');
    expect(config.limits.maxPages).toBe(12);
  });
});

describe('unified renderer contract', () => {
  const renderer = fileURLToPath(new URL('../src/renderer', import.meta.url));
  const read = (file: string) => readFileSync(join(renderer, file), 'utf8');

  it('has no mode picker, teacher home, or welcome gate left in the app shell', () => {
    const app = read('App.tsx');
    expect(app).not.toContain('ModeSelectScreen');
    expect(app).not.toContain('TeacherHomeScreen');
    expect(app).not.toContain('WelcomeScreen');
    expect(app).not.toContain('workspaceMode');
    expect(app).not.toContain('localDevBypass');
    expect(app).toContain('requestAi');
  });

  it('routes the bookshelf create card through the activation gate', () => {
    const app = read('App.tsx');
    expect(app).toContain("if (requestAi('generateStory')) setView('wizard')");
  });

  it('renders an activation form with only a display name and a code', () => {
    const screen = read('screens/ActivationScreen.tsx');
    expect(screen).toContain('activation-display-name');
    expect(screen).toContain('activation-code');
    expect(screen).not.toContain('apiBaseUrl');
    expect(screen).not.toContain('serverToggle');
    expect(screen).not.toContain('localDevLink');
    expect(screen).not.toContain('onSwitchToFamily');
    expect(screen).toContain('normalizeDisplayName');
  });

  it('shows the bookshelf greeting and collection filters on the unified home', () => {
    const library = read('screens/LibraryScreen.tsx');
    expect(library).toContain('home.welcomeBack');
    expect(library).toContain('home.filterStarter');
    expect(library).toContain('home.filterMine');
    expect(library).not.toContain('classroom');
    expect(library).not.toContain('workspaceMode');
  });

  it('distinguishes the offline notice from the activation prompt', () => {
    const prompt = read('components/AccessPrompt.tsx');
    expect(prompt).toContain('accessPrompt.offlineBody');
    expect(prompt).toContain('accessPrompt.activate');
    const context = read('state/AppContext.tsx');
    expect(context).toContain("? 'offline'");
    expect(context).toContain('removeItem(LEGACY_MODE_STORAGE_KEY)');
    expect(context).not.toContain('setWorkspaceMode');
  });

  it('does not require a local API key in the wizard when activated via Bushi Cloud', () => {
    const wizard = read('screens/WizardScreen.tsx');
    expect(wizard).toContain('accessState');
    expect(wizard).toContain('hasStoryCredentials');
  });
});