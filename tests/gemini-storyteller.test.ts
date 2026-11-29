import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BASE_URL,
  GEMINI_BASE_URL,
  GEMINI_FLASH_MODEL,
  GEMINI_PRO_MODEL,
  MODEL_CATALOG,
} from '../src/shared/catalog';
import {
  planRoutesForProvider,
  resolveGeminiRoute,
  resolveStoryProvider,
} from '../src/shared/routing';
import { buildRuntimeInfo } from '../src/shared/runtime';
import type { ApiConfig, GenerateRequest, GenerationProgress } from '../src/shared/types';
import { BookGenerator } from '../src/main/ai/generator';
import { generateImage, imageApiKey, imageBaseUrl } from '../src/main/ai/imageClient';
import { chat, chatJson, testGeminiConnection } from '../src/main/ai/textClient';
import { createServices, handleTestGemini, registerIpc } from '../src/main/ipc';
import { DadSession } from '../src/main/security/session';
import { loadSkills } from '../src/main/skills';
import { ConfigStore, defaultConfig, normalizeConfig, toSafeConfig } from '../src/main/store/configStore';
import { LibraryStore } from '../src/main/store/libraryStore';
import { ProfileStore } from '../src/main/store/profileStore';
import { StateStore } from '../src/main/store/stateStore';

const ipcHandlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getVersion: () => '1.0.7',
    getAppPath: () => process.cwd(),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown, payload: unknown) => Promise<unknown>) => {
      ipcHandlers.set(channel, handler);
    }),
  },
  shell: { openPath: vi.fn(async () => '') },
  systemPreferences: { askForMediaAccess: vi.fn(async () => true) },
}));

let root = '';
const originalFetch = globalThis.fetch;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-gemini-'));
  ipcHandlers.clear();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeApi(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    apiKey: 'sk-alibaba-main-1234',
    baseUrl: DEFAULT_BASE_URL,
    imageApiKey: '',
    imageBaseUrl: '',
    timeoutMs: 30000,
    storyProvider: 'alibaba',
    geminiApiKey: '',
    ...overrides,
  };
}

describe('Gemini config defaults & backwards compatibility', () => {
  it('defaults storyProvider to alibaba and geminiApiKey to empty string', () => {
    const fresh = defaultConfig();
    expect(fresh.api.storyProvider).toBe('alibaba');
    expect(fresh.api.geminiApiKey).toBe('');

    const safe = toSafeConfig(fresh);
    expect(safe.api.storyProvider).toBe('alibaba');
    expect(safe.api.hasGeminiApiKey).toBe(false);
    expect(safe.api.geminiApiKeyHint).toBe('');
  });

  it('loads legacy config.json files missing storyProvider and geminiApiKey cleanly', () => {
    const legacy = {
      version: 2,
      api: {
        apiKey: 'sk-legacy-alibaba',
        baseUrl: DEFAULT_BASE_URL,
        imageApiKey: 'sk-legacy-img',
        imageBaseUrl: '',
        timeoutMs: 120000,
      },
      limits: { maxPages: 15, dailyBookLimit: 2 },
      debugMode: false,
    };
    writeFileSync(join(root, 'config.json'), JSON.stringify(legacy), 'utf8');

    const loaded = new ConfigStore(root).load();
    expect(loaded.api.apiKey).toBe('sk-legacy-alibaba');
    expect(loaded.api.imageApiKey).toBe('sk-legacy-img');
    expect(loaded.api.storyProvider).toBe('alibaba');
    expect(loaded.api.geminiApiKey).toBe('');
    expect(loaded.limits.maxPages).toBe(15);
  });

  it('coerces unknown storyProvider values safely back to alibaba', () => {
    expect(normalizeConfig({ api: { storyProvider: 'unknown' as never } }).api.storyProvider).toBe('alibaba');
    expect(normalizeConfig({ api: { storyProvider: 'gemini' } }).api.storyProvider).toBe('gemini');
  });

  it('persists storyProvider and geminiApiKey, preserves them across unrelated patches, and masks raw key in SafeConfig', () => {
    const store = new ConfigStore(root);
    store.update({
      api: {
        apiKey: 'sk-alibaba-1111',
        storyProvider: 'gemini',
        geminiApiKey: '  AIzaSyTestSecretKey9876  ',
      },
    });

    // Unrelated patch must preserve geminiApiKey and storyProvider
    store.update({ api: { baseUrl: 'https://token-plan.us-east-1.maas.aliyuncs.com/compatible-mode/v1' } });

    const reloaded = new ConfigStore(root).load();
    expect(reloaded.api.storyProvider).toBe('gemini');
    expect(reloaded.api.geminiApiKey).toBe('AIzaSyTestSecretKey9876');
    expect(reloaded.api.apiKey).toBe('sk-alibaba-1111');

    const safe = toSafeConfig(reloaded);
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain('AIzaSyTestSecretKey9876');
    expect(serialized).not.toContain('sk-alibaba-1111');
    expect(safe.api.storyProvider).toBe('gemini');
    expect(safe.api.hasGeminiApiKey).toBe(true);
    expect(safe.api.geminiApiKeyHint).toBe('••••9876');
    expect(safe.api.hasApiKey).toBe(true);
  });
});

describe('Gemini smart automatic storyteller routing', () => {
  it('routes fast outlines to gemini-2.5-flash first with pro fallback', () => {
    expect(resolveGeminiRoute('outline', { format: 'chapter', age: 10, pageCount: 20 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_PRO_MODEL,
    ]);
  });

  it('routes richer chapter books, ages 8+, and long books to gemini-2.5-pro with flash fallback', () => {
    expect(resolveGeminiRoute('story', { format: 'chapter', age: 8, pageCount: 8 })).toEqual([
      GEMINI_PRO_MODEL,
      GEMINI_FLASH_MODEL,
    ]);
    expect(resolveGeminiRoute('story', { format: 'graphic', age: 9, pageCount: 6 })).toEqual([
      GEMINI_PRO_MODEL,
      GEMINI_FLASH_MODEL,
    ]);
    expect(resolveGeminiRoute('story', { format: 'graphic', age: 5, pageCount: 12 })).toEqual([
      GEMINI_PRO_MODEL,
      GEMINI_FLASH_MODEL,
    ]);
    expect(resolveGeminiRoute('story', { format: 'chapter', age: 7, pageCount: 8 })).toEqual([
      GEMINI_PRO_MODEL,
      GEMINI_FLASH_MODEL,
    ]);
  });

  it('routes younger / shorter books to gemini-2.5-flash first', () => {
    expect(resolveGeminiRoute('story', { format: 'chapter', age: 4, pageCount: 6 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_PRO_MODEL,
    ]);
    expect(resolveGeminiRoute('story', { format: 'graphic', age: 6, pageCount: 6 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_PRO_MODEL,
    ]);
  });

  it('keeps cover and page illustration routes strictly on Alibaba even when Gemini is storyteller', () => {
    const geminiRoutes = planRoutesForProvider('gemini', { format: 'chapter', age: 9, pageCount: 12 });
    const alibabaImageIds = MODEL_CATALOG.filter((m) => m.kind === 'image').map((m) => m.id);

    expect(geminiRoutes.outline).toEqual([GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL]);
    expect(geminiRoutes.story).toEqual([GEMINI_PRO_MODEL, GEMINI_FLASH_MODEL]);
    expect(geminiRoutes.cover.every((id) => alibabaImageIds.includes(id))).toBe(true);
    expect(geminiRoutes.page.every((id) => alibabaImageIds.includes(id))).toBe(true);
    expect(geminiRoutes.cover[0]).toBe('wan2.7-image-pro');
    expect(geminiRoutes.page[0]).toBe('wan2.7-image');

    const alibabaRoutes = planRoutesForProvider('alibaba');
    expect(alibabaRoutes.outline[0]).toBe('qwen3.8-flash');
    expect(alibabaRoutes.story[0]).toBe('qwen4-max');

    expect(resolveStoryProvider(undefined)).toBe('alibaba');
    expect(resolveStoryProvider({ storyProvider: 'gemini' })).toBe('gemini');
  });

  it('reports Gemini outline/story routes and Alibaba image routes in RuntimeInfo', () => {
    const info = buildRuntimeInfo([], 'gemini');
    const byTask = Object.fromEntries(info.routing.map((r) => [r.task, r.models]));
    expect(byTask.outline).toEqual([GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL]);
    expect(byTask.story).toEqual([GEMINI_PRO_MODEL, GEMINI_FLASH_MODEL]);
    expect(byTask.cover[0]).toBe('wan2.7-image-pro');
    expect(byTask.page[0]).toBe('wan2.7-image');
  });
});

describe('Gemini textClient calls & error handling', () => {
  it('calls Gemini OpenAI-compatible endpoint with Bearer key and json_object format for English and Arabic JSON', async () => {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      seen.push({
        url: String(input),
        headers: init?.headers as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return jsonResponse({
        choices: [{ message: { content: JSON.stringify({ title: 'قمر لطيف', outline: 'قصة دافئة' }) } }],
      });
    }) as typeof fetch;

    const api = makeApi({ storyProvider: 'gemini', geminiApiKey: 'AIzaSy-gemini-1234' });
    const data = await chatJson<{ title: string; outline: string }>(
      api,
      GEMINI_PRO_MODEL,
      [
        { role: 'system', content: 'Return JSON only.' },
        { role: 'user', content: 'Write an Arabic bedtime story outline.' },
      ],
      { maxTokens: 2048 },
    );

    expect(data).toEqual({ title: 'قمر لطيف', outline: 'قصة دافئة' });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(`${GEMINI_BASE_URL}/chat/completions`);
    expect(seen[0].headers.authorization).toBe('Bearer AIzaSy-gemini-1234');
    expect(seen[0].body.model).toBe(GEMINI_PRO_MODEL);
    expect(seen[0].body.response_format).toEqual({ type: 'json_object' });
    expect(seen[0].body.max_tokens).toBe(8192);
  });

  it('calls Alibaba endpoint and key when storyProvider is alibaba', async () => {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      seen.push({
        url: String(input),
        headers: init?.headers as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return jsonResponse({ choices: [{ message: { content: '{"ok":true}' } }] });
    }) as typeof fetch;

    const api = makeApi({ storyProvider: 'alibaba', geminiApiKey: 'AIzaSy-unused' });
    const data = await chatJson<{ ok: boolean }>(api, 'qwen4-max', [{ role: 'user', content: 'hi' }]);

    expect(data).toEqual({ ok: true });
    expect(seen[0].url).toBe(`${DEFAULT_BASE_URL}/chat/completions`);
    expect(seen[0].headers.authorization).toBe('Bearer sk-alibaba-main-1234');
    expect(seen[0].body.response_format).toBeUndefined();
  });

  it('throws friendly errors when Gemini key is missing, rejected, or quota-exceeded', async () => {
    await expect(
      chat(makeApi({ storyProvider: 'gemini', geminiApiKey: '' }), GEMINI_FLASH_MODEL, [{ role: 'user', content: 'hi' }]),
    ).rejects.toThrow(/No Google Gemini API key is configured/);

    globalThis.fetch = vi.fn(async () =>
      jsonResponse({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400),
    ) as typeof fetch;
    await expect(
      chat(makeApi({ storyProvider: 'gemini', geminiApiKey: 'AIza-bad' }), GEMINI_FLASH_MODEL, [{ role: 'user', content: 'hi' }]),
    ).rejects.toThrow(/Google Gemini API key was rejected/);

    globalThis.fetch = vi.fn(async () =>
      jsonResponse({ error: { message: 'RESOURCE_EXHAUSTED: quota exceeded' } }, 429),
    ) as typeof fetch;
    await expect(
      chat(makeApi({ storyProvider: 'gemini', geminiApiKey: 'AIza-quota' }), GEMINI_PRO_MODEL, [{ role: 'user', content: 'hi' }]),
    ).rejects.toThrow(/quota or rate limit/i);
  });
});

describe('BookGenerator end-to-end with Gemini storyteller + Alibaba illustrations', () => {
  const outlinePayload = {
    title: 'The Star Lantern',
    outline: 'Layla builds a lantern of kindness.',
    bible: {
      setting: 'a cosy courtyard at dusk',
      style: 'warm 2D storybook gouache',
      palette: ['#A855F7', '#FFD147'],
      characters: [{ name: 'Layla', description: 'a cheerful 9-year-old girl in a soft yellow headscarf' }],
    },
    pages: [
      { title: 'One', beat: 'Layla finds a brass lantern.' },
      { title: 'Two', beat: 'She polishes it with care.' },
      { title: 'Three', beat: 'Neighbors gather in the garden.' },
      { title: 'Four', beat: 'Everyone shares warm tea.' },
    ],
  };

  const storyPayload = {
    pages: outlinePayload.pages.map((p) => ({
      title: p.title,
      text: `${p.beat} It glowed softly under the twilight sky.`,
      panels: [],
      illustration: p.beat,
    })),
  };

  async function waitForDone(events: GenerationProgress[]): Promise<GenerationProgress> {
    for (let i = 0; i < 400; i += 1) {
      const last = events[events.length - 1];
      if (last && (last.phase === 'done' || last.phase === 'error' || last.phase === 'cancelled')) return last;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('generation timed out');
  }

  it('uses Gemini for outline & story (with automatic Pro -> Flash fallback on 429) while keeping illustrations on Alibaba', async () => {
    const config = new ConfigStore(root);
    const profiles = new ProfileStore(root);
    const library = new LibraryStore(root);
    const profileId = profiles.create({ name: 'Layla', age: 9, avatar: '🦊' }).id;
    const events: GenerationProgress[] = [];

    const GEMINI_SECRET = 'AIzaSy-storyteller-secret-5555';
    const ALIBABA_SECRET = 'sk-alibaba-art-7777';

    config.update({
      api: {
        apiKey: ALIBABA_SECRET,
        storyProvider: 'gemini',
        geminiApiKey: GEMINI_SECRET,
      },
    });

    const geminiCalls: string[] = [];
    const alibabaImageCalls: { url: string; auth: string; model: string }[] = [];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.startsWith(GEMINI_BASE_URL)) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        geminiCalls.push(body.model);
        expect(headers.authorization).toBe(`Bearer ${GEMINI_SECRET}`);

        // Outline uses gemini-2.5-flash first
        if (geminiCalls.length === 1) {
          return jsonResponse({ choices: [{ message: { content: JSON.stringify(outlinePayload) } }] });
        }
        // Story tries gemini-2.5-pro first -> simulate 429 quota error so it falls back to gemini-2.5-flash!
        if (body.model === GEMINI_PRO_MODEL) {
          return jsonResponse({ error: { message: 'RESOURCE_EXHAUSTED quota exceeded' } }, 429);
        }
        return jsonResponse({ choices: [{ message: { content: JSON.stringify(storyPayload) } }] });
      }

      if (url.includes('/api/v1/services/aigc/multimodal-generation/generation')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
        alibabaImageCalls.push({ url, auth: headers.authorization, model: body.model });
        return jsonResponse({
          output: {
            choices: [{ message: { content: [{ image: 'https://cdn.example.com/art.png' }] } }],
          },
        });
      }

      if (url === 'https://cdn.example.com/art.png') {
        return new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { status: 200 });
      }

      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const generator = new BookGenerator({
      config,
      skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
      library,
      profiles,
      state: new StateStore(root),
      emit: (progress) => events.push(progress),
    });

    const req: GenerateRequest = {
      profileId,
      title: 'The Star Lantern',
      idea: 'A girl makes a lantern for her neighbors',
      format: 'chapter',
      genre: 'kindness',
      language: 'en',
      pageCount: 4,
      age: 9,
    };

    generator.start(req);
    const final = await waitForDone(events);

    expect(final.phase).toBe('done');
    // Outline -> Flash; Story batch 1 -> Pro (429) -> fallback to Flash
    expect(geminiCalls).toEqual([GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL, GEMINI_FLASH_MODEL]);

    // Cover + 4 pages must all go to Alibaba DashScope with Alibaba key
    expect(alibabaImageCalls).toHaveLength(5);
    for (const call of alibabaImageCalls) {
      expect(call.url).toContain('maas.aliyuncs.com');
      expect(call.auth).toBe(`Bearer ${ALIBABA_SECRET}`);
      expect(call.model).toMatch(/^(wan2\.7-image|qwen-image)/);
    }

    const saved = library.get(final.bookId)!;
    expect(saved.modelsUsed.outline).toBe(GEMINI_FLASH_MODEL);
    expect(saved.modelsUsed.story).toBe(GEMINI_FLASH_MODEL);
    expect(saved.modelsUsed.cover).toBe('wan2.7-image-pro');
    expect(saved.modelsUsed.page).toBe('wan2.7-image');
    expect(saved.cover.source).toBe('ai');
    expect(saved.pages.every((p) => p.image.source === 'ai')).toBe(true);

    // Neither secret may ever leak into progress events or warnings
    const serialized = JSON.stringify({ events, saved });
    expect(serialized).not.toContain(GEMINI_SECRET);
    expect(serialized).not.toContain(ALIBABA_SECRET);
  });

  it('fails with a friendly message when Gemini is selected without a Gemini API key', async () => {
    const config = new ConfigStore(root);
    const profiles = new ProfileStore(root);
    const library = new LibraryStore(root);
    const profileId = profiles.create({ name: 'Omar', age: 7, avatar: '🐼' }).id;
    const events: GenerationProgress[] = [];

    config.update({ api: { apiKey: 'sk-alibaba-only', storyProvider: 'gemini', geminiApiKey: '' } });

    const generator = new BookGenerator({
      config,
      skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
      library,
      profiles,
      state: new StateStore(root),
      emit: (progress) => events.push(progress),
    });

    generator.start({
      profileId,
      title: 'Test',
      idea: '',
      format: 'chapter',
      genre: 'adventure',
      language: 'en',
      pageCount: 4,
      age: 7,
    });

    const final = await waitForDone(events);
    expect(final.phase).toBe('error');
    expect(final.error).toMatch(/No Google Gemini API key is set yet/);
  });
});

describe('Illustrations & Voice remain strictly on Alibaba regardless of storyProvider', () => {
  it('imageClient always resolves Alibaba key and endpoint even when storyProvider is gemini', async () => {
    const api = makeApi({
      apiKey: 'sk-alibaba-img',
      storyProvider: 'gemini',
      geminiApiKey: 'AIzaSy-gemini-never-for-images',
    });

    expect(imageApiKey(api)).toBe('sk-alibaba-img');
    expect(imageBaseUrl(api)).toBe(DEFAULT_BASE_URL);

    let capturedUrl = '';
    let capturedAuth = '';
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.includes('multimodal-generation')) {
        capturedUrl = url;
        capturedAuth = (init?.headers as Record<string, string>).authorization;
        return jsonResponse({
          output: { choices: [{ message: { content: [{ image: 'https://cdn.example.com/pic.png' }] } }] },
        });
      }
      return new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), { status: 200 });
    }) as typeof fetch;

    const img = await generateImage(api, 'wan2.7-image', 'a smiling fox');
    expect(img.transport).toBe('dashscope-multimodal');
    expect(capturedUrl).toContain('aliyuncs.com');
    expect(capturedAuth).toBe('Bearer sk-alibaba-img');
  });

  it('voice:transcribe IPC handler strictly uses Alibaba ASR even when storyProvider is gemini', async () => {
    const services = createServices(root, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
    registerIpc(services);

    services.config.update({
      api: {
        apiKey: 'sk-alibaba-voice',
        storyProvider: 'gemini',
        geminiApiKey: 'AIzaSy-gemini-never-for-voice',
      },
    });

    let capturedUrl = '';
    let capturedAuth = '';
    let capturedModel = '';
    globalThis.fetch = vi.fn(async (input, init) => {
      capturedUrl = String(input);
      capturedAuth = (init?.headers as Record<string, string>).Authorization;
      capturedModel = (JSON.parse(String(init?.body ?? '{}')) as { model: string }).model;
      return jsonResponse({ output: { text: 'A brave little owl' } });
    }) as typeof fetch;

    const transcribe = ipcHandlers.get('voice:transcribe')!;
    expect(transcribe).toBeDefined();

    const audioBase64 = Buffer.from('fake-webm-audio').toString('base64');
    const res = await transcribe(null, {
      audioData: `data:audio/webm;base64,${audioBase64}`,
      language: 'en',
    });

    expect(res).toEqual({ text: 'A brave little owl' });
    expect(capturedUrl).toContain('aliyuncs.com');
    expect(capturedAuth).toBe('Bearer sk-alibaba-voice');
    expect(capturedModel).toBe('qwen-audio-3.0-asr-flash');
  });
});

describe('Gemini connection test IPC handler', () => {
  it('requires a valid Dad PIN session token', async () => {
    const config = new ConfigStore(root);
    const session = new DadSession();
    await expect(handleTestGemini(config, session, { token: 'invalid-token' })).rejects.toThrow();
  });

  it('returns clear error when no Gemini key is provided or saved', async () => {
    const config = new ConfigStore(root);
    const session = new DadSession();
    const { token } = session.unlock('1308', config.load().pin);

    const res = await handleTestGemini(config, session, { token: token! });
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/Add a Google Gemini API key first/);
  });

  it('succeeds against Gemini models endpoint and strips models/ prefix', async () => {
    const services = createServices(root, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
    registerIpc(services);
    const { token } = services.session.unlock('1308', services.config.load().pin);

    let capturedAuth = '';
    let capturedUrl = '';
    globalThis.fetch = vi.fn(async (input, init) => {
      capturedUrl = String(input);
      capturedAuth = (init?.headers as Record<string, string>).authorization;
      return jsonResponse({
        data: [{ id: 'models/gemini-2.5-pro' }, { id: 'models/gemini-2.5-flash' }],
      });
    }) as typeof fetch;

    const testGemini = ipcHandlers.get('config:testGemini')!;
    const res = (await testGemini(null, { token: token!, geminiApiKey: 'AIzaSy-valid-key' })) as {
      ok: boolean;
      message: string;
      models: string[];
    };

    expect(res.ok).toBe(true);
    expect(res.models).toEqual(['gemini-2.5-pro', 'gemini-2.5-flash']);
    expect(capturedUrl).toBe(`${GEMINI_BASE_URL}/models`);
    expect(capturedAuth).toBe('Bearer AIzaSy-valid-key');
    // Unsaved test key must not overwrite saved config
    expect(services.config.load().api.geminiApiKey).toBe('');
  });

  it('falls back to a lightweight gemini-2.5-flash ping when models list endpoint returns 404', async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/models')) {
        return jsonResponse({ error: { message: 'Not found' } }, 404);
      }
      return jsonResponse({ choices: [{ message: { content: 'ready' } }] });
    }) as typeof fetch;

    const res = await testGeminiConnection(makeApi({ geminiApiKey: 'AIzaSy-ping-ok' }));
    expect(res.ok).toBe(true);
    expect(res.message).toContain('ready');
    expect(res.models).toEqual([GEMINI_FLASH_MODEL]);
    expect(calls).toEqual([`${GEMINI_BASE_URL}/models`, `${GEMINI_BASE_URL}/chat/completions`]);
  });

  it('reports auth error clearly without issuing an extra fallback ping', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ error: { message: 'API_KEY_INVALID: API key not valid' } }, 400),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const res = await testGeminiConnection(makeApi({ geminiApiKey: 'AIzaSy-bad-key' }));
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/Google Gemini API key was rejected/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports network errors clearly', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('fetch failed: ENOTFOUND generativelanguage.googleapis.com');
    }) as typeof fetch;

    const res = await testGeminiConnection(makeApi({ geminiApiKey: 'AIzaSy-offline-key' }));
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/Could not reach Google Gemini/);
  });

  it('tests the saved Gemini key when request omits geminiApiKey', async () => {
    const config = new ConfigStore(root);
    config.update({ api: { geminiApiKey: 'AIzaSy-saved-in-disk' } });
    const session = new DadSession();
    const { token } = session.unlock('1308', config.load().pin);

    let capturedAuth = '';
    globalThis.fetch = vi.fn(async (_input, init) => {
      capturedAuth = (init?.headers as Record<string, string>).authorization;
      return jsonResponse({ data: [{ id: 'gemini-2.5-flash' }] });
    }) as typeof fetch;

    const res = await handleTestGemini(config, session, { token: token! });
    expect(res.ok).toBe(true);
    expect(capturedAuth).toBe('Bearer AIzaSy-saved-in-disk');
  });
});
