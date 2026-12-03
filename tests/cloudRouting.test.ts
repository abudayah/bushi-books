import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CloudApiError,
  CloudClient,
  CloudQuotaError,
  CloudRevokedError,
  type CloudGenerateRequest,
  type CloudHttpResponse,
  type FetchLike,
} from '../src/main/cloud/cloudClient';
import type { QuotaInfo } from '../src/main/cloud/configCache';
import type { SecretStorageAdapter } from '../src/main/security/secrets';
import { chat, chatJson, formatCloudError, isCloudTerminalError } from '../src/main/ai/textClient';
import { generateImage } from '../src/main/ai/imageClient';
import {
  CLOUD_TTS_MODEL,
  previewGeminiVoice,
  synthesizeBookPageTts,
  synthesizeGeminiSpeech,
} from '../src/main/ai/ttsClient';
import { BookGenerator } from '../src/main/ai/generator';
import { ConfigStore } from '../src/main/store/configStore';
import { LibraryStore, normalizeBook } from '../src/main/store/libraryStore';
import { ProfileStore } from '../src/main/store/profileStore';
import { StateStore } from '../src/main/store/stateStore';
import { DiagnosticsStore } from '../src/main/store/diagnosticsStore';
import { loadSkills } from '../src/main/skills';
import { createServices, registerIpc } from '../src/main/ipc';
import type { ApiConfig, GenerateRequest, GenerationProgress } from '../src/shared/types';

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

const CLOUD_BASE = 'https://cloud.example.com';
const TOKEN = 'bb_inst_secret_token';
const SERVER_CAPABILITIES = {
  canGenerateStories: true,
  canTranscribeVoice: true,
  canGenerateImages: true,
  canRegenerateImages: true,
  canUseReadAloud: true,
  canPreviewVoices: true,
  developerModeEnabled: false,
};

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PCM_BYTES = Buffer.alloc(480, 7);
const MP3_ID3_BYTES = Buffer.concat([Buffer.from('ID3', 'ascii'), Buffer.alloc(64, 0x11)]);
const MP3_SYNC_BYTES = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(64, 0x22)]);

let root = '';
const originalFetch = globalThis.fetch;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-cloud-routing-'));
  ipcHandlers.clear();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
});

function fakeAdapter(): SecretStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (buf) => {
      const text = buf.toString('utf8');
      if (!text.startsWith('enc:')) throw new Error('bad ciphertext');
      return text.slice(4);
    },
  };
}

function quota(used = 1, limit = 10): QuotaInfo {
  return {
    utcDate: '2026-11-29',
    resetsAt: '2026-11-30T00:00:00Z',
    books: { used, limit },
    secondary: { used: 0, limit: 50 },
  };
}

function res(status: number, body: unknown): CloudHttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

function fakeFetch(responses: CloudHttpResponse[]) {
  const calls: FetchCall[] = [];
  const queue = [...responses];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected cloud fetch call: ${url}`);
    return next;
  };
  return { fetchImpl, calls };
}

function activationResponse() {
  return res(200, {
    installationId: 'inst_1',
    token: TOKEN,
    mode: 'teacher',
    label: 'Room 3B',
    quota: quota(),
  });
}

async function activatedCloud(responses: CloudHttpResponse[]) {
  const { fetchImpl, calls } = fakeFetch([activationResponse(), ...responses]);
  const cloud = new CloudClient({
    userDataDir: root,
    apiBaseUrl: CLOUD_BASE,
    fetch: fetchImpl,
    secretAdapter: fakeAdapter(),
    autoFlush: false,
  });
  await cloud.activate({ code: 'BUSHI-TEST-CODE', displayName: 'Room 3B', email: 'owner@example.com' });
  return { cloud, calls };
}

/** No local keys at all: cloud-activated installs must never need them. */
function emptyApi(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    apiKey: '',
    baseUrl: 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',
    imageApiKey: '',
    imageBaseUrl: '',
    timeoutMs: 30000,
    storyProvider: 'alibaba',
    geminiApiKey: '',
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function forbidLocalFetch(): void {
  globalThis.fetch = vi.fn(async (input) => {
    throw new Error(`local provider fetch must not be called in cloud mode: ${String(input)}`);
  }) as typeof fetch;
}

function seedBook(library: LibraryStore, id = 'book_tts') {
  const book = normalizeBook({
    id,
    title: 'The Star Lantern',
    author: 'Layla',
    format: 'picture',
    language: 'en',
    age: 5,
    pageCount: 4,
    outline: 'A warm adventure.',
  })!;
  library.save(book);
  return book;
}

const outlinePayload = {
  title: 'The Star Lantern',
  outline: 'Layla builds a lantern of kindness.',
  bible: {
    setting: 'a cosy courtyard at dusk',
    style: 'warm 2D storybook gouache',
    palette: ['#A855F7', '#FFD147'],
    characters: [{ name: 'Layla', description: 'a cheerful girl in a soft yellow headscarf' }],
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
    ageTier: '5-8',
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

describe('cloud-activated AI routing (no local API keys)', () => {
  it('routes outline calls through POST /generate with bookId, jsonMode and usage', async () => {
    forbidLocalFetch();
    const { cloud, calls } = await activatedCloud([
      res(200, {
        content: '{"title":"The Star Lantern"}',
        usage: { prompt_tokens: 110, completion_tokens: 45, prompt_tokens_details: { cached_tokens: 10 } },
        quota: quota(1, 10),
      }),
    ]);
    const usages: unknown[] = [];
    const answer = await chat(
      emptyApi(),
      'qwen3.8-flash',
      [{ role: 'user', content: 'Plan a story' }],
      {
        cloud,
        cloudTask: 'outline',
        bookId: 'book_abc',
        jsonMode: true,
        temperature: 0.9,
        maxTokens: 2048,
        onUsage: (usage) => usages.push(usage),
      },
    );

    expect(answer).toBe('{"title":"The Star Lantern"}');
    expect(usages).toEqual([{ inputTokens: 110, outputTokens: 45, cachedTokens: 10 }]);
    expect(calls).toHaveLength(2);
    const generate = calls[1];
    expect(generate.url).toBe(`${CLOUD_BASE}/generate`);
    expect(generate.method).toBe('POST');
    expect(generate.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(generate.body).toMatchObject({
      task: 'outline',
      bookId: 'book_abc',
      jsonMode: true,
      temperature: 0.9,
      maxTokens: 2048,
      messages: [{ role: 'user', content: 'Plan a story' }],
    });
  });

  it('routes story calls through the proxy and parses OpenAI-style choices payloads', async () => {
    forbidLocalFetch();
    const { cloud, calls } = await activatedCloud([
      res(200, { choices: [{ message: { content: JSON.stringify(storyPayload) } }], quota: quota(2, 10) }),
    ]);
    const value = await chatJson<{ pages: { title: string; text: string }[] }>(
      emptyApi(),
      'qwen4-max',
      [{ role: 'user', content: 'Write pages 1-4' }],
      {
        cloud,
        cloudTask: 'story',
        bookId: 'book_abc',
        temperature: 0.85,
        maxTokens: 6000,
        validate: (v): v is { pages: { title: string; text: string }[] } =>
          Boolean(v) && typeof v === 'object' && Array.isArray((v as { pages?: unknown }).pages),
      },
    );
    expect(value.pages).toHaveLength(4);
    expect(calls[1].body).toMatchObject({ task: 'story', bookId: 'book_abc', temperature: 0.85, maxTokens: 6000 });
  });

  it('records top-level cloud inputTokens/outputTokens/cachedTokens for diagnostics', async () => {
    forbidLocalFetch();
    const { cloud, calls } = await activatedCloud([
      res(200, { content: 'A lantern is a small lamp.', inputTokens: 120, outputTokens: 45, cachedTokens: 10, quota: null }),
    ]);
    const usages: unknown[] = [];
    const answer = await chat(
      emptyApi(),
      'qwen3.8-flash',
      [{ role: 'user', content: 'Explain lantern' }],
      { cloud, cloudTask: 'explain', maxTokens: 120, temperature: 0.2, onUsage: (usage) => usages.push(usage) },
    );
    expect(answer).toBe('A lantern is a small lamp.');
    expect(usages).toEqual([{ inputTokens: 120, outputTokens: 45, cachedTokens: 10 }]);
    expect(calls[1].body).toMatchObject({ task: 'explain', maxTokens: 120, temperature: 0.2 });
  });

  it('routes cover images through the proxy and decodes base64 image data', async () => {
    forbidLocalFetch();
    const { cloud, calls } = await activatedCloud([
      res(200, { b64_json: PNG_BYTES.toString('base64'), model: 'wan2.7-image-pro', quota: quota(3, 10) }),
    ]);
    const image = await generateImage(emptyApi(), 'wan2.7-image-pro', 'a brass lantern glowing at dusk', {
      cloud,
      cloudTask: 'cover',
      bookId: 'book_abc',
      size: '1024*1536',
    });
    expect(image.buffer.subarray(0, 8)).toEqual(PNG_BYTES.subarray(0, 8));
    expect(image.ext).toBe('png');
    expect(image.transport).toBe('cloud');
    expect(image.model).toBe('wan2.7-image-pro');
    expect(calls[1].body).toMatchObject({
      task: 'cover',
      bookId: 'book_abc',
      prompt: 'a brass lantern glowing at dusk',
      size: '1024*1536',
    });
    expect(typeof calls[1].body?.negativePrompt).toBe('string');
  });

  it('routes page images through the proxy and downloads URL results in the main process', async () => {
    const { cloud, calls } = await activatedCloud([
      res(200, { url: 'https://cdn.example.com/page-01.png', quota: quota(4, 10) }),
    ]);
    const downloads: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      downloads.push(String(input));
      return new Response(Uint8Array.from(PNG_BYTES), { status: 200 });
    }) as typeof fetch;

    const image = await generateImage(emptyApi(), 'wan2.7-image', 'page one illustration', {
      cloud,
      cloudTask: 'page_image',
      bookId: 'book_abc',
      aspect: '1:1',
    });
    expect(image.ext).toBe('png');
    expect(image.transport).toBe('cloud');
    expect(downloads).toEqual(['https://cdn.example.com/page-01.png']);
    expect(calls[1].body).toMatchObject({ task: 'page_image', bookId: 'book_abc' });
  });

  it('downloads cloud imageUrl results in the main process with no SVG fallback', async () => {
    const { cloud, calls } = await activatedCloud([
      res(200, { imageUrl: 'https://cdn.example.com/cover-art.png', model: 'wan2.7-image-pro', quota: quota(4, 10) }),
    ]);
    const downloads: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      downloads.push(String(input));
      return new Response(Uint8Array.from(PNG_BYTES), { status: 200 });
    }) as typeof fetch;

    const image = await generateImage(emptyApi(), 'wan2.7-image-pro', 'a brass lantern glowing at dusk', {
      cloud,
      cloudTask: 'cover',
      bookId: 'book_abc',
    });
    expect(image.transport).toBe('cloud');
    expect(image.ext).toBe('png');
    expect(image.model).toBe('wan2.7-image-pro');
    expect(image.buffer.subarray(0, 8)).toEqual(PNG_BYTES.subarray(0, 8));
    expect(downloads).toEqual(['https://cdn.example.com/cover-art.png']);
    expect(calls[1].body).toMatchObject({ task: 'cover', bookId: 'book_abc' });
  });

  it('sniffs image bytes when the cloud imageUrl has no file extension', async () => {
    const { cloud } = await activatedCloud([
      res(200, { imageUrl: 'https://cdn.example.com/generated/abc123', quota: null }),
    ]);
    globalThis.fetch = vi.fn(async () => new Response(Uint8Array.from(JPEG_BYTES), { status: 200 })) as typeof fetch;

    const image = await generateImage(emptyApi(), 'wan2.7-image', 'page illustration', {
      cloud,
      cloudTask: 'page_image',
    });
    expect(image.transport).toBe('cloud');
    expect(image.ext).toBe('jpg');
    expect(image.buffer.subarray(0, 4)).toEqual(JPEG_BYTES.subarray(0, 4));
  });

  it('decodes data-URL image payloads and detects JPEG bytes', async () => {
    forbidLocalFetch();
    const { cloud } = await activatedCloud([
      res(200, { image: `data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`, quota: null }),
    ]);
    const image = await generateImage(emptyApi(), 'wan2.7-image', 'prompt', {
      cloud,
      cloudTask: 'page_image',
      bookId: 'book_abc',
    });
    expect(image.ext).toBe('jpg');
    expect(image.buffer.subarray(0, 4)).toEqual(JPEG_BYTES.subarray(0, 4));
  });

  it('routes TTS through the proxy, wraps PCM as WAV and never forwards Gemini voices', async () => {
    forbidLocalFetch();
    const { cloud, calls } = await activatedCloud([
      res(200, { audio: PCM_BYTES.toString('base64'), mimeType: 'audio/L16;codec=pcm;rate=24000', quota: quota(5, 10) }),
    ]);
    const speech = await synthesizeGeminiSpeech(emptyApi(), {
      text: 'Once upon a starry evening.',
      language: 'en',
      voice: 'Sulafat',
      cloud,
      bookId: 'book_abc',
    });
    expect(speech.model).toBe(CLOUD_TTS_MODEL);
    expect(speech.voice).toBe('Sulafat');
    expect(speech.extension).toBe('wav');
    expect(speech.buffer.toString('ascii', 0, 4)).toBe('RIFF');
    expect(speech.buffer.toString('ascii', 8, 12)).toBe('WAVE');
    expect(calls[1].body).toMatchObject({
      task: 'tts',
      bookId: 'book_abc',
      text: 'Once upon a starry evening.',
    });
    expect(calls[1].body).toHaveProperty('voice', 'Sulafat');
  });

  it('preserves cloud MP3 bytes untouched when mimeType is audio/mpeg', async () => {
    forbidLocalFetch();
    const { cloud } = await activatedCloud([
      res(200, { audioBase64: MP3_ID3_BYTES.toString('base64'), mimeType: 'audio/mpeg', quota: null }),
    ]);
    const speech = await synthesizeGeminiSpeech(emptyApi(), {
      text: 'Once upon a starry evening.',
      language: 'en',
      cloud,
      bookId: 'book_abc',
    });
    expect(speech.model).toBe(CLOUD_TTS_MODEL);
    expect(speech.extension).toBe('mp3');
    expect(speech.mimeType).toBe('audio/mpeg');
    expect(speech.buffer.equals(MP3_ID3_BYTES)).toBe(true);
  });

  it('sniffs ID3 magic bytes and keeps MP3 intact when the cloud omits mimeType', async () => {
    forbidLocalFetch();
    const { cloud } = await activatedCloud([
      res(200, { audioBase64: MP3_ID3_BYTES.toString('base64'), quota: null }),
    ]);
    const speech = await synthesizeGeminiSpeech(emptyApi(), {
      text: 'Once upon a starry evening.',
      language: 'en',
      cloud,
    });
    expect(speech.extension).toBe('mp3');
    expect(speech.mimeType).toBe('audio/mpeg');
    expect(speech.buffer.equals(MP3_ID3_BYTES)).toBe(true);
    expect(speech.buffer.toString('ascii', 0, 4)).not.toBe('RIFF');
  });

  it('sniffs MPEG frame-sync bytes and keeps MP3 intact when the cloud omits mimeType', async () => {
    forbidLocalFetch();
    const { cloud } = await activatedCloud([
      res(200, { audioBase64: MP3_SYNC_BYTES.toString('base64'), quota: null }),
    ]);
    const speech = await synthesizeGeminiSpeech(emptyApi(), {
      text: 'Once upon a starry evening.',
      language: 'en',
      cloud,
    });
    expect(speech.extension).toBe('mp3');
    expect(speech.mimeType).toBe('audio/mpeg');
    expect(speech.buffer.equals(MP3_SYNC_BYTES)).toBe(true);
  });

  it('forwards Alibaba TTS voices like Cherry to the cloud proxy', async () => {
    forbidLocalFetch();
    const { cloud, calls } = await activatedCloud([
      res(200, { audioBase64: MP3_ID3_BYTES.toString('base64'), mimeType: 'audio/mpeg', quota: null }),
    ]);
    const speech = await synthesizeGeminiSpeech(emptyApi(), {
      text: 'Once upon a starry evening.',
      language: 'en',
      voice: 'Cherry',
      cloud,
      bookId: 'book_abc',
    });
    expect(speech.extension).toBe('mp3');
    expect(calls[1].body).toMatchObject({ task: 'tts', bookId: 'book_abc', voice: 'Cherry' });
  });

  it('synthesizes book page TTS via the proxy without a Gemini key and caches per book', async () => {
    forbidLocalFetch();
    const library = new LibraryStore(root);
    seedBook(library);
    const { cloud, calls } = await activatedCloud([
      res(200, { audio: PCM_BYTES.toString('base64'), mimeType: 'audio/L16;codec=pcm;rate=24000', quota: null }),
    ]);
    const req = { bookId: 'book_tts', pageIndex: 1, text: 'Once upon a starry evening.', language: 'en' as const };

    const first = await synthesizeBookPageTts(emptyApi(), library, req, cloud);
    expect(first.ok).toBe(true);
    expect(first.cached).toBe(false);
    expect(first.model).toBe(CLOUD_TTS_MODEL);
    expect(first.audioUrl).toContain('bushi://app/library/book_tts/');

    const second = await synthesizeBookPageTts(emptyApi(), library, req, cloud);
    expect(second.ok).toBe(true);
    expect(second.cached).toBe(true);
    expect(calls).toHaveLength(2); // activation + one generate; the cache hit costs nothing
  });
});

describe('unactivated cloud keeps local Dad mode untouched', () => {
  it('chat still calls Alibaba directly with the local key when cloud is not activated', async () => {
    const { cloud, calls } = await activatedCloud([]);
    cloud.deactivate();
    const localCalls: { url: string; auth: string }[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      localCalls.push({
        url: String(input),
        auth: ((init?.headers ?? {}) as Record<string, string>).authorization ?? '',
      });
      return jsonResponse({ choices: [{ message: { content: 'local answer' } }] });
    }) as typeof fetch;

    const answer = await chat(
      emptyApi({ apiKey: 'sk-local-dad-key' }),
      'qwen3.8-flash',
      [{ role: 'user', content: 'hello' }],
      { cloud, cloudTask: 'story', bookId: 'book_abc' },
    );
    expect(answer).toBe('local answer');
    expect(localCalls).toHaveLength(1);
    expect(localCalls[0].url).toContain('/chat/completions');
    expect(localCalls[0].auth).toBe('Bearer sk-local-dad-key');
    expect(calls).toHaveLength(1); // activation only, no /generate
  });

  it('generateImage still uses DashScope locally when cloud is not activated', async () => {
    const { cloud, calls } = await activatedCloud([]);
    cloud.deactivate();
    const localUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      localUrls.push(url);
      if (url.includes('multimodal-generation')) {
        return jsonResponse({ output: { choices: [{ message: { content: [{ image: 'https://cdn.example.com/local.png' }] } }] } });
      }
      return new Response(Uint8Array.from(PNG_BYTES), { status: 200 });
    }) as typeof fetch;

    const image = await generateImage(
      emptyApi({ apiKey: 'sk-local-image-key' }),
      'wan2.7-image-pro',
      'a lantern',
      { cloud, cloudTask: 'cover', bookId: 'book_abc' },
    );
    expect(image.transport).toBe('dashscope-multimodal');
    expect(localUrls.some((url) => url.includes('multimodal-generation'))).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('synthesizeGeminiSpeech still uses the local Gemini key when cloud is not activated', async () => {
    const { cloud, calls } = await activatedCloud([]);
    cloud.deactivate();
    const localUrls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      localUrls.push(String(input));
      return jsonResponse({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: PCM_BYTES.toString('base64') } }] } }],
      });
    }) as typeof fetch;

    const speech = await synthesizeGeminiSpeech(
      emptyApi({ geminiApiKey: 'AIza-local-tts-key' }),
      { text: 'Once upon a time.', language: 'en', cloud, bookId: 'book_abc' },
    );
    expect(speech.model).not.toBe(CLOUD_TTS_MODEL);
    expect(localUrls.some((url) => url.includes('generativelanguage.googleapis.com'))).toBe(true);
    expect(calls).toHaveLength(1);
  });
});

describe('cloud quota and revocation errors surface friendly messages', () => {
  it('CloudQuotaError carries a friendly used/limit message including the server text', async () => {
    forbidLocalFetch();
    const { cloud } = await activatedCloud([
      res(429, { error: { message: 'Daily book quota exceeded.' }, quota: quota(7, 10) }),
    ]);
    const error = await chat(emptyApi(), 'qwen3.8-flash', [{ role: 'user', content: 'hi' }], {
      cloud,
      cloudTask: 'outline',
      bookId: 'book_abc',
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(CloudQuotaError);
    expect(isCloudTerminalError(error)).toBe(true);
    const friendly = formatCloudError(error);
    expect(friendly.message).toContain('You have used 7 of 10 books today');
    expect(friendly.message).toContain('Daily book quota exceeded.');
    expect(friendly.cause).toBe(error);
  });

  it('CloudQuotaError without quota details still surfaces the server message', () => {
    const friendly = formatCloudError(new CloudQuotaError('Try again tomorrow.', null));
    expect(friendly.message).toContain('daily cloud book limit');
    expect(friendly.message).toContain('Try again tomorrow.');
  });

  it('CloudRevokedError surfaces a friendly re-activation message', async () => {
    forbidLocalFetch();
    const { cloud } = await activatedCloud([res(403, { error: { message: 'revoked' } })]);
    const error = await chat(emptyApi(), 'qwen3.8-flash', [{ role: 'user', content: 'hi' }], {
      cloud,
      cloudTask: 'story',
      bookId: 'book_abc',
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(CloudRevokedError);
    const friendly = formatCloudError(error);
    expect(friendly.message).toMatch(/revoked/i);
    expect(friendly.message).toMatch(/activate .*again with a new code/i);
  });

  it('the generator fails with the friendly quota message (not "All models failed") and keeps bookId', async () => {
    forbidLocalFetch();
    const requests: CloudGenerateRequest[] = [];
    const cloud = {
      isActivated: () => true,
      generate: async (request: CloudGenerateRequest) => {
        requests.push(request);
        throw new CloudQuotaError('Daily book quota exceeded.', quota(7, 10));
      },
    };
    const config = new ConfigStore(root);
    const profiles = new ProfileStore(root);
    const library = new LibraryStore(root);
    const profileId = profiles.create({ name: 'Layla', age: 7, avatar: '🦊' }).id;
    const events: GenerationProgress[] = [];
    const generator = new BookGenerator({
      config,
      skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
      library,
      profiles,
      state: new StateStore(root),
      diagnostics: new DiagnosticsStore(root, config),
      emit: (progress) => events.push(progress),
      cloud,
    });

    const { bookId } = generator.start({
      profileId,
      title: 'The Sleepy Moon',
      idea: '',
      format: 'chapter',
      genre: 'bedtime',
      language: 'en',
      pageCount: 4,
      age: 7,
    });
    const last = await waitForDone(events);
    expect(last.phase).toBe('error');
    expect(last.error).toContain('You have used 7 of 10 books today');
    expect(last.error).not.toContain('All models failed');
    expect(library.get(bookId)!.status).toBe('failed');
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.bookId).toBe(bookId);
      expect(['safety', 'outline']).toContain(request.task);
    }
  });

  it('uses bushi-cloud (not local qwen4-max) in errors and debug logs when cloud story generation times out with 504', async () => {
    forbidLocalFetch();
    const cloud = {
      isActivated: () => true,
      generate: async () => {
        throw new CloudApiError('Cloud request failed (504)', 504);
      },
    };
    const config = new ConfigStore(root);
    const profiles = new ProfileStore(root);
    const library = new LibraryStore(root);
    const profileId = profiles.create({ name: 'Layla', age: 7, avatar: '🦊' }).id;
    const events: GenerationProgress[] = [];
    const generator = new BookGenerator({
      config,
      skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
      library,
      profiles,
      state: new StateStore(root),
      diagnostics: new DiagnosticsStore(root, config),
      emit: (progress) => events.push(progress),
      cloud,
      safetyCheck: false,
    });

    generator.start({
      profileId,
      title: 'The Starlight Fox',
      idea: 'A fox finds a glowing lantern',
      format: 'chapter',
      genre: 'adventure',
      language: 'en',
      pageCount: 4,
      age: 7,
    });
    const last = await waitForDone(events);
    expect(last.phase).toBe('error');
    expect(last.errorCode).toBe('error.timeout');
    expect(last.error).toMatch(/too long/i);
    expect(last.error).not.toMatch(/504|bushi-cloud|qwen4-max/i);
    const serializedLog = JSON.stringify(last.debugLog);
    expect(serializedLog).toContain('bushi-cloud');
    expect(serializedLog).toContain('504');
    expect(serializedLog).not.toContain('qwen4-max');
    expect(serializedLog).not.toContain('qwen3.8-max');
  });

  it('the generator surfaces revocation cleanly', async () => {
    forbidLocalFetch();
    const cloud = {
      isActivated: () => true,
      generate: async () => {
        throw new CloudRevokedError();
      },
    };
    const config = new ConfigStore(root);
    const profiles = new ProfileStore(root);
    const profileId = profiles.create({ name: 'Layla', age: 7, avatar: '🦊' }).id;
    const events: GenerationProgress[] = [];
    const generator = new BookGenerator({
      config,
      skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
      library: new LibraryStore(root),
      profiles,
      state: new StateStore(root),
      diagnostics: new DiagnosticsStore(root, config),
      emit: (progress) => events.push(progress),
      cloud,
    });
    generator.start({
      profileId,
      title: 'The Sleepy Moon',
      idea: '',
      format: 'chapter',
      genre: 'bedtime',
      language: 'en',
      pageCount: 4,
      age: 7,
    });
    const last = await waitForDone(events);
    expect(last.phase).toBe('error');
    expect(last.error).toMatch(/revoked/i);
    expect(last.error).toMatch(/new code/i);
  });

  it('book page TTS returns the friendly quota message instead of a raw error', async () => {
    const library = new LibraryStore(root);
    seedBook(library);
    const cloud = {
      isActivated: () => true,
      generate: async () => {
        throw new CloudQuotaError('Daily book quota exceeded.', quota(10, 10));
      },
    };
    const result = await synthesizeBookPageTts(
      emptyApi(),
      library,
      { bookId: 'book_tts', pageIndex: 1, text: 'Once upon a time.', language: 'en' },
      cloud,
    );
    expect(result.ok).toBe(false);
    expect(result.fallbackToSystem).toBe(true);
    expect(result.message).toContain('You have used 10 of 10 books today');
  });

  it('voice preview surfaces revocation cleanly', async () => {
    const cloud = {
      isActivated: () => true,
      generate: async () => {
        throw new CloudRevokedError();
      },
    };
    const result = await previewGeminiVoice(emptyApi(), { language: 'en', cloud });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/revoked/i);
    expect(result.audioDataUrl).toBeNull();
  });
});

describe('cloud-activated generator completes a book with no local keys', () => {
  it('routes outline, story, cover and page_image with the same bookId and accepts classroom request options', async () => {
    forbidLocalFetch();
    const requests: CloudGenerateRequest[] = [];
    const cloud = {
      isActivated: () => true,
      generate: async (request: CloudGenerateRequest) => {
        requests.push(request);
        if (request.task === 'outline') return { content: JSON.stringify(outlinePayload), quota: null };
        if (request.task === 'story') return { content: JSON.stringify(storyPayload), quota: null };
        if (request.task === 'safety') return { content: JSON.stringify({ safe: true, issues: [] }), quota: null };
        return { b64_json: PNG_BYTES.toString('base64'), quota: null };
      },
    };
    const config = new ConfigStore(root);
    const profiles = new ProfileStore(root);
    const library = new LibraryStore(root);
    const profileId = profiles.create({ name: 'Layla', age: 7, avatar: '🦊' }).id;
    const events: GenerationProgress[] = [];
    const generator = new BookGenerator({
      config,
      skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
      library,
      profiles,
      state: new StateStore(root),
      diagnostics: new DiagnosticsStore(root, config),
      emit: (progress) => events.push(progress),
      cloud,
    });

    const request: GenerateRequest = {
      profileId,
      title: 'The Star Lantern',
      idea: 'a lantern that shares its light',
      format: 'chapter',
      genre: 'bedtime',
      language: 'en',
      pageCount: 4,
      age: 7,
      isClassroom: true,
      includeAdhkar: true,
      includeHadith: true,
      tashkeelLevel: 'full',
      customSkillIds: ['skill_adhkar'],
    };
    const { bookId } = generator.start(request);
    const last = await waitForDone(events);

    expect(last.phase).toBe('done');
    const book = library.get(bookId)!;
    expect(book.status).toBe('complete');

    const tasks = requests.map((r) => r.task);
    expect(tasks).not.toContain('outline');
    expect(tasks).toContain('story');
    expect(tasks).toContain('cover');
    expect(tasks).toContain('page_image');
    expect(tasks).toContain('safety');
    for (const r of requests) expect(r.bookId).toBe(bookId);
  });

  it('reviews safety through the cloud even when a legacy local provider key is still stored', async () => {
    forbidLocalFetch();
    const requests: CloudGenerateRequest[] = [];
    const cloud = {
      isActivated: () => true,
      generate: async (request: CloudGenerateRequest) => {
        requests.push(request);
        if (request.task === 'outline') return { content: JSON.stringify(outlinePayload), quota: null };
        if (request.task === 'story') return { content: JSON.stringify(storyPayload), quota: null };
        if (request.task === 'safety') return { content: JSON.stringify({ safe: true, issues: [] }), quota: null };
        return { b64_json: PNG_BYTES.toString('base64'), quota: null };
      },
    };
    const config = new ConfigStore(root);
    config.save({ ...config.load(), api: { ...config.load().api, apiKey: 'sk-legacy-local-key', geminiApiKey: 'AIzaLegacyLocalKey' } });
    const profiles = new ProfileStore(root);
    const library = new LibraryStore(root);
    const profileId = profiles.create({ name: 'Omar', age: 8, avatar: '🦉' }).id;
    const events: GenerationProgress[] = [];
    const generator = new BookGenerator({
      config,
      skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
      library,
      profiles,
      state: new StateStore(root),
      diagnostics: new DiagnosticsStore(root, config),
      emit: (progress) => events.push(progress),
      cloud,
    });
    const { bookId } = generator.start({
      profileId,
      title: 'The Kind Rocket',
      idea: 'a rocket that helps friends',
      format: 'chapter',
      genre: 'adventure',
      language: 'en',
      pageCount: 4,
      age: 8,
    });
    const last = await waitForDone(events);
    expect(last.phase).toBe('done');
    const safetyCalls = requests.filter((r) => r.task === 'safety');
    expect(safetyCalls.length).toBeGreaterThanOrEqual(2);
    for (const r of safetyCalls) expect(r.bookId).toBe(bookId);
    expect(requests.every((r) => r.bookId === bookId)).toBe(true);
  });
});

describe('renderer-safe cloud IPC surface', () => {
  function setupServices() {
    // The API base URL is deployment configuration, never an activation-form field.
    process.env.BUSHI_CLOUD_URL = CLOUD_BASE;
    const services = createServices(root, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
    registerIpc(services);
    return services;
  }

  function mockCloudServer() {
    const calls: { url: string; body: Record<string, unknown> | null }[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ url, body });
      if (url.endsWith('/activate')) {
        return jsonResponse({
          installationId: 'inst_1',
          token: TOKEN,
          mode: 'teacher',
          label: 'Room 3B',
          displayName: 'Room 3B',
        email: 'owner@example.com',
          capabilities: SERVER_CAPABILITIES,
          quota: quota(1, 10),
        });
      }
      if (url.endsWith('/config')) {
        return jsonResponse({
          config: { version: 4, ttsEnabled: true, capabilities: SERVER_CAPABILITIES },
          quota: quota(1, 10),
        });
      }
      if (url.endsWith('/events')) return jsonResponse({ ok: true });
      if (url.endsWith('/generate')) {
        return jsonResponse({ content: 'A lantern is a small lamp you can carry.', quota: quota(1, 10) });
      }
      if (url.endsWith('/skills/compile')) {
        return jsonResponse({ skillId: 'skill_1', compiled: '# Compiled skill', model: 'qwen3.8-flash', quota: quota(2, 10) });
      }
      throw new Error(`unexpected cloud URL: ${url}`);
    }) as typeof fetch;
    return calls;
  }

  it('exposes status, activate, config, compile, events and deactivate without ever leaking the token', async () => {
    setupServices();
    const calls = mockCloudServer();

    const statusBefore = await ipcHandlers.get('cloud:getStatus')!(null, undefined);
    expect(statusBefore).toMatchObject({ activated: false, mode: null, revoked: false });

    const status = (await ipcHandlers.get('cloud:activate')!(null, {
      code: 'BUSHI-TEST-CODE',
      displayName: 'Room 3B',
        email: 'owner@example.com',
    })) as Record<string, unknown>;
    expect(status.activated).toBe(true);
    expect(status.accessState).toBe('activated');
    expect(status.displayName).toBe('Room 3B');
    expect(JSON.stringify(status)).not.toContain(TOKEN);

    const cached = (await ipcHandlers.get('cloud:getCachedConfig')!(null, undefined)) as {
      quota: QuotaInfo | null;
      configVersion: string | number | null;
    } | null;
    expect(cached?.quota?.books).toEqual({ used: 1, limit: 10 });

    const synced = (await ipcHandlers.get('cloud:syncConfig')!(null, undefined)) as {
      config: Record<string, unknown>;
      configVersion: string | number | null;
    } | null;
    expect(synced?.configVersion).toBe(4);
    expect(synced?.config.ttsEnabled).toBe(true);

    const compiled = (await ipcHandlers.get('cloud:compileSkill')!(null, { rawText: 'Teach kindness gently.' })) as {
      skillId: string;
      compiled: string;
      model: string;
    };
    expect(compiled).toMatchObject({ skillId: 'skill_1', compiled: '# Compiled skill', model: 'qwen3.8-flash' });

    await ipcHandlers.get('cloud:enqueueEvent')!(null, {
      type: 'book_completed',
      payload: { pageCount: 4 },
    });
    await new Promise((resolve) => setTimeout(resolve, 20)); // let the auto-flush reach the server
    const uploaded = calls.find((call) => call.url.endsWith('/events'));
    expect(uploaded?.body).toBeDefined();
    const events = (uploaded?.body as { events: { type: string; mode?: string; installationId?: string }[] }).events;
    expect(events[0].type).toBe('book_completed');
    expect(events[0].installationId).toBe('inst_1');
    expect(events[0].mode).toBeUndefined();

    const after = (await ipcHandlers.get('cloud:deactivate')!(null, undefined)) as Record<string, unknown>;
    expect(after.activated).toBe(false);
    expect(JSON.stringify(after)).not.toContain(TOKEN);
  });

  it('syncConfig returns null when not activated and enqueueEvent is a silent no-op', async () => {
    const services = setupServices();
    mockCloudServer();
    const synced = await ipcHandlers.get('cloud:syncConfig')!(null, undefined);
    expect(synced).toBeNull();
    await ipcHandlers.get('cloud:enqueueEvent')!(null, { type: 'app_opened', mode: 'family' });
    expect(services.cloud.enqueueEvent({ type: 'never' })).toBeNull();
  });

  it('reader:explainWord routes through the cloud explain task with no local API key', async () => {
    setupServices();
    const calls = mockCloudServer();
    await ipcHandlers.get('cloud:activate')!(null, { code: 'BUSHI-TEST-CODE', displayName: 'Room 3B', email: 'owner@example.com' });

    const result = (await ipcHandlers.get('reader:explainWord')!(null, {
      word: 'lantern',
      context: 'She lit the lantern at dusk.',
      language: 'en',
    })) as { word: string; explanation: string };
    expect(result.word).toBe('lantern');
    expect(result.explanation).toBe('A lantern is a small lamp you can carry.');
    const generate = calls.find((call) => call.url.endsWith('/generate'));
    expect(generate?.body).toMatchObject({ task: 'explain', maxTokens: 120, temperature: 0.2 });
  });

  it('reader:explainWord is rejected without activation, even when a local key exists', async () => {
    const services = setupServices();
    mockCloudServer();
    services.config.update({ api: { apiKey: 'sk-local-dad-key', geminiApiKey: 'AIzaSy-local-key' } });
    await expect(
      ipcHandlers.get('reader:explainWord')!(null, { word: 'lantern', context: '', language: 'en' }),
    ).rejects.toThrow('bushi-access:activation-required');
  });
});