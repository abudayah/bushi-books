import { describe, expect, it } from 'vitest';
import { InMemoryBushiStore } from '../amplify/functions/api/core/store';
import { defaultServerConfig, normalizeServerConfig } from '../amplify/functions/api/core/defaults';
import type { ModelRoutingConfig, RouteCandidate, ServerConfig } from '../amplify/functions/api/core/types';
import { createHandler, type ApiEvent, type ApiResult } from '../amplify/functions/api/handler';
import {
  GeminiProviderClient,
  ProviderError,
  resolveProviderKey,
  type ProviderClient,
  type ProviderGenerateRequest,
  type ProviderGenerateResult,
} from '../amplify/functions/api/core/provider';

const ADMIN_CLAIMS = { email: 'owner@example.com', sub: 'cognito-sub-1' };
const NOW = new Date('2026-11-30T10:00:00.000Z');

type Call = { task: string; provider?: string; model?: string };

function ok(candidate: RouteCandidate | undefined): ProviderGenerateResult {
  return { model: candidate?.model ?? 'unknown', text: 'generated', inputTokens: 1, outputTokens: 1, cachedTokens: 0 };
}

function scriptedProvider(behavior: (req: ProviderGenerateRequest, candidate?: RouteCandidate) => ProviderGenerateResult | Error) {
  const calls: Call[] = [];
  const provider: ProviderClient = {
    async execute(req, _routing, candidate) {
      calls.push({ task: req.task, provider: candidate?.provider, model: candidate?.model });
      const outcome = behavior(req, candidate);
      if (outcome instanceof Error) throw outcome;
      return outcome;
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

function setup(options: {
  fallbacks?: ModelRoutingConfig['fallbacks'];
  behavior: (req: ProviderGenerateRequest, candidate?: RouteCandidate) => ProviderGenerateResult | Error;
}) {
  const base = defaultServerConfig();
  const config: ServerConfig = {
    ...base,
    routing: {
      ...base.routing,
      ...(options.fallbacks !== undefined ? { fallbacks: options.fallbacks } : {}),
    },
  };
  const store = new InMemoryBushiStore(config);
  const { provider, calls } = scriptedProvider(options.behavior);
  const handler = createHandler({ store, provider, now: () => NOW });
  return { store, handler, calls };
}

async function openDevice(handler: ReturnType<typeof createHandler>): Promise<string> {
  const codeRes = await handler(makeEvent({ method: 'POST', path: '/admin/codes', admin: true, body: { label: 'Family', dailyBookLimit: 5 } }));
  expect(codeRes.statusCode).toBe(201);
  const { code } = parse<{ code: string }>(codeRes);
  const actRes = await handler(makeEvent({ method: 'POST', path: '/activate', body: { code, displayName: 'Device A', email: 'organizer@example.com' } }));
  expect(actRes.statusCode).toBe(200);
  return parse<{ token: string }>(actRes).token;
}

function generate(handler: ReturnType<typeof createHandler>, token: string, body: Record<string, unknown>) {
  return handler(makeEvent({ method: 'POST', path: '/generate', headers: { authorization: `Bearer ${token}` }, body }));
}

const STORY_BODY = { task: 'story', bookId: 'book-1', messages: [{ role: 'user', content: 'Tell a story' }] };
const STORY_FALLBACK: ModelRoutingConfig['fallbacks'] = { story: [{ provider: 'alibaba', model: 'qwen3.8-flash' }] };

describe('server-side model fallback', () => {
  it('fails over from the primary route to a cross-provider backup and charges quota once', async () => {
    const { handler, calls } = setup({
      fallbacks: STORY_FALLBACK,
      behavior: (_req, candidate) =>
        candidate?.model === 'gemini-3.8-flash'
          ? new ProviderError('Gemini upstream 503', 503, true)
          : ok(candidate),
    });
    const token = await openDevice(handler);

    const res = await generate(handler, token, STORY_BODY);
    expect(res.statusCode).toBe(200);
    const body = parse<{
      model: string;
      quota: { books: { used: number; limit: number } };
      routeAttempts?: Array<{ provider: string; model: string; outcome: string; status?: number }>;
    }>(res);
    expect(body.model).toBe('qwen3.8-flash');
    expect(body.quota.books).toEqual({ used: 1, limit: 5 });
    expect(body.routeAttempts?.map(({ provider, model, outcome, status }) => ({ provider, model, outcome, status }))).toEqual([
      { provider: 'gemini', model: 'gemini-3.8-flash', outcome: 'error', status: 503 },
      { provider: 'alibaba', model: 'qwen3.8-flash', outcome: 'ok', status: undefined },
    ]);
    expect(calls).toEqual([
      { task: 'story', provider: 'gemini', model: 'gemini-3.8-flash' },
      { task: 'story', provider: 'alibaba', model: 'qwen3.8-flash' },
    ]);
  });

  it('stops before the backup when the primary fails in a non-retryable way', async () => {
    const { handler, calls } = setup({
      fallbacks: STORY_FALLBACK,
      behavior: (_req, candidate) =>
        candidate?.model === 'gemini-3.8-flash' ? new ProviderError('Request rejected', 400, false) : ok(candidate),
    });
    const token = await openDevice(handler);

    const res = await generate(handler, token, STORY_BODY);
    expect(res.statusCode).toBe(502);
    expect(parse<{ error: { code: string; message: string } }>(res).error).toMatchObject({
      code: 'provider_error',
      message: 'Request rejected',
    });
    expect(calls).toEqual([{ task: 'story', provider: 'gemini', model: 'gemini-3.8-flash' }]);
  });

  it('surfaces the last failure after every route is exhausted', async () => {
    const { handler, calls } = setup({
      fallbacks: STORY_FALLBACK,
      behavior: (_req, candidate) =>
        candidate?.model === 'gemini-3.8-flash'
          ? new ProviderError('primary down', 503, true)
          : new ProviderError('backup down', 500, true),
    });
    const token = await openDevice(handler);

    const res = await generate(handler, token, STORY_BODY);
    expect(res.statusCode).toBe(502);
    expect(parse<{ error: { message: string } }>(res).error.message).toBe('backup down');
    expect(calls.map((c) => c.model)).toEqual(['gemini-3.8-flash', 'qwen3.8-flash']);
  });

  it('makes a single attempt when no fallback is configured', async () => {
    const { handler, calls } = setup({
      behavior: () => new ProviderError('primary down', 503, true),
    });
    const token = await openDevice(handler);

    const res = await generate(handler, token, STORY_BODY);
    expect(res.statusCode).toBe(502);
    expect(calls).toHaveLength(1);
  });
});

describe('routing.fallbacks admin validation', () => {
  function adminSetup() {
    const store = new InMemoryBushiStore();
    const { provider } = scriptedProvider((_req, candidate) => ok(candidate));
    const handler = createHandler({ store, provider, now: () => NOW });
    const baseRouting = defaultServerConfig().routing;
    const put = (fallbacks: unknown) =>
      handler(makeEvent({ method: 'PUT', path: '/admin/config', admin: true, body: { routing: { ...baseRouting, fallbacks } } }));
    const putRouting = (routing: unknown) =>
      handler(makeEvent({ method: 'PUT', path: '/admin/config', admin: true, body: { routing } }));
    return { handler, put, putRouting };
  }

  it('persists a valid fallback and returns it from the saved config', async () => {
    const { put } = adminSetup();
    const res = await put(STORY_FALLBACK);
    expect(res.statusCode).toBe(200);
    expect(parse<{ config: { routing: ModelRoutingConfig } }>(res).config.routing.fallbacks).toEqual(STORY_FALLBACK);
  });

  it('rejects fallbacks that break the allowlist, provider prefix, slot, or length rules', async () => {
    const { put } = adminSetup();

    const unlisted = await put({ story: [{ provider: 'alibaba', model: 'qwen-unlisted' }] });
    expect(unlisted.statusCode).toBe(400);
    expect(parse<{ error: { message: string } }>(unlisted).error.message).toMatch(/allowedModels/);

    const wrongProviderPrefix = await put({ story: [{ provider: 'gemini', model: 'qwen3.8-flash' }] });
    expect(wrongProviderPrefix.statusCode).toBe(400);
    expect(parse<{ error: { message: string } }>(wrongProviderPrefix).error.message).toMatch(/not compatible/);

    const unknownSlot = await put({ video: [{ provider: 'alibaba', model: 'qwen3.8-flash' }] });
    expect(unknownSlot.statusCode).toBe(400);
    expect(parse<{ error: { message: string } }>(unknownSlot).error.message).toMatch(/Unknown routing\.fallbacks slot/);

    const incompatibleCapability = await put({ story: [{ provider: 'alibaba', model: 'wan2.7-image' }] });
    expect(incompatibleCapability.statusCode).toBe(400);
    expect(parse<{ error: { message: string } }>(incompatibleCapability).error.message).toMatch(/not compatible/);

    const tooMany = await put({
      story: [
        { provider: 'alibaba', model: 'qwen3.8-flash' },
        { provider: 'alibaba', model: 'qwen3.8-max' },
        { provider: 'alibaba', model: 'qwen3.7-plus' },
        { provider: 'alibaba', model: 'qwen3.6-flash' },
      ],
    });
    expect(tooMany.statusCode).toBe(400);
    expect(parse<{ error: { message: string } }>(tooMany).error.message).toMatch(/at most 3 backups/);
  });

  it('rejects a primary model that belongs to the provider but not the task capability', async () => {
    const { putRouting } = adminSetup();
    const base = defaultServerConfig().routing;
    const invalid = { ...base, storyProvider: 'alibaba', storyModel: 'wan2.7-image' };
    const res = await putRouting(invalid);
    expect(res.statusCode).toBe(400);
    expect(parse<{ error: { message: string } }>(res).error.message).toMatch(/not compatible/);
  });
});

describe('normalizeServerConfig fallback pruning', () => {
  it('drops malformed entries, de-duplicates, and caps the list at three', () => {
    const base = defaultServerConfig();
    const messy: ServerConfig = {
      ...base,
      routing: {
        ...base.routing,
        fallbacks: {
          story: [
            { provider: 'alibaba', model: 'qwen3.8-flash' },
            { provider: 'alibaba', model: 'qwen3.8-flash' },
            { provider: 'gemini', model: 'qwen3.8-flash' },
            { provider: 'alibaba', model: 'not-allowed-model' },
            { provider: 'alibaba', model: 'qwen3.8-max' },
            { provider: 'alibaba', model: 'qwen3.7-plus' },
            { provider: 'alibaba', model: 'qwen3.6-flash' },
          ],
          // Gemini does not support image generation slots, so image fallbacks to Gemini must be pruned.
          cover: [
            { provider: 'gemini', model: 'gemini-3.8-flash' },
            { provider: 'alibaba', model: 'wan2.7-image' },
          ],
          // Unknown slots are not part of RouteSlot and must be dropped.
          video: [{ provider: 'alibaba', model: 'qwen3.8-flash' }],
        } as ModelRoutingConfig['fallbacks'],
      },
    };

    const normalized = normalizeServerConfig(messy);
    expect(normalized.routing.fallbacks?.story).toEqual([
      { provider: 'alibaba', model: 'qwen3.8-flash' },
      { provider: 'alibaba', model: 'qwen3.8-max' },
      { provider: 'alibaba', model: 'qwen3.7-plus' },
    ]);
    expect(normalized.routing.fallbacks?.cover).toEqual([
      { provider: 'alibaba', model: 'wan2.7-image' },
    ]);
    expect((normalized.routing.fallbacks as Record<string, unknown> | undefined)?.video).toBeUndefined();
  });

  it('resolves provider secrets dynamically and ignores Amplify unresolved placeholders', async () => {
    let key = '<value will be resolved during runtime>';
    expect(resolveProviderKey(() => key)).toBe('');

    const gemini = new GeminiProviderClient(() => key);
    await expect(
      gemini.execute({ task: 'story', messages: [{ role: 'user', content: 'hi' }] }, defaultServerConfig().routing),
    ).rejects.toThrow('GEMINI_API_KEY is missing from the deployed Amplify function environment.');

    key = '  AIza-dynamic-key  ';
    expect(resolveProviderKey(() => key)).toBe('AIza-dynamic-key');
  });

  it('validates /admin/routing/test requests and reports missing keys cleanly', async () => {
    const { handler } = setup({ behavior: (_req, candidate) => ok(candidate) });
    const prevGemini = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const badProvider = await handler(
        makeEvent({ method: 'POST', path: '/admin/routing/test', admin: true, body: { provider: 'other' } }),
      );
      expect(badProvider.statusCode).toBe(400);

      const res = await handler(
        makeEvent({
          method: 'POST',
          path: '/admin/routing/test',
          admin: true,
          body: { provider: 'gemini', model: 'gemini-3.8-flash' },
        }),
      );
      expect(res.statusCode).toBe(200);
      expect(parse<{ ok: boolean; provider: string; model: string; message: string }>(res)).toMatchObject({
        ok: false,
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        message: 'GEMINI_API_KEY is missing from the deployed Amplify function environment.',
      });
    } finally {
      if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    }
  });
});
