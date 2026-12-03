import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_BASE_URL,
  GEMINI_FLASH_MODEL,
  GEMINI_LEGACY_FLASH_MODEL,
  GEMINI_NATIVE_BASE_URL,
  GEMINI_PRO_MODEL,
  MODEL_CATALOG,
} from '../src/shared/catalog';
import {
  planRoutesForProvider,
  resolveGeminiRoute,
  resolveGeminiThinkingBudget,
  resolveStoryProvider,
} from '../src/shared/routing';
import { buildRuntimeInfo } from '../src/shared/runtime';
import type { ApiConfig, Book, GenerateRequest, GenerationProgress, TokenUsage } from '../src/shared/types';
import { BookGenerator } from '../src/main/ai/generator';
import { generateImage, imageApiKey, imageBaseUrl } from '../src/main/ai/imageClient';
import { storyMessages, systemPrompt } from '../src/main/ai/prompts';
import {
  chat,
  chatJson,
  geminiGenerateContentEndpoint,
  parseGeminiUsage,
  parseOpenAiUsage,
} from '../src/main/ai/textClient';
import { parseAudioDataUrl, transcribeVoice } from '../src/main/ai/voiceClient';
import { createServices, registerIpc } from '../src/main/ipc';
import { loadSkills } from '../src/main/skills';
import { ConfigStore, defaultConfig, normalizeConfig, toSafeConfig } from '../src/main/store/configStore';
import { LibraryStore, normalizeBook } from '../src/main/store/libraryStore';
import { ProfileStore } from '../src/main/store/profileStore';
import { DiagnosticsStore } from '../src/main/store/diagnosticsStore';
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

function geminiCandidate(
  text: string,
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
    thoughtsTokenCount?: number;
  },
) {
  return {
    candidates: [{ content: { parts: [{ text }] } }],
    ...(usageMetadata ? { usageMetadata } : {}),
  };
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

describe('Gemini smart automatic storyteller routing & thinkingBudget', () => {
  it('leads every outline route with the current flash model, keeping retired ids as fallbacks', () => {
    expect(resolveGeminiRoute('outline', { format: 'chapter', age: 10, pageCount: 20 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_LEGACY_FLASH_MODEL,
      GEMINI_PRO_MODEL,
    ]);
  });

  it('still prefers pro ahead of legacy flash for richer chapter books, ages 8+, and long books', () => {
    expect(resolveGeminiRoute('story', { format: 'chapter', age: 8, pageCount: 8 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_PRO_MODEL,
      GEMINI_LEGACY_FLASH_MODEL,
    ]);
    expect(resolveGeminiRoute('story', { format: 'graphic', age: 9, pageCount: 6 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_PRO_MODEL,
      GEMINI_LEGACY_FLASH_MODEL,
    ]);
    expect(resolveGeminiRoute('story', { format: 'graphic', age: 5, pageCount: 12 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_PRO_MODEL,
      GEMINI_LEGACY_FLASH_MODEL,
    ]);
    expect(resolveGeminiRoute('story', { format: 'chapter', age: 7, pageCount: 8 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_PRO_MODEL,
      GEMINI_LEGACY_FLASH_MODEL,
    ]);
  });

  it('routes younger / shorter books through legacy flash before pro', () => {
    expect(resolveGeminiRoute('story', { format: 'chapter', age: 4, pageCount: 6 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_LEGACY_FLASH_MODEL,
      GEMINI_PRO_MODEL,
    ]);
    expect(resolveGeminiRoute('story', { format: 'graphic', age: 6, pageCount: 6 })).toEqual([
      GEMINI_FLASH_MODEL,
      GEMINI_LEGACY_FLASH_MODEL,
      GEMINI_PRO_MODEL,
    ]);
  });

  it('selects sensible thinkingBudget caps per task and model', () => {
    // Lightweight tasks: 0 (disabled) on Flash, clamped to 128 minimum on Pro
    expect(resolveGeminiThinkingBudget(GEMINI_FLASH_MODEL, 'voice')).toBe(0);
    expect(resolveGeminiThinkingBudget(GEMINI_FLASH_MODEL, 'title')).toBe(0);
    expect(resolveGeminiThinkingBudget(GEMINI_FLASH_MODEL, 'word')).toBe(0);
    expect(resolveGeminiThinkingBudget(GEMINI_FLASH_MODEL, 'ping')).toBe(0);
    expect(resolveGeminiThinkingBudget(GEMINI_PRO_MODEL, 'title')).toBe(128);

    // Outlines: low/bounded
    expect(resolveGeminiThinkingBudget(GEMINI_FLASH_MODEL, 'outline')).toBe(256);
    expect(resolveGeminiThinkingBudget(GEMINI_PRO_MODEL, 'outline')).toBe(512);

    // Young picture books: low/bounded
    expect(resolveGeminiThinkingBudget(GEMINI_FLASH_MODEL, 'story', { format: 'chapter', age: 4, pageCount: 6 })).toBe(512);

    // Chapter books & older/longer books: moderate bounded cap
    expect(resolveGeminiThinkingBudget(GEMINI_PRO_MODEL, 'story', { format: 'chapter', age: 8, pageCount: 8 })).toBe(1024);
    expect(resolveGeminiThinkingBudget(GEMINI_PRO_MODEL, 'story', { format: 'chapter', age: 11, pageCount: 14 })).toBe(1536);
    expect(resolveGeminiThinkingBudget(GEMINI_FLASH_MODEL, 'story', { format: 'chapter', age: 11, pageCount: 14 })).toBe(1024);
  });

  it('keeps cover and page illustration routes strictly on Alibaba even when Gemini is storyteller', () => {
    const geminiRoutes = planRoutesForProvider('gemini', { format: 'chapter', age: 9, pageCount: 12 });
    const alibabaImageIds = MODEL_CATALOG.filter((m) => m.kind === 'image').map((m) => m.id);

    expect(geminiRoutes.outline).toEqual([GEMINI_FLASH_MODEL, GEMINI_LEGACY_FLASH_MODEL, GEMINI_PRO_MODEL]);
    expect(geminiRoutes.story).toEqual([GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL, GEMINI_LEGACY_FLASH_MODEL]);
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

  it('reports Gemini outline/story routes, Alibaba image routes, and recentUsage in RuntimeInfo', () => {
    const info = buildRuntimeInfo([], 'gemini', [
      {
        bookId: 'b1',
        bookTitle: 'Moon Lantern',
        provider: 'gemini',
        inputTokens: 1200,
        outputTokens: 600,
        cachedTokens: 800,
        imageCount: 5,
        modelsUsed: { outline: GEMINI_FLASH_MODEL, story: GEMINI_PRO_MODEL },
        completedAt: '2026-11-28T00:00:00.000Z',
        status: 'complete',
      },
    ]);
    const byTask = Object.fromEntries(info.routing.map((r) => [r.task, r.models]));
    expect(byTask.outline).toEqual([GEMINI_FLASH_MODEL, GEMINI_LEGACY_FLASH_MODEL, GEMINI_PRO_MODEL]);
    expect(byTask.story).toEqual([GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL, GEMINI_LEGACY_FLASH_MODEL]);
    expect(byTask.cover[0]).toBe('wan2.7-image-pro');
    expect(byTask.page[0]).toBe('wan2.7-image');
    expect(info.recentUsage).toHaveLength(1);
    expect(info.recentUsage![0].cachedTokens).toBe(800);
  });
});

describe('Prefix-cache-friendly prompt ordering', () => {
  it('places static rules before dynamic per-book MCP context in systemPrompt', () => {
    const prompt = systemPrompt({
      skills: 'SKILL CONTENT',
      steering: [{ id: 's1', title: 'Warm', text: 'End warmly', enabled: true }],
      mcpContext: 'DYNAMIC_BOOK_REFERENCE_123',
    });
    const jsonRulePos = prompt.indexOf('Always answer with a single valid JSON object');
    const mcpPos = prompt.indexOf('DYNAMIC_BOOK_REFERENCE_123');
    expect(jsonRulePos).toBeGreaterThan(0);
    expect(mcpPos).toBeGreaterThan(jsonRulePos);
  });

  it('keeps an identical static prefix across story batches so implicit prefix caching hits', () => {
    const sample: Book = normalizeBook({
      id: 'b1',
      title: 'The Star Lantern',
      author: 'Layla',
      format: 'chapter',
      language: 'en',
      age: 8,
      pageCount: 8,
      outline: 'A warm adventure.',
      bible: {
        setting: 'a quiet rooftop garden',
        style: 'soft gouache',
        palette: ['#A855F7'],
        characters: [{ name: 'Layla', description: 'yellow headscarf' }],
      },
    })!;
    const ctx = { skills: 'STATIC SKILLS', steering: [] };
    const batch1 = storyMessages(sample, [{ title: 'P1', beat: 'Beat one' }], 1, ctx, '');
    const batch2 = storyMessages(sample, [{ title: 'P2', beat: 'Beat two' }], 2, ctx, 'Tail of page one.');

    expect(batch1[0].content).toBe(batch2[0].content);
    const marker = 'Current batch:';
    const prefix1 = batch1[1].content.slice(0, batch1[1].content.indexOf(marker));
    const prefix2 = batch2[1].content.slice(0, batch2[1].content.indexOf(marker));
    expect(prefix1.length).toBeGreaterThan(200);
    expect(prefix1).toBe(prefix2);
  });
});

describe('Gemini native textClient calls, usage parsing & error handling', () => {
  it('calls Gemini native generateContent with x-goog-api-key, systemInstruction, responseMimeType, thinkingBudget, and reports token usage', async () => {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      seen.push({
        url: String(input),
        headers: init?.headers as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: 'internal reasoning to ignore' },
                { text: JSON.stringify({ title: 'قمر لطيف', outline: 'قصة دافئة' }) },
              ],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 950,
          candidatesTokenCount: 220,
          thoughtsTokenCount: 180,
          cachedContentTokenCount: 600,
        },
      });
    }) as typeof fetch;

    const api = makeApi({ storyProvider: 'gemini', geminiApiKey: 'AIzaSy-gemini-1234' });
    let capturedUsage: TokenUsage | null = null;
    const data = await chatJson<{ title: string; outline: string }>(
      api,
      GEMINI_PRO_MODEL,
      [
        { role: 'system', content: 'Return JSON only.' },
        { role: 'user', content: 'Write an Arabic bedtime story outline.' },
      ],
      {
        maxTokens: 2048,
        thinkingTask: 'story',
        routeContext: { format: 'chapter', age: 8, pageCount: 8 },
        onUsage: (u) => {
          capturedUsage = u;
        },
      },
    );

    expect(data).toEqual({ title: 'قمر لطيف', outline: 'قصة دافئة' });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(geminiGenerateContentEndpoint(GEMINI_PRO_MODEL));
    expect(seen[0].headers['x-goog-api-key']).toBe('AIzaSy-gemini-1234');
    expect(seen[0].body.systemInstruction).toEqual({ parts: [{ text: 'Return JSON only.' }] });
    expect(seen[0].body.generationConfig).toMatchObject({
      responseMimeType: 'application/json',
      maxOutputTokens: 2048 + 1024,
      thinkingConfig: { thinkingBudget: 1024 },
    });
    expect(capturedUsage).toEqual({
      inputTokens: 950,
      outputTokens: 400,
      cachedTokens: 600,
      thinkingTokens: 180,
    });
  });

  it('parses both Gemini and OpenAI/Alibaba usage structures accurately', () => {
    expect(
      parseGeminiUsage({
        promptTokenCount: 1000,
        candidatesTokenCount: 300,
        thoughtsTokenCount: 150,
        cachedContentTokenCount: 700,
      }),
    ).toEqual({ inputTokens: 1000, outputTokens: 450, cachedTokens: 700, thinkingTokens: 150 });
    expect(parseGeminiUsage(null)).toBeNull();

    expect(
      parseOpenAiUsage({
        prompt_tokens: 500,
        completion_tokens: 200,
        prompt_tokens_details: { cached_tokens: 120 },
      }),
    ).toEqual({ inputTokens: 500, outputTokens: 200, cachedTokens: 120 });
    expect(parseOpenAiUsage(undefined)).toBeNull();
  });

  it('calls Alibaba endpoint and key when storyProvider is alibaba and reports Alibaba usage', async () => {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      seen.push({
        url: String(input),
        headers: init?.headers as Record<string, string>,
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      });
      return jsonResponse({
        choices: [{ message: { content: '{"ok":true}' } }],
        usage: { prompt_tokens: 310, completion_tokens: 45 },
      });
    }) as typeof fetch;

    const api = makeApi({ storyProvider: 'alibaba', geminiApiKey: 'AIzaSy-unused' });
    let capturedUsage: TokenUsage | null = null;
    const data = await chatJson<{ ok: boolean }>(api, 'qwen4-max', [{ role: 'user', content: 'hi' }], {
      onUsage: (u) => {
        capturedUsage = u;
      },
    });

    expect(data).toEqual({ ok: true });
    expect(seen[0].url).toBe(`${DEFAULT_BASE_URL}/chat/completions`);
    expect(seen[0].headers.authorization).toBe('Bearer sk-alibaba-main-1234');
    expect(seen[0].body.response_format).toBeUndefined();
    expect(capturedUsage).toEqual({ inputTokens: 310, outputTokens: 45, cachedTokens: 0 });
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

describe('Tell Bushi voice transcription is proxied and activation-gated', () => {
  const sampleBase64 = Buffer.from('fake-webm-child-voice').toString('base64');
  const sampleWebmDataUrl = `data:audio/webm;codecs=opus;base64,${sampleBase64}`;
  const capabilities = {
    canGenerateStories: true,
    canTranscribeVoice: true,
    canGenerateImages: true,
    canRegenerateImages: true,
    canUseReadAloud: true,
    canPreviewVoices: true,
    developerModeEnabled: false,
  };

  it('parses valid audio data URLs and rejects invalid/oversized audio', () => {
    const parsed = parseAudioDataUrl(sampleWebmDataUrl);
    expect(parsed.mimeType).toBe('audio/webm');
    expect(parsed.format).toBe('webm');
    expect(parsed.base64).toBe(sampleBase64);

    const ogg = parseAudioDataUrl(`data:audio/ogg;codecs=opus;base64,${sampleBase64}`);
    expect(ogg.mimeType).toBe('audio/ogg');
    expect(ogg.format).toBe('ogg');

    const mp4 = parseAudioDataUrl(`data:audio/mp4;base64,${sampleBase64}`);
    expect(mp4.mimeType).toBe('audio/mp4');
    expect(mp4.format).toBe('mp4');

    expect(() => parseAudioDataUrl('data:text/plain;base64,SGVsbG8=')).toThrow(/not supported/i);
    expect(() => parseAudioDataUrl(`data:audio/webm;base64,${'A'.repeat(14 * 1024 * 1024 + 10)}`)).toThrow(/too large/i);
  });

  it('rejects transcription before activation without contacting any provider', async () => {
    const services = createServices(root, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
    registerIpc(services);
    services.config.update({ api: { apiKey: 'sk-alibaba-local', geminiApiKey: 'AIzaSy-local-stt-key' } });

    let called = false;
    globalThis.fetch = vi.fn(async () => {
      called = true;
      return jsonResponse({});
    }) as typeof fetch;

    await expect(
      ipcHandlers.get('voice:transcribe')!(null, { audioData: sampleWebmDataUrl, language: 'en' }),
    ).rejects.toThrow('bushi-access:activation-required');
    expect(called).toBe(false);
  });

  it('sends the recording to the cloud proxy and never to a provider from the device', async () => {
    const previousUrl = process.env.BUSHI_CLOUD_URL;
    process.env.BUSHI_CLOUD_URL = 'https://cloud.example.com';
    try {
      const services = createServices(root, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
      registerIpc(services);
      services.config.update({ api: { apiKey: '', geminiApiKey: '' } });

      const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
      globalThis.fetch = vi.fn(async (input, init) => {
        const url = String(input);
        calls.push({
          url,
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        if (url.endsWith('/activate')) {
          return jsonResponse({ installationId: 'inst_1', token: 'bb_inst_stt_token', displayName: 'Family', capabilities });
        }
        if (url.endsWith('/config')) return jsonResponse({ config: { version: 1, capabilities }, quota: null });
        if (url.endsWith('/generate')) {
          return jsonResponse({ text: 'A tiny fox who builds a kite', model: 'qwen-audio-3.0-asr-flash', quota: null });
        }
        throw new Error(`unexpected cloud URL: ${url}`);
      }) as typeof fetch;

      await ipcHandlers.get('cloud:activate')!(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });
      const res = await ipcHandlers.get('voice:transcribe')!(null, { audioData: sampleWebmDataUrl, language: 'en' });
      expect(res).toEqual({ text: 'A tiny fox who builds a kite' });

      const generate = calls.find((call) => call.url.endsWith('/generate'));
      expect(generate?.url).toBe('https://cloud.example.com/generate');
      expect(generate?.body).toMatchObject({ task: 'stt', audioData: sampleWebmDataUrl, language: 'en' });
      expect(generate?.headers.Authorization).toBe('Bearer bb_inst_stt_token');
      expect(JSON.stringify(generate?.headers)).not.toContain('AIza');
      expect(calls.some((call) => call.url.includes('googleapis') || call.url.includes('aliyuncs'))).toBe(false);
    } finally {
      if (previousUrl === undefined) delete process.env.BUSHI_CLOUD_URL;
      else process.env.BUSHI_CLOUD_URL = previousUrl;
    }
  });

  it('rejects a disabled transcription capability even when activated', async () => {
    const previousUrl = process.env.BUSHI_CLOUD_URL;
    process.env.BUSHI_CLOUD_URL = 'https://cloud.example.com';
    try {
      const services = createServices(root, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
      registerIpc(services);
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url.endsWith('/activate')) {
          return jsonResponse({
            installationId: 'inst_1',
            token: 'bb_inst_stt_token',
            displayName: 'Family',
            capabilities: { ...capabilities, canTranscribeVoice: false },
          });
        }
        throw new Error(`unexpected cloud URL: ${url}`);
      }) as typeof fetch;
      await ipcHandlers.get('cloud:activate')!(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });
      await expect(
        ipcHandlers.get('voice:transcribe')!(null, { audioData: sampleWebmDataUrl, language: 'ar' }),
      ).rejects.toThrow('bushi-access:capability-disabled');
    } finally {
      if (previousUrl === undefined) delete process.env.BUSHI_CLOUD_URL;
      else process.env.BUSHI_CLOUD_URL = previousUrl;
    }
  });

  it('turns an empty transcript into a friendly retry message', async () => {
    const bridge = { isActivated: () => true, generate: async () => ({ quota: null, text: '   ' }) };
    await expect(transcribeVoice(bridge, sampleWebmDataUrl, 'en')).rejects.toThrow(/hear any words/i);
  });
});

describe('BookGenerator end-to-end with Gemini storyteller, token usage tracking & Alibaba illustrations', () => {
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
    title: 'The Star Lantern',
    bookTheme: {
      presetId: 'midnight-lantern',
      ageTier: '9+',
      artStylePrompt: 'warm 2D storybook gouache',
    },
    styleBible: outlinePayload.bible,
    pages: outlinePayload.pages.map((p) => ({
      title: p.title,
      text: `${p.beat} It glowed softly under the twilight sky.`,
      panels: [],
      visualIntensity: 'normal' as const,
      visual: { kind: 'generated-full' as const, prompt: p.beat },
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

  it('tracks per-book tokens (input, output, cached, thinking) & AI imageCount while falling back to the next model on 429 and keeping illustrations on Alibaba', async () => {
    const config = new ConfigStore(root);
    const profiles = new ProfileStore(root);
    const library = new LibraryStore(root);
    const state = new StateStore(root);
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

    const geminiCalls: { model: string; thinkingBudget?: number; thinkingLevel?: string }[] = [];
    const alibabaImageCalls: { url: string; auth: string; model: string }[] = [];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.startsWith(GEMINI_NATIVE_BASE_URL)) {
        const modelMatch = url.match(/\/models\/([^:]+):generateContent/);
        const model = decodeURIComponent(modelMatch?.[1] ?? '');
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          generationConfig?: { thinkingConfig?: { thinkingBudget?: number; thinkingLevel?: string } };
        };
        const thinkingConfig = body.generationConfig?.thinkingConfig;
        geminiCalls.push({
          model,
          ...(thinkingConfig?.thinkingLevel
            ? { thinkingLevel: thinkingConfig.thinkingLevel }
            : { thinkingBudget: thinkingConfig?.thinkingBudget ?? -1 }),
        });
        expect(headers['x-goog-api-key']).toBe(GEMINI_SECRET);

        // First single-pass story attempt hits a 429 so the route falls through to the next model
        if (geminiCalls.length === 1) {
          return jsonResponse({ error: { message: 'RESOURCE_EXHAUSTED quota exceeded' } }, 429);
        }
        return jsonResponse(
          geminiCandidate(JSON.stringify(storyPayload), {
            promptTokenCount: 1400,
            candidatesTokenCount: 620,
            thoughtsTokenCount: 120,
            cachedContentTokenCount: 900,
          }),
        );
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
      state,
      diagnostics: new DiagnosticsStore(root, config),
      emit: (progress) => events.push(progress),
      safetyCheck: false,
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
    expect(geminiCalls).toEqual([
      { model: GEMINI_FLASH_MODEL, thinkingLevel: 'LOW' },
      { model: GEMINI_PRO_MODEL, thinkingBudget: 1024 },
    ]);

    // Cover + 2 illustrated pages (Tier 9+ caps 4 pages at ceil(4 * 0.30) = 2) go to Alibaba DashScope
    expect(alibabaImageCalls).toHaveLength(3);
    for (const call of alibabaImageCalls) {
      expect(call.url).toContain('maas.aliyuncs.com');
      expect(call.auth).toBe(`Bearer ${ALIBABA_SECRET}`);
      expect(call.model).toMatch(/^(wan2\.7-image|qwen-image)/);
    }

    // Verify cumulative token & image accounting
    expect(final.usage).toMatchObject({
      inputTokens: 1400,
      outputTokens: 740,
      cachedTokens: 900,
      thinkingTokens: 120,
      imageCount: 3,
    });

    // Verify persisted in StateStore and reloaded cleanly with per-provider breakdown
    const persisted = new StateStore(root).recentGenerationUsage();
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({
      bookId: final.bookId,
      bookTitle: 'The Star Lantern',
      provider: 'gemini',
      inputTokens: 1400,
      outputTokens: 740,
      cachedTokens: 900,
      thinkingTokens: 120,
      imageCount: 3,
      status: 'complete',
      byProvider: {
        gemini: {
          inputTokens: 1400,
          outputTokens: 740,
          cachedTokens: 900,
          thinkingTokens: 120,
          imageCount: 0,
        },
        alibaba: {
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          imageCount: 3,
        },
      },
    });

    // Neither secret may ever leak into progress events or warnings
    const saved = library.get(final.bookId)!;
    const serialized = JSON.stringify({ events, saved, persisted });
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
      diagnostics: new DiagnosticsStore(root, config),
      emit: (progress) => events.push(progress),
      safetyCheck: false,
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

describe('Illustrations remain strictly on Alibaba regardless of storyProvider', () => {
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
});