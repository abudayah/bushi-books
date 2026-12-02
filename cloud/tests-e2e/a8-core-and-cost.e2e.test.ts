import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL_PRICING,
  estimateCallCostUsd,
  summarizeAnalytics,
} from '../src/server/core/cost';
import {
  MODEL_REGISTRY,
  isModelCompatibleForSlot,
  modelsForSlot,
} from '../src/server/core/modelRegistry';
import {
  DEFAULT_ADMIN_EMAIL,
  activateDevice,
  buildApiRequest,
  buildValidRoutingPayload,
  createDispatcherHarness,
  readJson,
} from './helpers/cloudHarness';

type RegistryEntry = {
  provider: string;
  model: string;
  capabilities: readonly string[];
  pricing?: Record<string, number>;
};

const compat = isModelCompatibleForSlot as unknown as (
  provider: string,
  model: string,
  slot: string,
) => boolean;

const slotModels = modelsForSlot as unknown as (
  provider: string,
  slot: string,
  allowedModels: readonly string[],
) => string[];

const estimateCost = estimateCallCostUsd as unknown as (
  input: Record<string, unknown>,
  customPricing?: Record<string, Record<string, number>>,
) => number;

const summarize = summarizeAnalytics as unknown as (
  usage: readonly Record<string, unknown>[],
  events: readonly Record<string, unknown>[],
  now: Date,
  customPricing?: Record<string, Record<string, number>>,
) => {
  costSummary: {
    totalUsdAllTime: number;
    uniqueBooks: number;
    avgUsdPerBook: number;
    byTask: { text: number; image: number; tts: number; stt: number };
    byModel: Array<{ model: string; provider: string; calls: number; totalUsd: number }>;
  };
};

function registryEntries(): readonly RegistryEntry[] {
  return MODEL_REGISTRY as unknown as readonly RegistryEntry[];
}

function pickModel(provider: string, capability: string, fallback: string): string {
  const match = registryEntries().find(
    (entry) => entry.provider === provider && entry.capabilities.includes(capability),
  );
  return match?.model ?? fallback;
}

describe('F6: A8 Core Types & Routing Shape', () => {
  describe('Tier 1 — Contract Happy Paths & Category Partitions', () => {
    it('[Tier 1][F6] GET /config returns normalized ServerConfig including pageSpotImageProvider and pageSpotImageModel', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const res = await dispatch(buildApiRequest('/config', { method: 'GET', token }));
      expect(res.status).toBe(200);
      const body = await readJson<{ config: { routing: Record<string, unknown> } }>(res);
      expect(typeof body.config.routing.pageSpotImageProvider).toBe('string');
      expect(String(body.config.routing.pageSpotImageProvider).length).toBeGreaterThan(0);
      expect(typeof body.config.routing.pageSpotImageModel).toBe('string');
      expect(String(body.config.routing.pageSpotImageModel).length).toBeGreaterThan(0);
    });

    it('[Tier 1][F6] PUT /admin/config accepts all 6 AiProvider values across valid capability slots', async () => {
      const { dispatch } = createDispatcherHarness();
      const bedrockModel = pickModel('bedrock', 'text', 'global.amazon.ergo-1.0');
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');

      const routing = buildValidRoutingPayload(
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
          sttProvider: 'gemini',
          sttModel: 'gemini-3.8-flash',
          skillCompileProvider: 'alibaba',
          skillCompileModel: 'qwen3.8-flash',
        },
        [bedrockModel, bflModel, recraftModel, inworldModel],
      );

      const res = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { routing },
        }),
      );
      expect(res.status).toBe(200);
      const saved = await readJson<{ config: { routing: Record<string, unknown> } }>(res);
      expect(saved.config.routing.outlineProvider).toBe('bedrock');
      expect(saved.config.routing.coverProvider).toBe('bfl');
      expect(saved.config.routing.pageSpotImageProvider).toBe('recraft');
      expect(saved.config.routing.ttsProvider).toBe('inworld');
    });

    it('[Tier 1][F6] PUT /admin/config accepts pageSpotImage in primary routing and fallbacks.pageSpotImage', async () => {
      const { dispatch } = createDispatcherHarness();
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const routing = buildValidRoutingPayload(
        {
          pageSpotImageProvider: 'recraft',
          pageSpotImageModel: recraftModel,
          fallbacks: {
            outline: [],
            story: [],
            cover: [],
            pageImage: [],
            pageSpotImage: [
              { provider: 'bfl', model: bflModel },
              { provider: 'alibaba', model: 'wan2.7-image' },
            ],
            tts: [],
            stt: [],
            skillCompile: [],
          },
        },
        [recraftModel, bflModel],
      );

      const res = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { routing },
        }),
      );
      expect(res.status).toBe(200);
      const body = await readJson<{
        config: { routing: { pageSpotImageProvider: string; fallbacks?: Record<string, unknown[]> } };
      }>(res);
      expect(body.config.routing.pageSpotImageProvider).toBe('recraft');
      expect(body.config.routing.fallbacks?.pageSpotImage).toEqual([
        { provider: 'bfl', model: bflModel },
        { provider: 'alibaba', model: 'wan2.7-image' },
      ]);
    });

    it('[Tier 1][F6] POST /generate accepts task spot_image and returns 200', async () => {
      const { dispatch, calls } = createDispatcherHarness({
        providerBehavior: (req, candidate) => ({
          model: candidate?.model ?? 'wan2.7-image',
          imageBase64: 'data:image/png;base64,iVBORw0KGgo=',
          mimeType: 'image/png',
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
        }),
      });
      const { token } = await activateDevice(dispatch);

      const res = await dispatch(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: {
            task: 'spot_image',
            bookId: 'book-spot-1',
            prompt: 'Watercolor lantern spot vignette',
          },
        }),
      );
      expect(res.status).toBe(200);
      const body = await readJson<{ imageBase64?: string }>(res);
      expect(body.imageBase64).toContain('base64');
      expect(calls[0]?.task).toBe('spot_image');
    });

    it('[Tier 1][F6] PUT /admin/config persists optional provider endpoints and bedrockRegion', async () => {
      const { dispatch } = createDispatcherHarness();
      const routing = buildValidRoutingPayload({
        bedrockRegion: 'us-east-1',
        bflBaseUrl: 'https://api.us1.bfl.ai/v1',
        recraftBaseUrl: 'https://external.api.recraft.ai/v1',
        inworldBaseUrl: 'https://api.inworld.ai',
      });

      const res = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { routing },
        }),
      );
      expect(res.status).toBe(200);
      const saved = await readJson<{ config: { routing: Record<string, unknown> } }>(res);
      expect(saved.config.routing.bedrockRegion).toBe('us-east-1');
      expect(saved.config.routing.bflBaseUrl).toBe('https://api.us1.bfl.ai/v1');
      expect(saved.config.routing.recraftBaseUrl).toBe('https://external.api.recraft.ai/v1');
      expect(saved.config.routing.inworldBaseUrl).toBe('https://api.inworld.ai');
    });
  });

  describe('Tier 2 — Boundary Values, Negative & Validation Edge Cases', () => {
    it('[Tier 2][F6] PUT /admin/config rejects unknown provider names', async () => {
      const { dispatch } = createDispatcherHarness();
      const routing = buildValidRoutingPayload({ outlineProvider: 'openai' });

      const res = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { routing },
        }),
      );
      expect(res.status).toBe(400);
    });

    it('[Tier 2][F6] PUT /admin/config rejects unknown slot keys in routing.fallbacks', async () => {
      const { dispatch } = createDispatcherHarness();
      const routing = buildValidRoutingPayload({
        fallbacks: {
          video: [{ provider: 'alibaba', model: 'wan2.7-image' }],
        },
      });

      const res = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { routing },
        }),
      );
      expect(res.status).toBe(400);
    });

    it('[Tier 2][F6] POST /generate rejects unknown task names such as spot_video', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const res = await dispatch(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'spot_video', bookId: 'b1', prompt: 'test' },
        }),
      );
      expect(res.status).toBe(400);
      const body = await readJson<{ error: { code: string } }>(res);
      expect(body.error.code).toBe('invalid_task');
    });

    it('[Tier 2][F6] PUT /admin/config rejects non-https bflBaseUrl, recraftBaseUrl, and inworldBaseUrl', async () => {
      const { dispatch } = createDispatcherHarness();
      for (const field of ['bflBaseUrl', 'recraftBaseUrl', 'inworldBaseUrl']) {
        const resHttp = await dispatch(
          buildApiRequest('/admin/config', {
            method: 'PUT',
            adminEmail: DEFAULT_ADMIN_EMAIL,
            body: { routing: buildValidRoutingPayload({ [field]: 'http://insecure.example.com/v1' }) },
          }),
        );
        expect(resHttp.status).toBe(400);

        const resBad = await dispatch(
          buildApiRequest('/admin/config', {
            method: 'PUT',
            adminEmail: DEFAULT_ADMIN_EMAIL,
            body: { routing: buildValidRoutingPayload({ [field]: 'not-a-url' }) },
          }),
        );
        expect(resBad.status).toBe(400);
      }
    });

    it('[Tier 2][F6] PUT /admin/config rejects empty or whitespace-only bedrockRegion when provided', async () => {
      const { dispatch } = createDispatcherHarness();
      const res = await dispatch(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: { routing: buildValidRoutingPayload({ bedrockRegion: '   ' }) },
        }),
      );
      expect(res.status).toBe(400);
    });
  });
});

describe('F7: A8 Model Registry, Cost & Analytics', () => {
  describe('Tier 1 — Contract Happy Paths & Category Partitions', () => {
    it('[Tier 1][F7] MODEL_REGISTRY exposes at least one cataloged model per new provider with pricing attached', () => {
      const entries = registryEntries();
      const bedrock = entries.find((e) => e.provider === 'bedrock' && e.capabilities.includes('text'));
      const bfl = entries.find((e) => e.provider === 'bfl' && e.capabilities.includes('image'));
      const recraft = entries.find((e) => e.provider === 'recraft' && e.capabilities.includes('image'));
      const inworld = entries.find((e) => e.provider === 'inworld' && e.capabilities.includes('tts'));

      expect(bedrock).toBeDefined();
      expect(bfl).toBeDefined();
      expect(recraft).toBeDefined();
      expect(inworld).toBeDefined();
      expect(bedrock?.pricing).toBeDefined();
      expect(bfl?.pricing).toBeDefined();
      expect(recraft?.pricing).toBeDefined();
      expect(inworld?.pricing).toBeDefined();
    });

    it('[Tier 1][F7] isModelCompatibleForSlot and modelsForSlot allow image models on pageSpotImage and reject text/tts models', () => {
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
      const bedrockModel = pickModel('bedrock', 'text', 'global.amazon.ergo-1.0');
      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');
      const allowed = ['wan2.7-image', 'gemini-3.1-flash-image', bflModel, recraftModel, bedrockModel, inworldModel];

      expect(compat('alibaba', 'wan2.7-image', 'pageSpotImage')).toBe(true);
      expect(compat('gemini', 'gemini-3.1-flash-image', 'pageSpotImage')).toBe(true);
      expect(compat('bfl', bflModel, 'pageSpotImage')).toBe(true);
      expect(compat('recraft', recraftModel, 'pageSpotImage')).toBe(true);

      expect(compat('bedrock', bedrockModel, 'pageSpotImage')).toBe(false);
      expect(compat('inworld', inworldModel, 'pageSpotImage')).toBe(false);
      expect(compat('alibaba', 'qwen4-max', 'pageSpotImage')).toBe(false);

      expect(slotModels('bfl', 'pageSpotImage', allowed)).toContain(bflModel);
      expect(slotModels('recraft', 'pageSpotImage', allowed)).toContain(recraftModel);
      expect(slotModels('bedrock', 'pageSpotImage', allowed)).toEqual([]);
    });

    it('[Tier 1][F7] custom admin models allowlisted with provider prefixes pass compatibility checks', () => {
      expect(compat('bedrock', 'global.anthropic.claude-custom-v1', 'story')).toBe(true);
      expect(compat('bedrock', 'anthropic.claude-custom-v1', 'outline')).toBe(true);
      expect(compat('bedrock', 'amazon.nova-custom-v1', 'story')).toBe(true);
      expect(compat('bfl', 'flux-custom-pro', 'pageImage')).toBe(true);
      expect(compat('recraft', 'recraft-custom-v5', 'pageSpotImage')).toBe(true);
      expect(compat('inworld', 'inworld-tts-custom', 'tts')).toBe(true);
    });

    it('[Tier 1][F7] estimateCallCostUsd computes token+cached cost for Bedrock, per-image(+ref) for BFL/Recraft, and per-char for Inworld', () => {
      const bedrockModel = pickModel('bedrock', 'text', '');
      const bflModel = pickModel('bfl', 'image', '');
      const recraftModel = pickModel('recraft', 'image', '');
      const inworldModel = pickModel('inworld', 'tts', '');

      expect(bedrockModel).not.toBe('');
      expect(bflModel).not.toBe('');
      expect(recraftModel).not.toBe('');
      expect(inworldModel).not.toBe('');

      const bedrockCost = estimateCost({
        model: bedrockModel,
        inputTokens: 100_000,
        cachedTokens: 40_000,
        outputTokens: 20_000,
      });
      expect(bedrockCost).toBeGreaterThan(0);

      const bflNoRef = estimateCost({ model: bflModel, imageCount: 1, refImageCount: 0 });
      const bflWithRef = estimateCost({ model: bflModel, imageCount: 1, refImageCount: 1 });
      expect(bflNoRef).toBeGreaterThan(0);
      expect(bflWithRef).toBeGreaterThanOrEqual(bflNoRef);

      const recraftCost = estimateCost({ model: recraftModel, imageCount: 2 });
      expect(recraftCost).toBeGreaterThan(0);

      const inworldCost = estimateCost({ model: inworldModel, charCount: 2000 });
      expect(inworldCost).toBeGreaterThan(0);
    });

    it('[Tier 1][F7] summarizeAnalytics groups spot_image usage under byTask.image and includes it in avgUsdPerBook and byModel', () => {
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
      const now = new Date('2026-12-02T12:00:00.000Z');
      const summary = summarize(
        [
          {
            usageId: 'u-spot-1',
            installationId: 'inst-1',
            utcDate: '2026-12-02',
            task: 'spot_image',
            bookId: 'book-spot',
            provider: 'recraft',
            model: recraftModel,
            status: 'ok',
            durationMs: 450,
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            imageCount: 1,
            estimatedCostUsd: 0.04,
            createdAt: '2026-12-02T11:00:00.000Z',
          },
          {
            usageId: 'u-story-1',
            installationId: 'inst-1',
            utcDate: '2026-12-02',
            task: 'story',
            bookId: 'book-spot',
            provider: 'alibaba',
            model: 'qwen4-max',
            status: 'ok',
            durationMs: 800,
            inputTokens: 1000,
            outputTokens: 500,
            cachedTokens: 0,
            estimatedCostUsd: 0.06,
            createdAt: '2026-12-02T11:00:05.000Z',
          },
        ],
        [],
        now,
      );

      expect(summary.costSummary.byTask.image).toBe(0.04);
      expect(summary.costSummary.byTask.text).toBe(0.06);
      expect(summary.costSummary.uniqueBooks).toBe(1);
      expect(summary.costSummary.avgUsdPerBook).toBe(0.1);
      expect(summary.costSummary.byModel.find((m) => m.model === recraftModel)?.totalUsd).toBe(0.04);
    });
  });

  describe('Tier 2 — Boundary Values, Negative & Isolation Edge Cases', () => {
    it('[Tier 2][F7] custom model prefix isolation rejects cross-provider custom model IDs', () => {
      expect(compat('bfl', 'gemini-custom-image', 'pageImage')).toBe(false);
      expect(compat('bedrock', 'gemini-custom-text', 'story')).toBe(false);
      expect(compat('alibaba', 'flux-custom-model', 'cover')).toBe(false);
      expect(compat('gemini', 'flux-custom-model', 'pageImage')).toBe(false);
      expect(compat('bfl', 'recraft-custom-v4', 'pageSpotImage')).toBe(false);
      expect(compat('recraft', 'flux-custom-v2', 'pageSpotImage')).toBe(false);
    });

    it('[Tier 2][F7] estimateCallCostUsd returns 0 for unknown models and negative counts, and clamps cachedTokens <= inputTokens', () => {
      expect(estimateCost({ model: 'unknown-model-xyz', inputTokens: 1000, outputTokens: 500 })).toBe(0);
      expect(
        estimateCost({
          model: 'qwen4-max',
          inputTokens: -500,
          outputTokens: -200,
          cachedTokens: -100,
        }),
      ).toBe(0);
      const clamped = estimateCost({
        model: 'qwen4-max',
        inputTokens: 1_000_000,
        cachedTokens: 5_000_000,
        outputTokens: 0,
      });
      // Should be clamped to 1_000_000 cached tokens ($0.30), never negative uncached tokens
      expect(clamped).toBe(DEFAULT_MODEL_PRICING['qwen4-max'].cachedInputPerMillionUsd);
    });

    it('[Tier 2][F7] customPricing override supersedes DEFAULT_MODEL_PRICING for new provider models', () => {
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const customCost = estimateCost(
        { model: bflModel, imageCount: 2, refImageCount: 1 },
        { [bflModel]: { perImageUsd: 0.25, perRefImageUsd: 0.1 } },
      );
      expect(customCost).toBe(0.6);
    });

    it('[Tier 2][F7] summarizeAnalytics computes spot_image cost from pricing when estimatedCostUsd is omitted and includes failed routeAttempts', () => {
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
      const now = new Date('2026-12-02T12:00:00.000Z');
      const summary = summarize(
        [
          {
            usageId: 'u-spot-fallback',
            installationId: 'inst-1',
            utcDate: '2026-12-02',
            task: 'spot_image',
            bookId: 'book-2',
            provider: 'recraft',
            model: recraftModel,
            status: 'ok',
            durationMs: 900,
            inputTokens: 0,
            outputTokens: 0,
            cachedTokens: 0,
            imageCount: 1,
            routeAttempts: [
              {
                provider: 'bfl',
                model: bflModel,
                outcome: 'error',
                durationMs: 400,
                estimatedCostUsd: 0.015,
              },
              {
                provider: 'recraft',
                model: recraftModel,
                outcome: 'ok',
                durationMs: 500,
              },
            ],
            createdAt: '2026-12-02T10:00:00.000Z',
          },
        ],
        [],
        now,
        { [recraftModel]: { perImageUsd: 0.02 } },
      );

      expect(summary.costSummary.byTask.image).toBe(0.035);
    });

    it('[Tier 2][F7] isModelCompatibleForSlot rejects cataloged inworld TTS model on stt, cover, pageSpotImage, and story', () => {
      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');
      expect(compat('inworld', inworldModel, 'tts')).toBe(true);
      expect(compat('inworld', inworldModel, 'stt')).toBe(false);
      expect(compat('inworld', inworldModel, 'cover')).toBe(false);
      expect(compat('inworld', inworldModel, 'pageSpotImage')).toBe(false);
      expect(compat('inworld', inworldModel, 'story')).toBe(false);
    });
  });
});
