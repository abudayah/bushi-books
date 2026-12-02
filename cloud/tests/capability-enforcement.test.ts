import { describe, expect, it } from 'vitest';
import { InMemoryBushiStore } from '../src/server/core/store';
import type { ServerConfig } from '../src/server/core/types';
import { createHandler, type ApiEvent, type ApiResult } from '../src/server/httpDispatcher';
import type { ProviderClient, ProviderGenerateRequest, ProviderGenerateResult } from '../src/server/core/provider';

const ADMIN_CLAIMS = { email: 'owner@example.com', sub: 'cognito-sub-1' };
const NOW = new Date('2026-11-30T10:00:00.000Z');
const AUDIO = `data:audio/webm;codecs=opus;base64,${Buffer.from('child-voice').toString('base64')}`;

function recordingProvider() {
  const calls: ProviderGenerateRequest[] = [];
  const provider: ProviderClient = {
    async execute(req, routing): Promise<ProviderGenerateResult> {
      calls.push(req);
      return {
        model: req.task === 'stt' ? routing.sttModel : routing.storyModel,
        text: req.task === 'stt' ? 'A brave little owl' : 'Generated text',
        inputTokens: 5,
        outputTokens: 7,
        cachedTokens: 0,
      };
    },
  };
  return { provider, calls };
}

function makeEvent(options: { method: string; path: string; headers?: Record<string, string>; body?: unknown; admin?: boolean }): ApiEvent {
  return {
    rawPath: options.path,
    headers: options.headers,
    body: options.body === undefined ? null : JSON.stringify(options.body),
    requestContext: {
      http: { method: options.method },
      ...(options.admin ? { authorizer: { jwt: { claims: ADMIN_CLAIMS } } } : {}),
    },
  };
}

function parse<T = Record<string, unknown>>(res: ApiResult): T {
  return JSON.parse(res.body ?? '{}') as T;
}

function setup() {
  const store = new InMemoryBushiStore();
  const { provider, calls } = recordingProvider();
  const handler = createHandler({ store, provider, now: () => NOW });
  return { store, handler, calls };
}

async function issueCode(handler: ReturnType<typeof createHandler>, body: Record<string, unknown> = {}) {
  const res = await handler(makeEvent({ method: 'POST', path: '/admin/codes', admin: true, body: { label: 'Family', dailyBookLimit: 5, ...body } }));
  expect(res.statusCode).toBe(201);
  return parse<{ code: string; activationGroupId: string }>(res);
}

async function activate(handler: ReturnType<typeof createHandler>, code: string, displayName: string) {
  const res = await handler(makeEvent({ method: 'POST', path: '/activate', body: { code, displayName, email: 'organizer@example.com' } }));
  expect(res.statusCode).toBe(200);
  return parse<{ installationId: string; token: string }>(res);
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

function generate(handler: ReturnType<typeof createHandler>, token: string, body: Record<string, unknown>) {
  return handler(makeEvent({ method: 'POST', path: '/generate', headers: auth(token), body }));
}

describe('server-side capability enforcement', () => {
  it('rejects every AI task without a valid installation credential', async () => {
    const { handler, calls } = setup();
    for (const task of ['outline', 'story', 'cover', 'page_image', 'spot_image', 'tts', 'stt', 'explain', 'safety']) {
      const res = await handler(makeEvent({ method: 'POST', path: '/generate', body: { task, bookId: 'b1', audioData: AUDIO } }));
      expect(res.statusCode).toBe(401);
    }
    expect(calls).toHaveLength(0);
  });

  it('rejects an unsupported task type and never reaches the provider', async () => {
    const { handler, calls } = setup();
    const { code } = await issueCode(handler);
    const device = await activate(handler, code, 'Device A');
    const res = await generate(handler, device.token, { task: 'video', bookId: 'b1' });
    expect(res.statusCode).toBe(400);
    expect(parse<{ error: { code: string } }>(res).error.code).toBe('invalid_task');
    expect(calls).toHaveLength(0);
  });

  it('rejects a revoked installation for all task types', async () => {
    const { handler, calls } = setup();
    const { code } = await issueCode(handler);
    const device = await activate(handler, code, 'Device A');
    await handler(makeEvent({ method: 'PUT', path: `/admin/installations/${device.installationId}`, admin: true, body: { revoked: true } }));
    for (const task of ['outline', 'story', 'cover', 'page_image', 'spot_image', 'tts', 'stt', 'explain', 'safety']) {
      const res = await generate(handler, device.token, { task, bookId: 'b1', audioData: AUDIO });
      expect(res.statusCode).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  it('rejects a capability the server turned off even though the client still shows the button', async () => {
    const { handler, calls } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const device = await activate(handler, code, 'Device A');
    await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { capabilities: { canTranscribeVoice: false, canUseReadAloud: false, canGenerateStories: false } },
    }));

    expect((await generate(handler, device.token, { task: 'stt', audioData: AUDIO, language: 'en' })).statusCode).toBe(403);
    expect((await generate(handler, device.token, { task: 'tts', text: 'Hello', voice: 'Cherry' })).statusCode).toBe(403);
    expect((await generate(handler, device.token, { task: 'story', bookId: 'b1', messages: [] })).statusCode).toBe(403);
    expect(calls).toHaveLength(0);

    const config = await handler(makeEvent({ method: 'GET', path: '/config', headers: auth(device.token) }));
    expect(parse<{ config: { capabilities: Record<string, boolean> } }>(config).config.capabilities.canTranscribeVoice).toBe(false);
  });

  it('applies the regeneration entitlement separately from first-pass images', async () => {
    const { handler } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const device = await activate(handler, code, 'Device A');
    expect((await generate(handler, device.token, { task: 'page_image', bookId: 'b1', prompt: 'a fox' })).statusCode).toBe(200);
    expect((await generate(handler, device.token, { task: 'spot_image', bookId: 'b1', prompt: 'a lantern spot' })).statusCode).toBe(200);

    await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { capabilities: { canRegenerateImages: false } },
    }));
    const denied = await generate(handler, device.token, { task: 'page_image', bookId: 'b1', prompt: 'a fox', regenerate: true });
    expect(denied.statusCode).toBe(403);
    const spotDenied = await generate(handler, device.token, { task: 'spot_image', bookId: 'b1', prompt: 'a lantern spot', regenerate: true });
    expect(spotDenied.statusCode).toBe(403);
    expect((await generate(handler, device.token, { task: 'page_image', bookId: 'b2', prompt: 'a fox' })).statusCode).toBe(200);
    expect((await generate(handler, device.token, { task: 'spot_image', bookId: 'b2', prompt: 'a lantern spot' })).statusCode).toBe(200);

    await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { capabilities: { canGenerateImages: false, canRegenerateImages: true } },
    }));
    expect((await generate(handler, device.token, { task: 'spot_image', bookId: 'b3', prompt: 'a lantern spot' })).statusCode).toBe(403);
    expect((await generate(handler, device.token, { task: 'spot_image', bookId: 'b3', prompt: 'a lantern spot', regenerate: true })).statusCode).toBe(200);
  });

  it('rejects a model outside the server allowlist', async () => {
    const { store, handler } = setup();
    const config = await store.getServerConfig();
    await store.saveServerConfig({ ...config, routing: { ...config.routing, storyModel: 'not-allowed-model' } });
    const { code } = await issueCode(handler);
    const device = await activate(handler, code, 'Device A');
    const res = await generate(handler, device.token, { task: 'story', bookId: 'b1', messages: [] });
    expect(res.statusCode).toBe(502);
    expect(parse<{ error: { code: string } }>(res).error.code).toBe('model_not_allowed');
  });
});

describe('backend-routed safety review', () => {
  it('requires a bookId and reuses the book quota slot instead of charging a new one', async () => {
    const { handler, calls } = setup();
    const { code } = await issueCode(handler, { dailyBookLimit: 1 });
    const device = await activate(handler, code, 'Device A');

    const missingBook = await generate(handler, device.token, { task: 'safety', messages: [{ role: 'user', content: 'review this' }] });
    expect(missingBook.statusCode).toBe(400);
    expect(parse<{ error: { code: string } }>(missingBook).error.code).toBe('invalid_book_id');
    expect(calls).toHaveLength(0);

    expect((await generate(handler, device.token, { task: 'outline', bookId: 'book-1', messages: [] })).statusCode).toBe(200);
    const review = await generate(handler, device.token, { task: 'safety', bookId: 'book-1', messages: [{ role: 'user', content: 'review this' }], jsonMode: true });
    expect(review.statusCode).toBe(200);
    expect(parse<{ quota: { books: { used: number; limit: number } } }>(review).quota.books).toEqual({ used: 1, limit: 1 });
    expect(calls[calls.length - 1]).toMatchObject({ task: 'safety', bookId: 'book-1' });

    // The safety review consumed no extra slot, but the book limit still binds the next book.
    const nextBook = await generate(handler, device.token, { task: 'outline', bookId: 'book-2', messages: [] });
    expect(nextBook.statusCode).toBe(429);
  });

  it('is denied when the group loses story generation, and routes to the outline model', async () => {
    const { handler, calls } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const device = await activate(handler, code, 'Device A');
    await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { capabilities: { canGenerateStories: false } },
    }));
    const denied = await generate(handler, device.token, { task: 'safety', bookId: 'book-1', messages: [] });
    expect(denied.statusCode).toBe(403);
    expect(calls).toHaveLength(0);

    const { resolveModelForTask } = await import('../src/server/core/provider');
    const { defaultServerConfig } = await import('../src/server/core/defaults');
    const routing = defaultServerConfig().routing;
    expect(resolveModelForTask('safety', routing)).toBe(routing.outlineModel);
  });
});

describe('proxied voice transcription', () => {
  it('executes STT server-side with the recording and returns only the transcript', async () => {
    const { store, handler, calls } = setup();
    const config = await store.getServerConfig();
    await store.saveServerConfig({
      ...config,
      routing: { ...config.routing, sttProvider: 'alibaba', sttModel: 'qwen-audio-3.0-asr-flash' },
    });
    const { code } = await issueCode(handler);
    const device = await activate(handler, code, 'Device A');
    const res = await generate(handler, device.token, { task: 'stt', audioData: AUDIO, language: 'ar' });
    expect(res.statusCode).toBe(200);
    const body = parse<{ text: string; model: string; quota: unknown }>(res);
    expect(body.text).toBe('A brave little owl');
    expect(body.model).toBe('qwen-audio-3.0-asr-flash');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ task: 'stt', audioData: AUDIO, language: 'ar' });
    expect(JSON.stringify(body)).not.toContain('audioData');
    expect(JSON.stringify(body)).not.toContain(process.env.ALIBABA_API_KEY ?? 'sk-');
  });

  it('counts transcription against the shared group secondary allowance', async () => {
    const { handler } = setup();
    const { code } = await issueCode(handler, { dailySecondaryLimit: 2 });
    const first = await activate(handler, code, 'Device A');
    const second = await activate(handler, code, 'Device B');
    expect((await generate(handler, first.token, { task: 'stt', audioData: AUDIO, language: 'en' })).statusCode).toBe(200);
    expect((await generate(handler, second.token, { task: 'stt', audioData: AUDIO, language: 'en' })).statusCode).toBe(200);
    const blocked = await generate(handler, first.token, { task: 'stt', audioData: AUDIO, language: 'en' });
    expect(blocked.statusCode).toBe(429);
    expect(parse<{ quota: { secondary: { used: number; limit: number } } }>(blocked).quota.secondary).toEqual({ used: 2, limit: 2 });
  });

  it('rejects a malformed or oversized recording before calling the provider', async () => {
    const { defaultServerConfig } = await import('../src/server/core/defaults');
    const { AlibabaProviderClient } = await import('../src/server/core/provider');
    const routing = {
      ...defaultServerConfig().routing,
      sttProvider: 'alibaba' as const,
      sttModel: 'qwen-audio-3.0-asr-flash',
    };
    const provider = new AlibabaProviderClient('sk-server-only');
    const originalFetch = globalThis.fetch;
    let fetched = false;
    globalThis.fetch = (async () => {
      fetched = true;
      throw new Error('provider must not be called');
    }) as typeof fetch;
    try {
      await expect(provider.execute({ task: 'stt', audioData: 'data:text/plain;base64,SGVsbG8=' }, routing)).rejects.toThrow(
        /supported microphone recording/i,
      );
      await expect(
        provider.execute({ task: 'stt', audioData: `data:audio/webm;base64,${'A'.repeat(14 * 1024 * 1024 + 10)}` }, routing),
      ).rejects.toThrow(/supported microphone recording/i);
      expect(fetched).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('legacy server config migration', () => {
  it('fills capabilities, policy, and the STT route for pre-unification configs without revoking pilot access', async () => {
    const { defaultServerConfig } = await import('../src/server/core/defaults');
    const base = defaultServerConfig();
    const legacyRouting = { ...base.routing } as Record<string, unknown>;
    delete legacyRouting.sttModel;
    const legacy = { ...base, routing: legacyRouting } as Record<string, unknown>;
    delete legacy.capabilities;
    delete legacy.policy;
    const store = new InMemoryBushiStore(legacy as unknown as ServerConfig);
    const { provider } = recordingProvider();
    const handler = createHandler({ store, provider, now: () => NOW });
    const { code } = await issueCode(handler);
    const device = await activate(handler, code, 'Pilot Device');

    const config = parse<{ config: { capabilities: Record<string, boolean>; policy: { maxPages: number } } }>(
      await handler(makeEvent({ method: 'GET', path: '/config', headers: auth(device.token) })),
    );
    expect(config.config.capabilities.canGenerateStories).toBe(true);
    expect(config.config.capabilities.canTranscribeVoice).toBe(true);
    expect(config.config.capabilities.developerModeEnabled).toBe(false);
    expect(config.config.policy.maxPages).toBe(25);
    expect((await generate(handler, device.token, { task: 'stt', audioData: AUDIO, language: 'en' })).statusCode).toBe(200);
  });

  it('preserves an explicit false capability from a partially migrated config', async () => {
    const { defaultServerConfig } = await import('../src/server/core/defaults');
    const base = defaultServerConfig();
    const legacy = { ...base, capabilities: { canTranscribeVoice: false } } as unknown as ServerConfig;
    const store = new InMemoryBushiStore(legacy);
    const { provider } = recordingProvider();
    const handler = createHandler({ store, provider, now: () => NOW });
    const { code } = await issueCode(handler);
    const device = await activate(handler, code, 'Pilot Device');
    const config = parse<{ config: { capabilities: Record<string, boolean> } }>(
      await handler(makeEvent({ method: 'GET', path: '/config', headers: auth(device.token) })),
    );
    expect(config.config.capabilities.canTranscribeVoice).toBe(false);
    expect(config.config.capabilities.canGenerateStories).toBe(true);
    expect((await generate(handler, device.token, { task: 'stt', audioData: AUDIO, language: 'en' })).statusCode).toBe(403);
  });
});