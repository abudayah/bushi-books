import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { adminApi } from '../src/lib/adminApi';
import { slotLabel } from '../src/lib/format';
import { aiRoutingFormSchema } from '../src/schemas/adminForms';
import { defaultServerConfig, normalizeServerConfig } from '../src/server/core/defaults';
import { MODEL_REGISTRY } from '../src/server/core/modelRegistry';
import {
  DEFAULT_ADMIN_EMAIL,
  activateDevice,
  buildApiRequest,
  buildValidRoutingPayload,
  createDispatcherHarness,
  createRuntimeHarness,
  jsonResponse,
  readJson,
} from './helpers/cloudHarness';

type RegistryEntry = {
  provider: string;
  model: string;
  capabilities: readonly string[];
};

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

function buildZodRoutingInput(
  routingOverrides: Record<string, unknown> = {},
  extraAllowed: readonly string[] = [],
  topOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    routing: buildValidRoutingPayload(
      {
        geminiThinkingBudget: '0',
        ...routingOverrides,
      },
      extraAllowed,
    ),
    capabilities: { ...defaultServerConfig().capabilities },
    maxPages: '12',
    ...topOverrides,
  };
}

describe('F9: A8 Legacy Fallback, Routing & Credential Status', () => {
  describe('Tier 1 — Contract Happy Paths & Category Partitions', () => {
    it('[Tier 1][F9] legacy ServerConfig without pageSpotImage inherits pageImageProvider and pageImageModel in normalizeServerConfig and GET /config', async () => {
      const base = defaultServerConfig();
      const baseRoutingRecord = { ...(base.routing as unknown as Record<string, unknown>) };
      delete baseRoutingRecord.pageSpotImageProvider;
      delete baseRoutingRecord.pageSpotImageModel;
      baseRoutingRecord.pageImageProvider = 'gemini';
      baseRoutingRecord.pageImageModel = 'gemini-3.1-flash-image';

      const legacyConfig: Record<string, unknown> = {
        ...base,
        routing: baseRoutingRecord,
      };

      const normalized = normalizeServerConfig(
        legacyConfig as unknown as Parameters<typeof normalizeServerConfig>[0],
      ) as unknown as { routing: Record<string, unknown> };
      expect(normalized.routing.pageSpotImageProvider).toBe('gemini');
      expect(normalized.routing.pageSpotImageModel).toBe('gemini-3.1-flash-image');

      const { dispatch } = createDispatcherHarness({ initialConfig: legacyConfig });
      const { token } = await activateDevice(dispatch);
      const res = await dispatch(buildApiRequest('/config', { method: 'GET', token }));
      expect(res.status).toBe(200);
      const body = await readJson<{ config: { routing: Record<string, unknown> } }>(res);
      expect(body.config.routing.pageSpotImageProvider).toBe('gemini');
      expect(body.config.routing.pageSpotImageModel).toBe('gemini-3.1-flash-image');
    });

    it('[Tier 1][F9] normalizeServerConfig preserves valid non-Alibaba/non-Gemini fallbacks across all 8 slots', () => {
      const bedrockModel = pickModel('bedrock', 'text', 'global.amazon.ergo-1.0');
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');

      const base = defaultServerConfig();
      const routing = buildValidRoutingPayload(
        {
          fallbacks: {
            outline: [{ provider: 'bedrock', model: bedrockModel }],
            story: [{ provider: 'bedrock', model: bedrockModel }],
            cover: [{ provider: 'bfl', model: bflModel }],
            pageImage: [{ provider: 'bfl', model: bflModel }],
            pageSpotImage: [{ provider: 'recraft', model: recraftModel }],
            tts: [{ provider: 'inworld', model: inworldModel }],
            stt: [{ provider: 'alibaba', model: 'qwen-audio-3.0-asr-flash' }],
            skillCompile: [{ provider: 'bedrock', model: bedrockModel }],
          },
        },
        [bedrockModel, bflModel, recraftModel, inworldModel, 'qwen-audio-3.0-asr-flash'],
      );

      const normalized = normalizeServerConfig({
        ...base,
        routing,
      } as unknown as Parameters<typeof normalizeServerConfig>[0]) as unknown as {
        routing: { fallbacks?: Record<string, Array<{ provider: string; model: string }>> };
      };

      expect(normalized.routing.fallbacks?.outline).toEqual([{ provider: 'bedrock', model: bedrockModel }]);
      expect(normalized.routing.fallbacks?.story).toEqual([{ provider: 'bedrock', model: bedrockModel }]);
      expect(normalized.routing.fallbacks?.cover).toEqual([{ provider: 'bfl', model: bflModel }]);
      expect(normalized.routing.fallbacks?.pageImage).toEqual([{ provider: 'bfl', model: bflModel }]);
      expect(normalized.routing.fallbacks?.pageSpotImage).toEqual([{ provider: 'recraft', model: recraftModel }]);
      expect(normalized.routing.fallbacks?.tts).toEqual([{ provider: 'inworld', model: inworldModel }]);
      expect(normalized.routing.fallbacks?.stt).toEqual([{ provider: 'alibaba', model: 'qwen-audio-3.0-asr-flash' }]);
      expect(normalized.routing.fallbacks?.skillCompile).toEqual([{ provider: 'bedrock', model: bedrockModel }]);
    });

    it('[Tier 1][F9] GET /admin/config computes providerCredentials booleans from server env without exposing secrets', async () => {
      const harness = await createRuntimeHarness({
        env: {
          ALIBABA_API_KEY: 'sk-alibaba-secret-value',
          GEMINI_API_KEY: undefined,
          BEDROCK_API_KEY: 'bedrock-secret-value',
          AWS_BEARER_TOKEN_BEDROCK: undefined,
          AWS_ACCESS_KEY_ID: undefined,
          AWS_SECRET_ACCESS_KEY: undefined,
          BFL_API_KEY: 'bfl-secret-value',
          RECRAFT_API_KEY: undefined,
          INWORLD_API_KEY: 'inworld-secret-value',
        },
      });
      cleanups.push(harness.restoreEnv);

      const res = await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'GET',
          adminEmail: DEFAULT_ADMIN_EMAIL,
        }),
      );
      expect(res.status).toBe(200);
      const rawText = await res.text();
      expect(rawText).not.toContain('sk-alibaba-secret-value');
      expect(rawText).not.toContain('bedrock-secret-value');
      expect(rawText).not.toContain('bfl-secret-value');
      expect(rawText).not.toContain('inworld-secret-value');

      const body = JSON.parse(rawText) as {
        config: Record<string, unknown>;
        providerCredentials?: Record<string, boolean>;
      };
      expect(body.config).toBeDefined();
      expect(body.providerCredentials).toEqual({
        alibaba: true,
        gemini: false,
        bedrock: true,
        bfl: true,
        recraft: false,
        inworld: true,
      });
    });

    it('[Tier 1][F9] POST /generate for spot_image charges secondary quota once, logs imageCount=1, and forwards inputImage', async () => {
      const { dispatch, store, calls } = createDispatcherHarness({
        providerBehavior: (_req, candidate) => ({
          model: candidate?.model ?? 'wan2.7-image',
          imageBase64: 'data:image/png;base64,iVBORw0KGgo=',
          mimeType: 'image/png',
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
        }),
      });
      const { token } = await activateDevice(dispatch, { dailySecondaryLimit: 5 });

      const res = await dispatch(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: {
            task: 'spot_image',
            bookId: 'book-spot-quota',
            prompt: 'Small lantern illustration',
            inputImage: 'data:image/png;base64,AQIDBA==',
          },
        }),
      );
      expect(res.status).toBe(200);
      const body = await readJson<{ quota: { secondary: { used: number; limit: number } } }>(res);
      expect(body.quota.secondary).toEqual({ used: 1, limit: 5 });
      expect((calls[0]?.req as unknown as Record<string, unknown>)?.inputImage).toBe('data:image/png;base64,AQIDBA==');

      const logs = await store.listUsageLogs(10);
      expect(logs[0]?.task).toBe('spot_image');
      expect(logs[0]?.imageCount).toBe(1);
    });

    it('[Tier 1][F9] POST /admin/routing/test returns ok=true for each configured provider', async () => {
      const harness = await createRuntimeHarness({
        env: {
          ALIBABA_API_KEY: 'sk-alibaba',
          GEMINI_API_KEY: 'AIza-gemini-test-key',
          BEDROCK_API_KEY: 'bedrock-key',
          BFL_API_KEY: 'bfl-key',
          RECRAFT_API_KEY: 'recraft-key',
          INWORLD_API_KEY: 'dXNlcjpzZWNyZXQ=',
        },
      });
      cleanups.push(harness.restoreEnv);

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('generativelanguage.googleapis.com')) {
          return jsonResponse({ totalTokens: 1, models: [{ name: 'gemini-3.8-flash' }] });
        }
        if (url.includes('dashscope')) {
          return jsonResponse({ data: [{ id: 'qwen3.8-flash' }] });
        }
        if (url.includes('amazonaws.com')) {
          return jsonResponse({
            modelSummaries: [],
            inferenceProfileSummaries: [],
            output: { message: { content: [{ text: 'ok' }] } },
            usage: { inputTokens: 1, outputTokens: 1 },
          });
        }
        if (url.includes('bfl.ai')) {
          return jsonResponse({ id: 'test-bfl', status: 'Ready', result: { sample: 'https://delivery.bfl.example.com/ok.png' } });
        }
        if (url.includes('recraft.ai')) {
          return jsonResponse({ data: [{ b64_json: 'AAAA' }], credits: 100 });
        }
        if (url.includes('inworld.ai')) {
          return jsonResponse({ voices: [{ voiceId: 'Dennis' }], audioContent: 'AAAA' });
        }
        return jsonResponse({});
      }) as typeof fetch;

      for (const provider of ['alibaba', 'gemini', 'bedrock', 'bfl', 'recraft', 'inworld']) {
        const res = await harness.handleApiRequest(
          buildApiRequest('/admin/routing/test', {
            method: 'POST',
            adminEmail: DEFAULT_ADMIN_EMAIL,
            body: { provider },
          }),
        );
        expect(res.status).toBe(200);
        const body = await readJson<{
          ok: boolean;
          provider: string;
          status: number;
          durationMs: number;
          message: string;
        }>(res);
        expect(body.ok).toBe(true);
        expect(body.provider).toBe(provider);
        expect(typeof body.durationMs).toBe('number');
        expect(body.message.length).toBeGreaterThan(0);
      }
    });
  });

  describe('Tier 2 — Boundary Values, Negative & Compatibility Edge Cases', () => {
    it('[Tier 2][F9] PUT /admin/config rejects pageSpotImageModel missing from allowedModels or incompatible with provider', async () => {
      const { dispatch } = createDispatcherHarness();

      const missingAllowlist = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload({
              pageSpotImageProvider: 'bfl',
              pageSpotImageModel: 'flux-2-unlisted',
            }),
          },
        }),
      );
      expect(missingAllowlist.status).toBe(400);

      const incompatibleModel = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload({
              pageSpotImageProvider: 'alibaba',
              pageSpotImageModel: 'qwen4-max',
            }),
          },
        }),
      );
      expect(incompatibleModel.status).toBe(400);
    });

    it('[Tier 2][F9] PUT /admin/config rejects >3 fallbacks.pageSpotImage entries or incompatible fallback candidate', async () => {
      const { dispatch } = createDispatcherHarness();
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');

      const tooMany = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              {
                fallbacks: {
                  outline: [],
                  story: [],
                  cover: [],
                  pageImage: [],
                  pageSpotImage: [
                    { provider: 'bfl', model: bflModel },
                    { provider: 'recraft', model: recraftModel },
                    { provider: 'alibaba', model: 'wan2.7-image' },
                    { provider: 'gemini', model: 'gemini-3.1-flash-image' },
                  ],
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
      expect(tooMany.status).toBe(400);

      const badCap = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload({
              fallbacks: {
                outline: [],
                story: [],
                cover: [],
                pageImage: [],
                pageSpotImage: [{ provider: 'alibaba', model: 'qwen4-max' }],
                tts: [],
                stt: [],
                skillCompile: [],
              },
            }),
          },
        }),
      );
      expect(badCap.status).toBe(400);
    });

    it('[Tier 2][F9] POST /generate spot_image enforces canGenerateImages and regenerate=true requires canRegenerateImages', async () => {
      const { dispatch } = createDispatcherHarness();
      await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { capabilities: { canGenerateImages: false, canRegenerateImages: true } },
        }),
      );
      const { token } = await activateDevice(dispatch);

      const genDenied = await dispatch(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'spot_image', bookId: 'b-cap-1', prompt: 'Spot art' },
        }),
      );
      expect(genDenied.status).toBe(403);
      expect((await readJson<{ error: { code: string } }>(genDenied)).error.code).toBe('capability_disabled');

      await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { capabilities: { canGenerateImages: true, canRegenerateImages: false } },
        }),
      );

      const regenDenied = await dispatch(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'spot_image', bookId: 'b-cap-1', prompt: 'Redraw spot', regenerate: true },
        }),
      );
      expect(regenDenied.status).toBe(403);
      expect((await readJson<{ error: { code: string } }>(regenDenied)).error.code).toBe('capability_disabled');
    });

    it('[Tier 2][F9] POST /admin/routing/test rejects unknown provider with 400 and returns ok=false status=0 when env key is missing', async () => {
      const harness = await createRuntimeHarness({
        env: {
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

      const unknownRes = await harness.handleApiRequest(
        buildApiRequest('/admin/routing/test', {
          method: 'POST',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { provider: 'openai' },
        }),
      );
      expect(unknownRes.status).toBe(400);

      for (const provider of ['bedrock', 'bfl', 'recraft', 'inworld']) {
        const res = await harness.handleApiRequest(
          buildApiRequest('/admin/routing/test', {
            method: 'POST',
            adminEmail: DEFAULT_ADMIN_EMAIL,
            body: { provider },
          }),
        );
        expect(res.status).toBe(200);
        const body = await readJson<{ ok: boolean; provider: string; status: number; message: string }>(res);
        expect(body.ok).toBe(false);
        expect(body.provider).toBe(provider);
        expect(body.status).toBe(0);
        expect(body.message.length).toBeGreaterThan(0);
      }
    });

    it('[Tier 2][F9] unconfigured new providers never break existing alibaba and gemini routes', async () => {
      const harness = await createRuntimeHarness({
        env: {
          ALIBABA_API_KEY: 'sk-alibaba-ok',
          GEMINI_API_KEY: 'AIza-gemini-ok',
          BEDROCK_API_KEY: undefined,
          AWS_ACCESS_KEY_ID: undefined,
          AWS_SECRET_ACCESS_KEY: undefined,
          BFL_API_KEY: undefined,
          RECRAFT_API_KEY: undefined,
          INWORLD_API_KEY: undefined,
        },
      });
      cleanups.push(harness.restoreEnv);
      const { token } = await activateDevice(harness.handleApiRequest);

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('generativelanguage.googleapis.com')) {
          return jsonResponse({
            candidates: [{ content: { parts: [{ text: 'Gemini story works' }] } }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
          });
        }
        return jsonResponse({
          output: { choices: [{ message: { content: [{ image: 'https://img.example.com/spot.png' }] } }] },
        });
      }) as typeof fetch;

      const storyRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'story', bookId: 'b-legacy-1', messages: [{ role: 'user', content: 'Hi' }] },
        }),
      );
      expect(storyRes.status).toBe(200);
      expect((await readJson<{ text?: string }>(storyRes)).text).toBe('Gemini story works');

      const spotRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'spot_image', bookId: 'b-legacy-1', prompt: 'Lantern' },
        }),
      );
      expect(spotRes.status).toBe(200);
    });
  });
});

describe('F12: A8 Cloudscape AI Routing Form & Zod', () => {
  describe('Tier 1 — Contract Happy Paths & Category Partitions', () => {
    it('[Tier 1][F12] aiRoutingFormSchema accepts default config shape with pageSpotImage and coerces numeric fields', () => {
      const result = aiRoutingFormSchema.safeParse(buildZodRoutingInput());
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.maxPages).toBe(12);
        expect(result.data.routing.geminiThinkingBudget).toBe(0);
        expect((result.data.routing as unknown as Record<string, unknown>).pageSpotImageProvider).toBe('alibaba');
      }
    });

    it('[Tier 1][F12] aiRoutingFormSchema accepts all 6 AiProvider values on valid capability slots', () => {
      const bedrockModel = pickModel('bedrock', 'text', 'global.amazon.ergo-1.0');
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');

      const input = buildZodRoutingInput(
        {
          outlineProvider: 'bedrock',
          outlineModel: bedrockModel,
          storyProvider: 'gemini',
          storyModel: 'gemini-3.8-flash',
          coverProvider: 'bfl',
          coverModel: bflModel,
          pageImageProvider: 'alibaba',
          pageImageModel: 'wan2.7-image',
          pageSpotImageProvider: 'recraft',
          pageSpotImageModel: recraftModel,
          ttsProvider: 'inworld',
          ttsModel: inworldModel,
        },
        [bedrockModel, bflModel, recraftModel, inworldModel],
      );
      const result = aiRoutingFormSchema.safeParse(input);
      expect(result.success).toBe(true);
    });

    it('[Tier 1][F12] aiRoutingFormSchema accepts valid optional bedrockRegion and https provider base URLs', () => {
      const input = buildZodRoutingInput({
        bedrockRegion: 'eu-central-1',
        bflBaseUrl: 'https://api.eu.bfl.ai/v1',
        recraftBaseUrl: 'https://external.api.recraft.ai/v1',
        inworldBaseUrl: 'https://api.inworld.ai',
      });
      const result = aiRoutingFormSchema.safeParse(input);
      expect(result.success).toBe(true);
    });

    it('[Tier 1][F12] slotLabel returns readable labels for pageSpotImage and spot_image and adminApi round-trips providerCredentials and testRoute', async () => {
      expect(slotLabel('pageSpotImage')).not.toBe('pageSpotImage');
      expect(slotLabel('spot_image')).not.toBe('spot_image');

      const harness = await createRuntimeHarness({
        env: { ALIBABA_API_KEY: 'sk-roundtrip-key', BFL_API_KEY: 'bfl-roundtrip-key' },
      });
      cleanups.push(harness.restoreEnv);

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('/admin/')) {
          return harness.handleApiRequest(
            new Request(`https://cloud.bushi.test${url}`, {
              method: init?.method,
              headers: {
                ...Object.fromEntries(new Headers(init?.headers).entries()),
                'x-test-admin-email': DEFAULT_ADMIN_EMAIL,
              },
              body: init?.body,
            }),
          );
        }
        return jsonResponse({ id: 'bfl-probe', status: 'Ready', result: { sample: 'https://img.example.com/a.png' } });
      }) as typeof fetch;

      const cfgRes = (await adminApi.config()) as unknown as {
        config: Record<string, unknown>;
        providerCredentials?: Record<string, boolean>;
      };
      expect(cfgRes.providerCredentials?.alibaba).toBe(true);
      expect(cfgRes.providerCredentials?.bfl).toBe(true);

      const testRouteFn = adminApi.testRoute as unknown as (
        payload: Record<string, unknown>,
      ) => Promise<{ ok: boolean; provider: string }>;
      const testRes = await testRouteFn({ provider: 'bfl' });
      expect(testRes.provider).toBe('bfl');
      expect(testRes.ok).toBe(true);
    });

    it('[Tier 1][F12] RoutingSection.tsx, adminContext.ts, and AdminConsole.tsx wire providerCredentials StatusIndicators, pageSpotImage CSelect, and route-test Buttons without secret exposure', () => {
      const routingSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/components/RoutingSection.tsx'),
        'utf8',
      );
      const contextSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/components/adminContext.ts'),
        'utf8',
      );
      const consoleSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/components/AdminConsole.tsx'),
        'utf8',
      );
      const formsSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/schemas/adminForms.ts'),
        'utf8',
      );

      expect(formsSrc).toContain('pageSpotImage');
      expect(formsSrc).toContain('bedrock');
      expect(formsSrc).toContain('bfl');
      expect(formsSrc).toContain('recraft');
      expect(formsSrc).toContain('inworld');

      expect(contextSrc).toContain('providerCredentials');
      expect(consoleSrc).toContain('providerCredentials');
      expect(routingSrc).toContain('providerCredentials');
      expect(routingSrc).toContain('StatusIndicator');
      expect(routingSrc).toContain('CSelect');
      expect(routingSrc).toContain('Button');
      expect(routingSrc).toContain('testRoute');
      expect(routingSrc).not.toMatch(/process\.env\.(ALIBABA|GEMINI|BEDROCK|BFL|RECRAFT|INWORLD)_API_KEY/);
    });
  });

  describe('Tier 2 — Boundary Values & Zod Rejection Edge Cases', () => {
    it('[Tier 2][F12] aiRoutingFormSchema rejects missing pageSpotImageProvider, pageSpotImageModel, or fallbacks.pageSpotImage', () => {
      const input = buildZodRoutingInput();
      const routing = input.routing as Record<string, unknown>;
      delete routing.pageSpotImageProvider;
      delete routing.pageSpotImageModel;
      delete (routing.fallbacks as Record<string, unknown>).pageSpotImage;

      const res = aiRoutingFormSchema.safeParse(input);
      expect(res.success).toBe(false);
    });

    it('[Tier 2][F12] aiRoutingFormSchema rejects capability-mismatched pageSpotImage models', () => {
      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');
      const resText = aiRoutingFormSchema.safeParse(
        buildZodRoutingInput({
          pageSpotImageProvider: 'alibaba',
          pageSpotImageModel: 'qwen4-max',
        }),
      );
      expect(resText.success).toBe(false);

      const resTts = aiRoutingFormSchema.safeParse(
        buildZodRoutingInput(
          {
            pageSpotImageProvider: 'inworld',
            pageSpotImageModel: inworldModel,
          },
          [inworldModel],
        ),
      );
      expect(resTts.success).toBe(false);
    });

    it('[Tier 2][F12] aiRoutingFormSchema rejects http:// on optional provider base URLs while allowing empty string or undefined', () => {
      for (const field of ['bflBaseUrl', 'recraftBaseUrl', 'inworldBaseUrl']) {
        const bad = aiRoutingFormSchema.safeParse(
          buildZodRoutingInput({ [field]: 'http://api.example.com/v1' }),
        );
        expect(bad.success).toBe(false);

        const empty = aiRoutingFormSchema.safeParse(buildZodRoutingInput({ [field]: '' }));
        expect(empty.success).toBe(true);

        const omitted = aiRoutingFormSchema.safeParse(buildZodRoutingInput({ [field]: undefined }));
        expect(omitted.success).toBe(true);
      }
    });

    it('[Tier 2][F12] aiRoutingFormSchema rejects >3 fallbacks on pageSpotImage and un-allowlisted fallback models', () => {
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');

      const tooMany = aiRoutingFormSchema.safeParse(
        buildZodRoutingInput(
          {
            fallbacks: {
              outline: [],
              story: [],
              cover: [],
              pageImage: [],
              pageSpotImage: [
                { provider: 'bfl', model: bflModel },
                { provider: 'recraft', model: recraftModel },
                { provider: 'alibaba', model: 'wan2.7-image' },
                { provider: 'gemini', model: 'gemini-3.1-flash-image' },
              ],
              tts: [],
              stt: [],
              skillCompile: [],
            },
          },
          [bflModel, recraftModel],
        ),
      );
      expect(tooMany.success).toBe(false);

      const unlisted = aiRoutingFormSchema.safeParse(
        buildZodRoutingInput({
          fallbacks: {
            outline: [],
            story: [],
            cover: [],
            pageImage: [],
            pageSpotImage: [{ provider: 'bfl', model: 'flux-unlisted-model' }],
            tts: [],
            stt: [],
            skillCompile: [],
          },
        }),
      );
      expect(unlisted.success).toBe(false);
    });

    it('[Tier 2][F12] aiRoutingFormSchema rejects unknown provider strings in any slot or fallback', () => {
      const badPrimary = aiRoutingFormSchema.safeParse(
        buildZodRoutingInput({ pageSpotImageProvider: 'openai' }),
      );
      expect(badPrimary.success).toBe(false);

      const badFallback = aiRoutingFormSchema.safeParse(
        buildZodRoutingInput({
          fallbacks: {
            outline: [],
            story: [],
            cover: [],
            pageImage: [],
            pageSpotImage: [{ provider: 'openai', model: 'wan2.7-image' }],
            tts: [],
            stt: [],
            skillCompile: [],
          },
        }),
      );
      expect(badFallback.success).toBe(false);
    });
  });
});
