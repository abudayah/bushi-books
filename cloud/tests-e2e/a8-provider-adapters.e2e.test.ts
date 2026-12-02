import { afterEach, describe, expect, it, vi } from 'vitest';
import { redactObject, redactText } from '../src/server/core/crypto';
import { MODEL_REGISTRY } from '../src/server/core/modelRegistry';
import {
  DEFAULT_ADMIN_EMAIL,
  activateDevice,
  binaryResponse,
  buildApiRequest,
  buildValidRoutingPayload,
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
  vi.useRealTimers();
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) fn();
  }
});

describe('F8: A8 Server Provider Adapters (via runtime.ts handleApiRequest)', () => {
  describe('Tier 1 — Contract Happy Paths & Category Partitions', () => {
    it('[Tier 1][F8] bedrock Converse REST with BEDROCK_API_KEY Bearer auth returns text and usage tokens (default region eu-central-1)', async () => {
      const harness = await createRuntimeHarness({
        env: {
          BEDROCK_API_KEY: 'bedrock-bearer-test-secret',
          AWS_BEARER_TOKEN_BEDROCK: undefined,
          AWS_ACCESS_KEY_ID: undefined,
          AWS_SECRET_ACCESS_KEY: undefined,
          BEDROCK_REGION: undefined,
          AWS_REGION: undefined,
        },
      });
      cleanups.push(harness.restoreEnv);

      const bedrockModel = pickModel('bedrock', 'text', 'global.amazon.ergo-1.0');
      const configRes = await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              { storyProvider: 'bedrock', storyModel: bedrockModel },
              [bedrockModel],
            ),
          },
        }),
      );
      expect(configRes.status).toBe(200);
      const { token } = await activateDevice(harness.handleApiRequest);

      const fetchCalls: Array<{ url: string; headers: Headers; body: string }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({
          url: String(input),
          headers: new Headers(init?.headers),
          body: String(init?.body ?? ''),
        });
        return jsonResponse({
          output: { message: { role: 'assistant', content: [{ text: 'Bedrock story output' }] } },
          usage: { inputTokens: 120, outputTokens: 45, cacheReadInputTokens: 30 },
        });
      }) as typeof fetch;

      const genRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: {
            task: 'story',
            bookId: 'book-bedrock-1',
            messages: [
              { role: 'system', content: 'Be kind.' },
              { role: 'user', content: 'Write a short tale.' },
            ],
          },
        }),
      );

      expect(genRes.status).toBe(200);
      const result = await readJson<{
        text?: string;
        model: string;
        inputTokens: number;
        outputTokens: number;
        cachedTokens: number;
      }>(genRes);
      expect(result.text).toBe('Bedrock story output');
      expect(result.model).toBe(bedrockModel);
      expect(result.inputTokens).toBe(120);
      expect(result.outputTokens).toBe(45);
      expect(result.cachedTokens).toBe(30);

      expect(fetchCalls).toHaveLength(1);
      expect(fetchCalls[0].url).toContain('bedrock-runtime.eu-central-1.amazonaws.com');
      expect(fetchCalls[0].url).toContain('/converse');
      expect(fetchCalls[0].headers.get('authorization')).toBe('Bearer bedrock-bearer-test-secret');
    });

    it('[Tier 1][F8] bedrock Converse REST with IAM credentials sends AWS4-HMAC-SHA256 SigV4 headers and honors bedrockRegion', async () => {
      const harness = await createRuntimeHarness({
        env: {
          BEDROCK_API_KEY: undefined,
          AWS_BEARER_TOKEN_BEDROCK: undefined,
          AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
          AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
          AWS_SESSION_TOKEN: 'session-token-123',
        },
      });
      cleanups.push(harness.restoreEnv);

      const bedrockModel = pickModel('bedrock', 'text', 'global.anthropic.claude-sonnet-4-5-20250929-v1:0');
      const configRes = await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              { outlineProvider: 'bedrock', outlineModel: bedrockModel, bedrockRegion: 'us-west-2' },
              [bedrockModel],
            ),
          },
        }),
      );
      expect(configRes.status).toBe(200);
      const { token } = await activateDevice(harness.handleApiRequest);

      let capturedHeaders: Headers | undefined;
      let capturedUrl = '';
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedHeaders = new Headers(init?.headers);
        return jsonResponse({
          output: { message: { role: 'assistant', content: [{ text: 'SigV4 outline' }] } },
          usage: { inputTokens: 80, outputTokens: 25, cacheReadInputTokens: 0 },
        });
      }) as typeof fetch;

      const genRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: {
            task: 'outline',
            bookId: 'book-sigv4-1',
            messages: [{ role: 'user', content: 'Outline please' }],
          },
        }),
      );

      expect(genRes.status).toBe(200);
      const body = await readJson<{ text?: string }>(genRes);
      expect(body.text).toBe('SigV4 outline');
      expect(capturedUrl).toContain('bedrock-runtime.us-west-2.amazonaws.com');
      expect(capturedHeaders?.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/\d{8}\/us-west-2\/bedrock\/aws4_request, SignedHeaders=/);
      expect(capturedHeaders?.get('x-amz-date')).toMatch(/^\d{8}T\d{6}Z$/);
      expect(capturedHeaders?.get('x-amz-content-sha256')).toMatch(/^[a-f0-9]{64}$/);
      expect(capturedHeaders?.get('x-amz-security-token')).toBe('session-token-123');
    });

    it('[Tier 1][F8] bfl sync Ready response fetches result.sample without x-key and returns data URL imageBase64 with no imageUrl', async () => {
      const harness = await createRuntimeHarness({
        env: { BFL_API_KEY: 'bfl-secret-key-123' },
      });
      cleanups.push(harness.restoreEnv);

      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const configRes = await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              { pageImageProvider: 'bfl', pageImageModel: bflModel },
              [bflModel],
            ),
          },
        }),
      );
      expect(configRes.status).toBe(200);
      const { token } = await activateDevice(harness.handleApiRequest);

      const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      const fetchCalls: Array<{ url: string; headers: Headers }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        fetchCalls.push({ url, headers });
        if (url.startsWith('https://api.eu.bfl.ai/v1/')) {
          return jsonResponse({
            id: 'bfl-job-1',
            status: 'Ready',
            result: { sample: 'https://delivery.bfl.example.com/signed-image.png?sig=abc' },
          });
        }
        if (url.startsWith('https://delivery.bfl.example.com/signed-image.png')) {
          return binaryResponse(pngBytes, 'image/png');
        }
        return jsonResponse({ error: 'unexpected url' }, 500);
      }) as typeof fetch;

      const genRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'page_image', bookId: 'book-bfl-sync', prompt: 'Desert fox', size: '1024*1024' },
        }),
      );

      expect(genRes.status).toBe(200);
      const result = await readJson<{ imageBase64?: string; imageUrl?: string; mimeType?: string }>(genRes);
      expect(result.imageBase64).toBe(`data:image/png;base64,${Buffer.from(pngBytes).toString('base64')}`);
      expect(result.mimeType).toBe('image/png');
      expect(result.imageUrl).toBeUndefined();

      expect(fetchCalls).toHaveLength(2);
      expect(fetchCalls[0].headers.get('x-key')).toBe('bfl-secret-key-123');
      expect(fetchCalls[1].headers.get('x-key')).toBeNull();
    });

    it('[Tier 1][F8] bfl async polling_url polls until Ready, forwards input_image, and converts signed image to base64', async () => {
      const harness = await createRuntimeHarness({
        env: { BFL_API_KEY: 'bfl-async-key' },
      });
      cleanups.push(harness.restoreEnv);

      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              { pageImageProvider: 'bfl', pageImageModel: bflModel },
              [bflModel],
            ),
          },
        }),
      );
      const { token } = await activateDevice(harness.handleApiRequest);

      const jpegBytes = new Uint8Array([255, 216, 255, 224, 0, 16]);
      let submitBody: Record<string, unknown> | undefined;
      let pollCount = 0;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST' && url.includes('api.eu.bfl.ai')) {
          submitBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return jsonResponse({
            id: 'bfl-job-async',
            polling_url: 'https://api.eu.bfl.ai/v1/get_result?id=bfl-job-async',
          });
        }
        if (url.includes('/get_result')) {
          pollCount += 1;
          if (pollCount === 1) {
            return jsonResponse({ id: 'bfl-job-async', status: 'Pending' });
          }
          return jsonResponse({
            id: 'bfl-job-async',
            status: 'Ready',
            result: { sample: 'https://delivery.bfl.example.com/async.jpg?token=xyz' },
          });
        }
        return binaryResponse(jpegBytes, 'image/jpeg');
      }) as typeof fetch;

      const genRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: {
            task: 'page_image',
            bookId: 'book-bfl-async',
            prompt: 'Fox in oasis',
            inputImage: 'data:image/png;base64,AQID',
          },
        }),
      );

      expect(genRes.status).toBe(200);
      const result = await readJson<{ imageBase64?: string; imageUrl?: string; mimeType?: string }>(genRes);
      expect(result.imageBase64).toBe(`data:image/jpeg;base64,${Buffer.from(jpegBytes).toString('base64')}`);
      expect(result.mimeType).toBe('image/jpeg');
      expect(result.imageUrl).toBeUndefined();
      expect(pollCount).toBe(2);
      expect(String(submitBody?.input_image ?? '')).toContain('AQID');
    });

    it('[Tier 1][F8] recraft sends Bearer auth and response_format b64_json and returns data URL base64 image', async () => {
      const harness = await createRuntimeHarness({
        env: { RECRAFT_API_KEY: 'recraft-secret-token' },
      });
      cleanups.push(harness.restoreEnv);

      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
      await harness.handleApiRequest(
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
      const { token } = await activateDevice(harness.handleApiRequest);

      let capturedUrl = '';
      let capturedHeaders: Headers | undefined;
      let capturedBody: Record<string, unknown> | undefined;
      const rawB64 = Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]).toString('base64');

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedHeaders = new Headers(init?.headers);
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse({ data: [{ b64_json: rawB64 }] });
      }) as typeof fetch;

      const genRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'spot_image', bookId: 'book-recraft-1', prompt: 'Tiny brass compass' },
        }),
      );

      expect(genRes.status).toBe(200);
      const result = await readJson<{ imageBase64?: string; imageUrl?: string; mimeType?: string }>(genRes);
      expect(capturedUrl).toBe('https://external.api.recraft.ai/v1/images/generations');
      expect(capturedHeaders?.get('authorization')).toBe('Bearer recraft-secret-token');
      expect(capturedBody?.response_format).toBe('b64_json');
      expect(result.imageBase64).toContain(rawB64);
      expect(result.imageBase64).toMatch(/^data:image\//);
      expect(result.mimeType).toBeTruthy();
      expect(result.imageUrl).toBeUndefined();
    });

    it('[Tier 1][F8] inworld TTS sends Basic auth and timestampType WORD and returns audioBase64, audio/mpeg, and wordTimestamps', async () => {
      const harness = await createRuntimeHarness({
        env: { INWORLD_API_KEY: 'dXNlcjpzZWNyZXQ=' },
      });
      cleanups.push(harness.restoreEnv);

      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');
      await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              { ttsProvider: 'inworld', ttsModel: inworldModel },
              [inworldModel],
            ),
          },
        }),
      );
      const { token } = await activateDevice(harness.handleApiRequest);

      let capturedUrl = '';
      let capturedHeaders: Headers | undefined;
      let capturedBody: Record<string, unknown> | undefined;
      const mp3B64 = Buffer.from([73, 68, 51, 3, 0, 0]).toString('base64');

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrl = String(input);
        capturedHeaders = new Headers(init?.headers);
        capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse({
          audioContent: mp3B64,
          timestampInfo: {
            wordAlignment: {
              words: ['Hello', 'Bushi'],
              wordStartTimeSeconds: [0.0, 0.45],
              wordEndTimeSeconds: [0.4, 0.9],
            },
          },
        });
      }) as typeof fetch;

      const genRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'tts', bookId: 'book-inworld-1', text: 'Hello Bushi', voice: 'Dennis' },
        }),
      );

      expect(genRes.status).toBe(200);
      const result = await readJson<{
        audioBase64?: string;
        mimeType?: string;
        wordTimestamps?: Array<{ word: string; startSeconds?: number; start?: number }>;
      }>(genRes);
      expect(capturedUrl).toBe('https://api.inworld.ai/tts/v1/voice');
      expect(capturedHeaders?.get('authorization')).toMatch(/^Basic /);
      expect(capturedBody?.timestampType).toBe('WORD');
      expect(result.audioBase64).toBe(mp3B64);
      expect(result.mimeType).toBe('audio/mpeg');
      expect(Array.isArray(result.wordTimestamps)).toBe(true);
      expect(result.wordTimestamps?.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('Tier 2 — Boundary Values, Error Handling & Secret Redaction', () => {
    it('[Tier 2][F8] missing provider credentials fail closed with zero upstream fetch calls', async () => {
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

      const bedrockModel = pickModel('bedrock', 'text', 'global.amazon.ergo-1.0');
      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      const recraftModel = pickModel('recraft', 'image', 'recraftv4');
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
      const { token } = await activateDevice(harness.handleApiRequest);

      let fetchCount = 0;
      globalThis.fetch = (async () => {
        fetchCount += 1;
        return jsonResponse({});
      }) as typeof fetch;

      for (const payload of [
        { task: 'story', bookId: 'b1', messages: [{ role: 'user', content: 'hi' }] },
        { task: 'page_image', bookId: 'b1', prompt: 'hi' },
        { task: 'spot_image', bookId: 'b1', prompt: 'hi' },
        { task: 'tts', bookId: 'b1', text: 'hi' },
      ]) {
        const res = await harness.handleApiRequest(
          buildApiRequest('/generate', { method: 'POST', token, body: payload }),
        );
        expect(res.status).toBe(502);
      }
      expect(fetchCount).toBe(0);
    });

    it('[Tier 2][F8] bfl moderation status fails non-retryably without triggering fallback', async () => {
      const harness = await createRuntimeHarness({
        env: { BFL_API_KEY: 'bfl-key', RECRAFT_API_KEY: 'recraft-key' },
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
      const { token } = await activateDevice(harness.handleApiRequest);

      const urlsCalled: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        urlsCalled.push(url);
        return jsonResponse({ id: 'bfl-mod-1', status: 'Request Moderated' });
      }) as typeof fetch;

      const genRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'spot_image', bookId: 'book-mod-1', prompt: 'Blocked' },
        }),
      );

      expect(genRes.status).toBe(502);
      expect(urlsCalled.some((u) => u.includes('recraft.ai'))).toBe(false);
    });

    it('[Tier 2][F8] bfl signed image download failure and polling timeout fail cleanly without returning an expiring imageUrl', async () => {
      const harness = await createRuntimeHarness({
        env: { BFL_API_KEY: 'bfl-key' },
      });
      cleanups.push(harness.restoreEnv);

      const bflModel = pickModel('bfl', 'image', 'flux-2-klein-4b');
      await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              { pageImageProvider: 'bfl', pageImageModel: bflModel },
              [bflModel],
            ),
          },
        }),
      );
      const { token } = await activateDevice(harness.handleApiRequest);

      // 1. Signed sample download returns 403
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('api.eu.bfl.ai')) {
          return jsonResponse({
            id: 'bfl-dl-fail',
            status: 'Ready',
            result: { sample: 'https://delivery.bfl.example.com/expired.png' },
          });
        }
        return new Response('Forbidden', { status: 403 });
      }) as typeof fetch;

      const downloadFailRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'page_image', bookId: 'book-dl-fail', prompt: 'Moon' },
        }),
      );
      expect(downloadFailRes.status).toBe(502);
      const dlBody = await readJson<Record<string, unknown>>(downloadFailRes);
      expect(dlBody.imageUrl).toBeUndefined();

      // 2. Polling timeout (never reaches Ready)
      vi.useFakeTimers();
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST' && url.includes('api.eu.bfl.ai')) {
          return jsonResponse({
            id: 'bfl-timeout-job',
            polling_url: 'https://api.eu.bfl.ai/v1/get_result?id=bfl-timeout-job',
          });
        }
        return jsonResponse({ id: 'bfl-timeout-job', status: 'Pending' });
      }) as typeof fetch;

      let settled = false;
      const timeoutPromise = harness
        .handleApiRequest(
          buildApiRequest('/generate', {
            method: 'POST',
            token,
            body: { task: 'page_image', bookId: 'book-poll-timeout', prompt: 'Stars' },
          }),
        )
        .finally(() => {
          settled = true;
        });

      for (let i = 0; i < 40 && !settled; i += 1) {
        await vi.advanceTimersByTimeAsync(2000);
      }

      const timeoutRes = await timeoutPromise;
      expect(timeoutRes.status).toBe(502);
      const toBody = await readJson<Record<string, unknown>>(timeoutRes);
      expect(toBody.imageUrl).toBeUndefined();
    });

    it('[Tier 2][F8] inworld enforces <=2000 char text handling and maps non-Inworld preset voices to a valid Inworld voice', async () => {
      const harness = await createRuntimeHarness({
        env: { INWORLD_API_KEY: 'dXNlcjpzZWNyZXQ=' },
      });
      cleanups.push(harness.restoreEnv);

      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');
      await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              { ttsProvider: 'inworld', ttsModel: inworldModel },
              [inworldModel],
            ),
          },
        }),
      );
      const { token } = await activateDevice(harness.handleApiRequest);

      const bodies: Array<Record<string, unknown>> = [];
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({ audioContent: 'AAAA' });
      }) as typeof fetch;

      const longText = 'A'.repeat(2600);
      const res = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'tts', bookId: 'book-inworld-limit', text: longText, voice: 'Cherry' },
        }),
      );

      expect(res.status).toBe(200);
      expect(bodies.length).toBeGreaterThanOrEqual(1);
      for (const payload of bodies) {
        expect(String(payload.text ?? '').length).toBeLessThanOrEqual(2000);
        expect(payload.voiceId).not.toBe('Cherry');
        expect(payload.voice).not.toBe('Cherry');
      }
    });

    it('[Tier 2][F8] crypto redaction scrubs AKIA, ASIA, Basic, and Bearer tokens in redactText/redactObject and /admin/export', async () => {
      const sample =
        'Auth failed: AKIAIOSFODNN7EXAMPLE ASIAIOSFODNN7EXAMPLE Basic dXNlcjpzZWNyZXQ= Bearer secret_tok_123';
      const scrubbed = redactText(sample);
      expect(scrubbed).not.toContain('AKIAIOSFODNN7EXAMPLE');
      expect(scrubbed).not.toContain('ASIAIOSFODNN7EXAMPLE');
      expect(scrubbed).not.toContain('dXNlcjpzZWNyZXQ=');
      expect(scrubbed).not.toContain('secret_tok_123');

      const objScrubbed = redactObject({ note: sample }) as { note: string };
      expect(objScrubbed.note).not.toContain('AKIAIOSFODNN7EXAMPLE');
      expect(objScrubbed.note).not.toContain('dXNlcjpzZWNyZXQ=');

      const harness = await createRuntimeHarness({
        env: { INWORLD_API_KEY: 'dXNlcjpzZWNyZXQ=' },
      });
      cleanups.push(harness.restoreEnv);

      const inworldModel = pickModel('inworld', 'tts', 'inworld-tts-1');
      await harness.handleApiRequest(
        buildApiRequest('/admin/config', {
          method: 'PUT',
          adminEmail: DEFAULT_ADMIN_EMAIL,
          body: {
            routing: buildValidRoutingPayload(
              { ttsProvider: 'inworld', ttsModel: inworldModel },
              [inworldModel],
            ),
          },
        }),
      );
      const { token } = await activateDevice(harness.handleApiRequest);

      globalThis.fetch = (async () =>
        jsonResponse({ error: { message: sample } }, 401)) as typeof fetch;

      const genRes = await harness.handleApiRequest(
        buildApiRequest('/generate', {
          method: 'POST',
          token,
          body: { task: 'tts', bookId: 'book-redact-1', text: 'Hello' },
        }),
      );
      expect(genRes.status).toBe(502);

      const exportRes = await harness.handleApiRequest(
        buildApiRequest('/admin/export', {
          method: 'GET',
          adminEmail: DEFAULT_ADMIN_EMAIL,
        }),
      );
      expect(exportRes.status).toBe(200);
      const exportText = await exportRes.text();
      expect(exportText).not.toContain('AKIAIOSFODNN7EXAMPLE');
      expect(exportText).not.toContain('ASIAIOSFODNN7EXAMPLE');
      expect(exportText).not.toContain('dXNlcjpzZWNyZXQ=');
      expect(exportText).not.toContain('secret_tok_123');
    });
  });
});
