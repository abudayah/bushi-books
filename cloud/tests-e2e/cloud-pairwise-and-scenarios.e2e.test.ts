import { afterEach, describe, expect, it } from 'vitest';
import { adminApi } from '../src/lib/adminApi';
import { aiRoutingFormSchema } from '../src/schemas/adminForms';
import { defaultServerConfig } from '../src/server/core/defaults';
import { MODEL_REGISTRY, isModelCompatibleForSlot } from '../src/server/core/modelRegistry';
import { PostgresBushiStore } from '../src/server/db/postgresStore';
import {
  DEFAULT_ADMIN_EMAIL,
  activateDevice,
  binaryResponse,
  buildApiRequest,
  buildValidRoutingPayload,
  createDispatcherHarness,
  createMockPgPool,
  createRuntimeHarness,
  jsonResponse,
  readJson,
} from './helpers/cloudHarness';

type RegistryEntry = {
  provider: string;
  model: string;
  capabilities: readonly string[];
};

const compat = isModelCompatibleForSlot as unknown as (
  provider: string,
  model: string,
  slot: string,
) => boolean;

function pickModel(provider: string, capability: string, fallback: string): string {
  const match = (MODEL_REGISTRY as unknown as readonly RegistryEntry[]).find(
    (entry) => entry.provider === provider && entry.capabilities.includes(capability),
  );
  return match?.model ?? fallback;
}

const originalFetch = globalThis.fetch;
const cleanups: Array<() => void> = [];

afterEach(() => {
  globalThis.fetch = originalFetch;
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) fn();
  }
});

describe('Tier 3 — Pairwise Feature Interactions (F6–F12)', () => {
  it('[Tier 3][F6 x F7] new provider (recraft) and spot_image task flow through MODEL_REGISTRY compatibility and cost analytics', async () => {
    const harness = await createRuntimeHarness({
      env: { RECRAFT_API_KEY: 'recraft-pairwise-key' },
    });
    cleanups.push(harness.restoreEnv);

    const recraftModel = pickModel('recraft', 'image', 'recraftv4');
    expect(compat('recraft', recraftModel, 'pageSpotImage')).toBe(true);

    const putRes = await harness.handleApiRequest(
      buildApiRequest('/admin/config', {
        method: 'PUT',
        adminEmail: DEFAULT_ADMIN_EMAIL,
        body: {
          routing: buildValidRoutingPayload(
            { pageSpotImageProvider: 'recraft', pageSpotImageModel: recraftModel },
            [recraftModel],
          ),
        },
      }),
    );
    expect(putRes.status).toBe(200);
    const { token } = await activateDevice(harness.handleApiRequest);

    globalThis.fetch = (async () =>
      jsonResponse({ data: [{ b64_json: Buffer.from([1, 2, 3]).toString('base64') }] })) as typeof fetch;

    const genRes = await harness.handleApiRequest(
      buildApiRequest('/generate', {
        method: 'POST',
        token,
        body: { task: 'spot_image', bookId: 'book-pair-f6-f7', prompt: 'Tiny owl' },
      }),
    );
    expect(genRes.status).toBe(200);

    const summaryRes = await harness.handleApiRequest(
      buildApiRequest('/admin/summary', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
    );
    expect(summaryRes.status).toBe(200);
    const summary = await readJson<{
      costSummary: { byTask: { image: number }; uniqueBooks: number };
    }>(summaryRes);
    expect(summary.costSummary.uniqueBooks).toBe(1);
    expect(summary.costSummary.byTask.image).toBeGreaterThan(0);
  });

  it('[Tier 3][F7 x F8] bfl ref-image + bedrock cached tokens + inworld char count produce accurate usage cost attribution', async () => {
    const harness = await createRuntimeHarness({
      env: {
        BEDROCK_API_KEY: 'bedrock-pair-key',
        BFL_API_KEY: 'bfl-pair-key',
        INWORLD_API_KEY: 'dXNlcjpzZWNyZXQ=',
      },
    });
    cleanups.push(harness.restoreEnv);

    const bedrockModel = pickModel('bedrock', 'text', 'global.amazon.ergo-1.0');
    const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
    const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');

    await harness.handleApiRequest(
      buildApiRequest('/admin/config', {
        method: 'PUT',
        adminEmail: DEFAULT_ADMIN_EMAIL,
        body: {
          routing: buildValidRoutingPayload(
            {
              storyProvider: 'bedrock',
              storyModel: bedrockModel,
              pageImageProvider: 'bfl',
              pageImageModel: bflModel,
              ttsProvider: 'inworld',
              ttsModel: inworldModel,
            },
            [bedrockModel, bflModel, inworldModel],
          ),
        },
      }),
    );
    const { token } = await activateDevice(harness.handleApiRequest);

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('amazonaws.com')) {
        return jsonResponse({
          output: { message: { role: 'assistant', content: [{ text: 'Cached story' }] } },
          usage: { inputTokens: 10000, outputTokens: 2000, cacheReadInputTokens: 4000 },
        });
      }
      if (url.includes('api.eu.bfl.ai')) {
        return jsonResponse({
          id: 'bfl-ref-1',
          status: 'Ready',
          result: { sample: 'https://delivery.bfl.example.com/ref.png' },
        });
      }
      if (url.includes('delivery.bfl.example.com')) {
        return binaryResponse(new Uint8Array([137, 80, 78, 71]), 'image/png');
      }
      return jsonResponse({ audioContent: 'AAAA' });
    }) as typeof fetch;

    expect(
      (
        await harness.handleApiRequest(
          buildApiRequest('/generate', {
            method: 'POST',
            token,
            body: { task: 'story', bookId: 'book-f7-f8', messages: [{ role: 'user', content: 'Hi' }] },
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await harness.handleApiRequest(
          buildApiRequest('/generate', {
            method: 'POST',
            token,
            body: {
              task: 'page_image',
              bookId: 'book-f7-f8',
              prompt: 'Scene',
              inputImage: 'data:image/png;base64,AQID',
            },
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await harness.handleApiRequest(
          buildApiRequest('/generate', {
            method: 'POST',
            token,
            body: { task: 'tts', bookId: 'book-f7-f8', text: 'Read this aloud please.' },
          }),
        )
      ).status,
    ).toBe(200);

    const logs = await harness.store.listUsageLogs(10);
    expect(logs).toHaveLength(3);
    for (const entry of logs) {
      expect(entry.estimatedCostUsd).toBeGreaterThan(0);
    }
    expect(logs.find((l) => l.task === 'tts')?.charCount).toBe('Read this aloud please.'.length);
    expect(logs.find((l) => l.task === 'story')?.cachedTokens).toBe(4000);
  });

  it('[Tier 3][F8 x F9] transient 503 on bfl spot_image fails over to recraft with single quota charge, while moderation stops immediately', async () => {
    const harness = await createRuntimeHarness({
      env: { BFL_API_KEY: 'bfl-failover', RECRAFT_API_KEY: 'recraft-backup' },
    });
    cleanups.push(harness.restoreEnv);

    const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
    const recraftModel = pickModel('recraft', 'image', 'recraftv4');
    await harness.handleApiRequest(
      buildApiRequest('/admin/config', {
        method: 'PUT',
        adminEmail: DEFAULT_ADMIN_EMAIL,
        body: {
          routing: buildValidRoutingPayload(
            {
              pageSpotImageProvider: 'bfl',
              pageSpotImageModel: bflModel,
              fallbacks: {
                outline: [],
                story: [],
                cover: [],
                pageImage: [],
                pageSpotImage: [{ provider: 'recraft', model: recraftModel }],
                tts: [],
                stt: [],
                skillCompile: [],
              },
            },
            [bflModel, recraftModel],
          ),
        },
      }),
    );
    const { token } = await activateDevice(harness.handleApiRequest, { dailySecondaryLimit: 5 });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('bfl.ai')) {
        return jsonResponse({ error: 'Upstream overloaded' }, 503);
      }
      return jsonResponse({ data: [{ b64_json: 'AQID' }] });
    }) as typeof fetch;

    const okRes = await harness.handleApiRequest(
      buildApiRequest('/generate', {
        method: 'POST',
        token,
        body: { task: 'spot_image', bookId: 'book-failover', prompt: 'Lantern' },
      }),
    );
    expect(okRes.status).toBe(200);
    const okBody = await readJson<{
      model: string;
      quota: { secondary: { used: number; limit: number } };
      routeAttempts?: Array<{ provider: string; outcome: string; status?: number }>;
    }>(okRes);
    expect(okBody.model).toBe(recraftModel);
    expect(okBody.quota.secondary.used).toBe(1);
    expect(okBody.routeAttempts?.map((a) => ({ provider: a.provider, outcome: a.outcome }))).toEqual([
      { provider: 'bfl', outcome: 'error' },
      { provider: 'recraft', outcome: 'ok' },
    ]);

    let recraftCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('recraft.ai')) {
        recraftCalls += 1;
        return jsonResponse({ data: [{ b64_json: 'AQID' }] });
      }
      return jsonResponse({ id: 'mod-job', status: 'Content Moderated' });
    }) as typeof fetch;

    const modRes = await harness.handleApiRequest(
      buildApiRequest('/generate', {
        method: 'POST',
        token,
        body: { task: 'spot_image', bookId: 'book-failover', prompt: 'Moderated' },
      }),
    );
    expect(modRes.status).toBe(502);
    expect(recraftCalls).toBe(0);
  });

  it('[Tier 3][F9 x F12] Zod-validated routing payload saves via PUT /admin/config, reflects in GET /config, and passes POST /admin/routing/test', async () => {
    const harness = await createRuntimeHarness({
      env: { RECRAFT_API_KEY: 'recraft-zod-key' },
    });
    cleanups.push(harness.restoreEnv);

    const recraftModel = pickModel('recraft', 'image', 'recraftv4');
    const formPayload = {
      routing: buildValidRoutingPayload(
        {
          pageSpotImageProvider: 'recraft',
          pageSpotImageModel: recraftModel,
          geminiThinkingBudget: '0',
        },
        [recraftModel],
      ),
      capabilities: { ...defaultServerConfig().capabilities },
      maxPages: '16',
    };

    const parsed = aiRoutingFormSchema.safeParse(formPayload);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const saveRes = await harness.handleApiRequest(
      buildApiRequest('/admin/config', {
        method: 'PUT',
        adminEmail: DEFAULT_ADMIN_EMAIL,
        body: {
          routing: parsed.data.routing,
          capabilities: parsed.data.capabilities,
          policy: { maxPages: parsed.data.maxPages },
        },
      }),
    );
    expect(saveRes.status).toBe(200);

    const { token } = await activateDevice(harness.handleApiRequest);
    const clientCfg = await readJson<{ config: { routing: Record<string, unknown>; policy: { maxPages: number } } }>(
      await harness.handleApiRequest(buildApiRequest('/config', { method: 'GET', token })),
    );
    expect(clientCfg.config.routing.pageSpotImageProvider).toBe('recraft');
    expect(clientCfg.config.routing.pageSpotImageModel).toBe(recraftModel);
    expect(clientCfg.config.policy.maxPages).toBe(16);

    globalThis.fetch = (async () => jsonResponse({ data: [{ b64_json: 'AAAA' }], credits: 50 })) as typeof fetch;
    const testRes = await readJson<{ ok: boolean; provider: string }>(
      await harness.handleApiRequest(
        buildApiRequest('/admin/routing/test', {
          method: 'POST',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { provider: 'recraft', model: recraftModel },
        }),
      ),
    );
    expect(testRes.ok).toBe(true);
    expect(testRes.provider).toBe('recraft');
  });

  it('[Tier 3][F6 x F9] legacy 7-slot config stored in PostgresBushiStore normalizes pageSpotImage from pageImage and serves spot_image', async () => {
    const base = defaultServerConfig();
    const legacyRouting = { ...(base.routing as unknown as Record<string, unknown>) };
    delete legacyRouting.pageSpotImageProvider;
    delete legacyRouting.pageSpotImageModel;
    legacyRouting.pageImageProvider = 'gemini';
    legacyRouting.pageImageModel = 'gemini-3.1-flash-image';

    const legacyRaw = { ...base, routing: legacyRouting };
    const { pool } = createMockPgPool((sql) => {
      if (sql.includes('SELECT config_json FROM public.server_configs')) {
        return { rows: [{ config_json: legacyRaw }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const pgStore = new PostgresBushiStore(pool);
    const loadedConfig = (await pgStore.getServerConfig()) as unknown as {
      routing: Record<string, unknown>;
    };
    expect(loadedConfig.routing.pageSpotImageProvider).toBe('gemini');
    expect(loadedConfig.routing.pageSpotImageModel).toBe('gemini-3.1-flash-image');

    const { dispatch, calls } = createDispatcherHarness({
      initialConfig: legacyRaw,
      providerBehavior: (_req, candidate) => ({
        model: candidate?.model ?? 'gemini-3.1-flash-image',
        imageBase64: 'data:image/png;base64,AQID',
        mimeType: 'image/png',
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
      }),
    });
    const { token } = await activateDevice(dispatch);
    const genRes = await dispatch(
      buildApiRequest('/generate', {
        method: 'POST',
        token,
        body: { task: 'spot_image', bookId: 'book-legacy-spot', prompt: 'Teapot' },
      }),
    );
    expect(genRes.status).toBe(200);
    expect(calls[0]?.provider).toBe('gemini');
    expect(calls[0]?.model).toBe('gemini-3.1-flash-image');
  });

  it('[Tier 3][F8 x F12] toggling server env credentials updates GET /admin/config providerCredentials and POST /admin/routing/test without leaking secrets', async () => {
    const h1 = await createRuntimeHarness({
      env: { BFL_API_KEY: undefined, RECRAFT_API_KEY: 'recraft-only-secret' },
    });
    cleanups.push(h1.restoreEnv);

    const cfg1 = await h1.handleApiRequest(
      buildApiRequest('/admin/config', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
    );
    const body1 = await readJson<{ providerCredentials?: Record<string, boolean> }>(cfg1);
    expect(body1.providerCredentials?.bfl).toBe(false);
    expect(body1.providerCredentials?.recraft).toBe(true);

    const bflTest1 = await readJson<{ ok: boolean; status: number }>(
      await h1.handleApiRequest(
        buildApiRequest('/admin/routing/test', {
          method: 'POST',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { provider: 'bfl' },
        }),
      ),
    );
    expect(bflTest1.ok).toBe(false);
    expect(bflTest1.status).toBe(0);

    const h2 = await createRuntimeHarness({
      env: { BFL_API_KEY: 'bfl-now-configured', RECRAFT_API_KEY: undefined },
    });
    cleanups.push(h2.restoreEnv);

    const cfg2Text = await (
      await h2.handleApiRequest(
        buildApiRequest('/admin/config', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
      )
    ).text();
    expect(cfg2Text).not.toContain('bfl-now-configured');
    const body2 = JSON.parse(cfg2Text) as { providerCredentials?: Record<string, boolean> };
    expect(body2.providerCredentials?.bfl).toBe(true);
    expect(body2.providerCredentials?.recraft).toBe(false);
  });

  it('[Tier 3][F10 x F11] client POST /feedback -> PostgresBushiStore SQL -> GET /admin/feedback -> adminApi.feedback()', async () => {
    const rawJpeg = Buffer.from([255, 216, 255, 224]).toString('base64');
    const { dispatch } = createDispatcherHarness();
    const { token } = await activateDevice(dispatch);

    const postRes = await dispatch(
      buildApiRequest('/feedback', {
        method: 'POST',
        token,
        body: {
          type: 'issue',
          rating: 'disliked',
          tags: ['weird_image'],
          pageIndex: 2,
          message: 'Extra paw on fox',
          screen: 'reader',
          bookId: 'book-pw-fb',
          bookTitle: 'Desert Fox',
          language: 'en',
          screenshot: rawJpeg,
        },
      }),
    );
    expect(postRes.status).toBe(201);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      dispatch(
        new Request(`https://cloud.bushi.test${String(input)}`, {
          method: init?.method,
          headers: {
            ...Object.fromEntries(new Headers(init?.headers).entries()),
            'x-test-admin-email': DEFAULT_ADMIN_EMAIL,
          },
        }),
      )) as typeof fetch;

    const adminFeed = (await adminApi.feedback()) as unknown as {
      feedback: Array<Record<string, unknown>>;
    };
    expect(adminFeed.feedback).toHaveLength(1);

    // Verify PostgresBushiStore SQL round-trip for the exact same record shape
    const pgRows: Array<Record<string, unknown>> = [];
    const { pool } = createMockPgPool((sql, values) => {
      if (sql.includes('INSERT INTO public.feedback_records')) {
        pgRows.push({
          feedback_id: values?.[0],
          installation_id: values?.[1],
          type: values?.[2],
          message: values?.[3],
          screen: values?.[4],
          book_id: values?.[5],
          book_title: values?.[6],
          language: values?.[7],
          app_version: values?.[8],
          os: values?.[9],
          theme: values?.[10],
          color_mode: values?.[11],
          screenshot: values?.[12],
          rating: values?.[14] ?? null,
          tags: values?.[15] ?? null,
          page_index: values?.[16] ?? null,
          created_at: values?.[13],
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('SELECT * FROM public.feedback_records')) {
        return { rows: pgRows, rowCount: pgRows.length };
      }
      return { rows: [], rowCount: 0 };
    });

    const pgStore = new PostgresBushiStore(pool);
    await (pgStore.putFeedback as unknown as (r: Record<string, unknown>) => Promise<void>)(
      adminFeed.feedback[0],
    );
    const pgListed = (await pgStore.listFeedback(10)) as unknown as Array<Record<string, unknown>>;
    expect(pgListed[0]).toMatchObject({
      type: 'issue',
      rating: 'disliked',
      tags: ['weird_image'],
      pageIndex: 2,
      screenshot: rawJpeg,
    });
  });

  it('[Tier 3][F7 x F10] feedback message and bookTitle scrub accidental AWS keys and emails via redactText', async () => {
    const { dispatch } = createDispatcherHarness();
    const { token } = await activateDevice(dispatch);

    const res = await dispatch(
      buildApiRequest('/feedback', {
        method: 'POST',
        token,
        body: {
          type: 'issue',
          message: 'Error with AKIAIOSFODNN7EXAMPLE from parent@secret.com',
          bookTitle: 'Book Bearer secret_tok_999',
          screen: 'reader',
          language: 'en',
        },
      }),
    );
    expect(res.status).toBe(201);

    const adminRes = await dispatch(
      buildApiRequest('/admin/feedback', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
    );
    const body = await readJson<{ feedback: Array<{ message: string; bookTitle?: string }> }>(adminRes);
    expect(body.feedback[0].message).not.toContain('AKIAIOSFODNN7EXAMPLE');
    expect(body.feedback[0].message).not.toContain('parent@secret.com');
    expect(body.feedback[0].bookTitle).not.toContain('secret_tok_999');
  });
});

describe('Tier 4 — Real-World Cloud & Admin Scenarios', () => {
  it('[Tier 4][Scenario 1][F10, F11] End-to-end parent rating + per-page issue w/ raw JPEG screenshot -> Postgres SQL -> Admin review', async () => {
    const { dispatch } = createDispatcherHarness();
    const { token } = await activateDevice(dispatch, { displayName: 'Noor Family' });

    const ratingRes = await dispatch(
      buildApiRequest('/feedback', {
        method: 'POST',
        token,
        body: {
          type: 'rating',
          rating: 'loved',
          tags: ['great_story'],
          message: '',
          screen: 'reader',
          bookId: 'book-sc1',
          bookTitle: 'The Little Crescent',
          language: 'en',
        },
      }),
    );
    expect(ratingRes.status).toBe(201);

    const rawScreenshot = Buffer.from([255, 216, 255, 224, 1, 2, 3]).toString('base64');
    const issueRes = await dispatch(
      buildApiRequest('/feedback', {
        method: 'POST',
        token,
        body: {
          type: 'issue',
          pageIndex: 3,
          tags: ['weird_image'],
          message: 'Crescent moon rendered upside down on page 3.',
          screen: 'fullscreen-reader',
          bookId: 'book-sc1',
          bookTitle: 'The Little Crescent',
          language: 'en',
          screenshot: rawScreenshot,
        },
      }),
    );
    expect(issueRes.status).toBe(201);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
      dispatch(
        new Request(`https://cloud.bushi.test${String(input)}`, {
          method: init?.method,
          headers: {
            ...Object.fromEntries(new Headers(init?.headers).entries()),
            'x-test-admin-email': DEFAULT_ADMIN_EMAIL,
          },
        }),
      )) as typeof fetch;

    const feed = (await adminApi.feedback()) as unknown as {
      feedback: Array<Record<string, unknown>>;
    };
    expect(feed.feedback).toHaveLength(2);
    const ratingRow = feed.feedback.find((r) => r.type === 'rating');
    const issueRow = feed.feedback.find((r) => r.type === 'issue');
    expect(ratingRow).toMatchObject({ rating: 'loved', tags: ['great_story'], message: '' });
    expect(issueRow).toMatchObject({ pageIndex: 3, tags: ['weird_image'], screenshot: rawScreenshot });

    // Verify Postgres SQL mapping on both records
    const pgRows: Array<Record<string, unknown>> = [];
    const { pool } = createMockPgPool((sql, values) => {
      if (sql.includes('INSERT INTO public.feedback_records')) {
        pgRows.push({
          feedback_id: values?.[0],
          installation_id: values?.[1],
          type: values?.[2],
          message: values?.[3],
          screen: values?.[4],
          book_id: values?.[5],
          book_title: values?.[6],
          language: values?.[7],
          app_version: values?.[8],
          os: values?.[9],
          theme: values?.[10],
          color_mode: values?.[11],
          screenshot: values?.[12],
          rating: values?.[14] ?? null,
          tags: values?.[15] ?? null,
          page_index: values?.[16] ?? null,
          created_at: values?.[13],
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('SELECT * FROM public.feedback_records')) {
        return { rows: pgRows, rowCount: pgRows.length };
      }
      return { rows: [], rowCount: 0 };
    });

    const pgStore = new PostgresBushiStore(pool);
    const putFeedback = pgStore.putFeedback.bind(pgStore) as unknown as (
      r: Record<string, unknown>,
    ) => Promise<void>;
    await putFeedback(ratingRow!);
    await putFeedback(issueRow!);
    const stored = (await pgStore.listFeedback(10)) as unknown as Array<Record<string, unknown>>;
    expect(stored).toHaveLength(2);
  });

  it('[Tier 4][Scenario 2][F6, F9, F12] Legacy 7-slot config migration -> pageSpotImage inherits pageImage -> Zod + route test + save', async () => {
    const base = defaultServerConfig();
    const legacyRouting = { ...(base.routing as unknown as Record<string, unknown>) };
    delete legacyRouting.pageSpotImageProvider;
    delete legacyRouting.pageSpotImageModel;
    legacyRouting.pageImageProvider = 'alibaba';
    legacyRouting.pageImageModel = 'wan2.7-image';

    const harness = await createRuntimeHarness({
      initialConfig: { ...base, version: 3, routing: legacyRouting },
      env: {
        ALIBABA_API_KEY: 'sk-ok',
        GEMINI_API_KEY: 'AIza-ok',
        BEDROCK_API_KEY: 'bedrock-ok',
        BFL_API_KEY: 'bfl-ok',
        RECRAFT_API_KEY: 'recraft-ok',
        INWORLD_API_KEY: 'dXNlcjpzZWNyZXQ=',
      },
    });
    cleanups.push(harness.restoreEnv);

    const { token } = await activateDevice(harness.handleApiRequest);
    const initialClientCfg = await readJson<{
      config: { version: number; routing: Record<string, unknown> };
    }>(await harness.handleApiRequest(buildApiRequest('/config', { method: 'GET', token })));
    expect(initialClientCfg.config.routing.pageSpotImageProvider).toBe('alibaba');
    expect(initialClientCfg.config.routing.pageSpotImageModel).toBe('wan2.7-image');

    const adminCfg = await readJson<{
      config: { version: number; routing: Record<string, unknown> };
      providerCredentials?: Record<string, boolean>;
    }>(
      await harness.handleApiRequest(
        buildApiRequest('/admin/config', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
      ),
    );
    expect(adminCfg.providerCredentials).toEqual({
      alibaba: true,
      gemini: true,
      bedrock: true,
      bfl: true,
      recraft: true,
      inworld: true,
    });

    const recraftModel = pickModel('recraft', 'image', 'recraftv4');
    const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
    const formCandidate = {
      routing: buildValidRoutingPayload(
        {
          pageSpotImageProvider: 'recraft',
          pageSpotImageModel: recraftModel,
          geminiThinkingBudget: '0',
          fallbacks: {
            outline: [],
            story: [],
            cover: [],
            pageImage: [],
            pageSpotImage: [{ provider: 'bfl', model: bflModel }],
            tts: [],
            stt: [],
            skillCompile: [],
          },
        },
        [recraftModel, bflModel],
      ),
      capabilities: { ...base.capabilities },
      maxPages: '16',
    };

    const validated = aiRoutingFormSchema.safeParse(formCandidate);
    expect(validated.success).toBe(true);
    if (!validated.success) return;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('bfl.ai')) {
        return jsonResponse({ id: 'test-bfl', status: 'Ready', result: { sample: 'https://img.example.com/a.png' } });
      }
      return jsonResponse({ data: [{ b64_json: 'AAAA' }] });
    }) as typeof fetch;

    const testRecraft = await readJson<{ ok: boolean }>(
      await harness.handleApiRequest(
        buildApiRequest('/admin/routing/test', {
          method: 'POST',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { provider: 'recraft', model: recraftModel },
        }),
      ),
    );
    expect(testRecraft.ok).toBe(true);

    const saveRes = await readJson<{ config: { version: number; routing: Record<string, unknown> } }>(
      await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { routing: validated.data.routing, policy: { maxPages: validated.data.maxPages } },
        }),
      ),
    );
    expect(saveRes.config.version).toBe(4);
    expect(saveRes.config.routing.pageSpotImageProvider).toBe('recraft');
  });

  it('[Tier 4][Scenario 3][F6, F7, F8, F9] Multi-provider book pipeline (bedrock SigV4 + bfl poll/fetch + recraft + inworld) and cost attribution', async () => {
    const harness = await createRuntimeHarness({
      env: {
        BEDROCK_API_KEY: undefined,
        AWS_BEARER_TOKEN_BEDROCK: undefined,
        AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
        AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
        BFL_API_KEY: 'bfl-pipeline-key',
        RECRAFT_API_KEY: 'recraft-pipeline-key',
        INWORLD_API_KEY: 'dXNlcjpzZWNyZXQ=',
      },
    });
    cleanups.push(harness.restoreEnv);

    const bedrockModel = pickModel('bedrock', 'text', 'global.amazon.ergo-1.0');
    const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
    const recraftModel = pickModel('recraft', 'image', 'recraftv4');
    const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');

    const cfgRes = await harness.handleApiRequest(
      buildApiRequest('/admin/config', {
        method: 'PUT',
        adminEmail: DEFAULT_ADMIN_EMAIL,
        body: {
          routing: buildValidRoutingPayload(
            {
              outlineProvider: 'bedrock',
              outlineModel: bedrockModel,
              storyProvider: 'bedrock',
              storyModel: bedrockModel,
              coverProvider: 'bfl',
              coverModel: bflModel,
              pageImageProvider: 'bfl',
              pageImageModel: bflModel,
              pageSpotImageProvider: 'recraft',
              pageSpotImageModel: recraftModel,
              ttsProvider: 'inworld',
              ttsModel: inworldModel,
            },
            [bedrockModel, bflModel, recraftModel, inworldModel],
          ),
        },
      }),
    );
    expect(cfgRes.status).toBe(200);
    const { token } = await activateDevice(harness.handleApiRequest);

    let bflPolls = 0;
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('amazonaws.com')) {
        const headers = new Headers(init?.headers);
        expect(headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 /);
        return jsonResponse({
          output: { message: { role: 'assistant', content: [{ text: '{"title":"Lantern Fox"}' }] } },
          usage: { inputTokens: 1500, outputTokens: 600, cacheReadInputTokens: 300 },
        });
      }
      if (url.includes('api.eu.bfl.ai')) {
        if (init?.method === 'POST') {
          return jsonResponse({ id: 'bfl-pipe', polling_url: 'https://api.eu.bfl.ai/v1/get_result?id=bfl-pipe' });
        }
        bflPolls += 1;
        return jsonResponse({
          id: 'bfl-pipe',
          status: 'Ready',
          result: { sample: 'https://delivery.bfl.example.com/pipe.png' },
        });
      }
      if (url.includes('delivery.bfl.example.com')) {
        return binaryResponse(pngBytes, 'image/png');
      }
      if (url.includes('recraft.ai')) {
        return jsonResponse({ data: [{ b64_json: Buffer.from(pngBytes).toString('base64') }] });
      }
      if (url.includes('inworld.ai')) {
        return jsonResponse({
          audioContent: Buffer.from([73, 68, 51]).toString('base64'),
          timestampInfo: {
            wordAlignment: {
              words: ['Once', 'upon'],
              wordStartTimeSeconds: [0, 0.3],
              wordEndTimeSeconds: [0.25, 0.6],
            },
          },
        });
      }
      return jsonResponse({}, 404);
    }) as typeof fetch;

    const bookId = 'book-pipeline-sc3';
    for (const reqBody of [
      { task: 'outline', bookId, messages: [{ role: 'user', content: 'Outline' }] },
      { task: 'story', bookId, messages: [{ role: 'user', content: 'Story' }] },
      { task: 'page_image', bookId, prompt: 'Fox on dune', inputImage: 'data:image/png;base64,AQID' },
      { task: 'spot_image', bookId, prompt: 'Compass vignette' },
      { task: 'tts', bookId, text: 'Once upon a starry night.' },
    ]) {
      const res = await harness.handleApiRequest(
        buildApiRequest('/generate', { method: 'POST', token, body: reqBody }),
      );
      expect(res.status).toBe(200);
    }

    expect(bflPolls).toBe(1);

    const summaryRes = await harness.handleApiRequest(
      buildApiRequest('/admin/summary', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
    );
    expect(summaryRes.status).toBe(200);
    const summary = await readJson<{
      costSummary: {
        uniqueBooks: number;
        totalUsdAllTime: number;
        byTask: { text: number; image: number; tts: number };
        byModel: Array<{ model: string; totalUsd: number }>;
      };
      usage: { totals: { calls: number; errors: number } };
    }>(summaryRes);

    expect(summary.usage.totals.calls).toBe(5);
    expect(summary.usage.totals.errors).toBe(0);
    expect(summary.costSummary.uniqueBooks).toBe(1);
    expect(summary.costSummary.totalUsdAllTime).toBeGreaterThan(0);
    expect(summary.costSummary.byTask.text).toBeGreaterThan(0);
    expect(summary.costSummary.byTask.image).toBeGreaterThan(0);
    expect(summary.costSummary.byTask.tts).toBeGreaterThan(0);
    expect(summary.costSummary.byModel.length).toBeGreaterThanOrEqual(4);
  });

  it('[Tier 4][Scenario 4][F8, F9, F12] Partial-credentials safe degradation keeps alibaba/gemini operational when new providers are unset', async () => {
    const harness = await createRuntimeHarness({
      env: {
        ALIBABA_API_KEY: 'sk-alibaba-partial',
        GEMINI_API_KEY: 'AIza-gemini-partial',
        BEDROCK_API_KEY: undefined,
        AWS_BEARER_TOKEN_BEDROCK: undefined,
        AWS_ACCESS_KEY_ID: undefined,
        AWS_SECRET_ACCESS_KEY: undefined,
        BFL_API_KEY: undefined,
        RECRAFT_API_KEY: undefined,
        INWORLD_API_KEY: undefined,
      },
    });
    cleanups.push(harness.restoreEnv);

    const cfgRes = await harness.handleApiRequest(
      buildApiRequest('/admin/config', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
    );
    const cfgBody = await readJson<{ providerCredentials?: Record<string, boolean> }>(cfgRes);
    expect(cfgBody.providerCredentials).toEqual({
      alibaba: true,
      gemini: true,
      bedrock: false,
      bfl: false,
      recraft: false,
      inworld: false,
    });

    for (const unconfigured of ['bedrock', 'bfl', 'recraft', 'inworld']) {
      const testRes = await readJson<{ ok: boolean; status: number }>(
        await harness.handleApiRequest(
          buildApiRequest('/admin/routing/test', {
            method: 'POST',
            adminEmail: DEFAULT_ADMIN_EMAIL,
            body: { provider: unconfigured },
          }),
        ),
      );
      expect(testRes.ok).toBe(false);
      expect(testRes.status).toBe(0);
    }

    const { token } = await activateDevice(harness.handleApiRequest);
    globalThis.fetch = (async () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'Gemini still works' }] } }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 },
      })) as typeof fetch;

    const geminiRes = await harness.handleApiRequest(
      buildApiRequest('/generate', {
        method: 'POST',
        token,
        body: { task: 'story', bookId: 'book-partial-1', messages: [{ role: 'user', content: 'Hi' }] },
      }),
    );
    expect(geminiRes.status).toBe(200);

    // Switch pageSpotImage to unconfigured bfl and confirm clean fail-closed without leaking secrets
    const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
    await harness.handleApiRequest(
      buildApiRequest('/admin/config', {
        method: 'PUT',
        adminEmail: DEFAULT_ADMIN_EMAIL,
        body: {
          routing: buildValidRoutingPayload(
            { pageSpotImageProvider: 'bfl', pageSpotImageModel: bflModel },
            [bflModel],
          ),
        },
      }),
    );

    const failClosed = await harness.handleApiRequest(
      buildApiRequest('/generate', {
        method: 'POST',
        token,
        body: { task: 'spot_image', bookId: 'book-partial-1', prompt: 'Fox' },
      }),
    );
    expect(failClosed.status).toBe(502);
    const errText = await failClosed.text();
    expect(errText).not.toContain('sk-alibaba-partial');
    expect(errText).not.toContain('AIza-gemini-partial');
  });

  it('[Tier 4][Scenario 5][F7, F8, F9] Provider outage failover chain (bfl 503 -> recraft) bills secondary quota once, logs routeAttempts, and stops on moderation', async () => {
    const harness = await createRuntimeHarness({
      env: { BFL_API_KEY: 'bfl-outage-key', RECRAFT_API_KEY: 'recraft-recovery-key' },
    });
    cleanups.push(harness.restoreEnv);

    const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
    const recraftModel = pickModel('recraft', 'image', 'recraftv4');
    await harness.handleApiRequest(
      buildApiRequest('/admin/config', {
        method: 'PUT',
        adminEmail: DEFAULT_ADMIN_EMAIL,
        body: {
          routing: buildValidRoutingPayload(
            {
              pageSpotImageProvider: 'bfl',
              pageSpotImageModel: bflModel,
              fallbacks: {
                outline: [],
                story: [],
                cover: [],
                pageImage: [],
                pageSpotImage: [{ provider: 'recraft', model: recraftModel }],
                tts: [],
                stt: [],
                skillCompile: [],
              },
            },
            [bflModel, recraftModel],
          ),
        },
      }),
    );
    const { token } = await activateDevice(harness.handleApiRequest, { dailySecondaryLimit: 4 });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('bfl.ai')) {
        return jsonResponse({ message: 'Service Unavailable' }, 503);
      }
      return jsonResponse({ data: [{ b64_json: Buffer.from([1, 2, 3, 4]).toString('base64') }] });
    }) as typeof fetch;

    const failoverRes = await harness.handleApiRequest(
      buildApiRequest('/generate', {
        method: 'POST',
        token,
        body: { task: 'spot_image', bookId: 'book-outage-1', prompt: 'Oasis tree' },
      }),
    );
    expect(failoverRes.status).toBe(200);
    const failoverBody = await readJson<{
      model: string;
      quota: { secondary: { used: number; limit: number } };
    }>(failoverRes);
    expect(failoverBody.model).toBe(recraftModel);
    expect(failoverBody.quota.secondary).toEqual({ used: 1, limit: 4 });

    const logs = await harness.store.listUsageLogs(10);
    expect(logs[0]?.routeAttempts).toHaveLength(2);
    expect(logs[0]?.routeAttempts?.[0]).toMatchObject({ provider: 'bfl', outcome: 'error', status: 503 });
    expect(logs[0]?.routeAttempts?.[1]).toMatchObject({ provider: 'recraft', outcome: 'ok' });

    // Non-retryable moderation stop (422) does not fall back to recraft
    let recraftHit = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('recraft.ai')) {
        recraftHit = true;
        return jsonResponse({ data: [{ b64_json: 'AAAA' }] });
      }
      return jsonResponse({ message: 'Content moderation rejected' }, 422);
    }) as typeof fetch;

    const modStopRes = await harness.handleApiRequest(
      buildApiRequest('/generate', {
        method: 'POST',
        token,
        body: { task: 'spot_image', bookId: 'book-outage-1', prompt: 'Unsafe prompt' },
      }),
    );
    expect(modStopRes.status).toBe(502);
    expect(recraftHit).toBe(false);
  });
});
