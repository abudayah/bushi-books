import { afterEach, describe, expect, it } from 'vitest';
import { estimateCallCostUsd, summarizeAnalytics } from '../src/server/core/cost';
import { redactText } from '../src/server/core/crypto';
import { defaultServerConfig } from '../src/server/core/defaults';
import { isModelCompatibleForSlot, modelsForSlot } from '../src/server/core/modelRegistry';
import {
  AlibabaProviderClient,
  BedrockProviderClient,
  BflProviderClient,
  GeminiProviderClient,
  buildGeminiThinkingConfig,
  InworldTtsProviderClient,
  ProviderError,
  RecraftProviderClient,
  RoutedProviderClient,
  getProviderCredentialStatus,
  testProviderConnection,
} from '../src/server/core/provider';

const originalFetch = globalThis.fetch;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('BedrockProviderClient', () => {
  it('authenticates with Bearer token, merges consecutive turns, and parses Converse usage', async () => {
    const routing = defaultServerConfig().routing;
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse(
        {
          output: { message: { content: [{ text: 'Once ' }, { text: 'upon a time' }] } },
          usage: { inputTokens: 120, outputTokens: 45, cacheReadInputTokens: 30 },
        },
        200,
        { 'x-amzn-requestid': 'req-bedrock-1' },
      );
    }) as typeof fetch;

    const client = new BedrockProviderClient({ bearerToken: 'ABSK_test_bearer_token_1234567890' });
    const result = await client.execute(
      {
        task: 'story',
        messages: [
          { role: 'system', content: 'Be kind.' },
          { role: 'user', content: 'Part 1' },
          { role: 'user', content: 'Part 2' },
          { role: 'assistant', content: 'Draft' },
        ],
      },
      routing,
      { provider: 'bedrock', model: 'global.anthropic.claude-sonnet-4-5-20250929-v1:0' },
    );

    expect(capturedUrl).toBe(
      'https://bedrock-runtime.eu-central-1.amazonaws.com/model/global.anthropic.claude-sonnet-4-5-20250929-v1%3A0/converse',
    );
    expect(capturedHeaders.authorization).toBe('Bearer ABSK_test_bearer_token_1234567890');
    expect(capturedBody.system).toEqual([{ text: 'Be kind.' }]);
    expect(capturedBody.messages).toEqual([
      { role: 'user', content: [{ text: 'Part 1' }, { text: 'Part 2' }] },
      { role: 'assistant', content: [{ text: 'Draft' }] },
    ]);
    expect(result).toEqual({
      model: 'global.anthropic.claude-sonnet-4-5-20250929-v1:0',
      providerRequestId: 'req-bedrock-1',
      inputTokens: 150,
      outputTokens: 45,
      cachedTokens: 30,
      text: 'Once upon a time',
    });
  });

  it('signs requests with SigV4 (double-encoded CanonicalURI) and respects bedrockRegion', async () => {
    const routing = { ...defaultServerConfig().routing, bedrockRegion: 'us-east-1' };
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      return jsonResponse({
        output: { message: { content: [{ text: 'Hello from SigV4' }] } },
        usage: { inputTokens: 10, outputTokens: 5 },
      });
    }) as typeof fetch;

    const client = new BedrockProviderClient({
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      sessionToken: 'session-tok-1',
    });
    const result = await client.execute(
      { task: 'outline', messages: [{ role: 'user', content: 'hi' }] },
      routing,
      { provider: 'bedrock', model: 'global.amazon.ergo-1.0' },
    );

    expect(capturedUrl).toBe(
      'https://bedrock-runtime.us-east-1.amazonaws.com/model/global.amazon.ergo-1.0/converse',
    );
    expect(capturedHeaders['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);
    expect(capturedHeaders['x-amz-content-sha256']).toMatch(/^[a-f0-9]{64}$/);
    expect(capturedHeaders['x-amz-security-token']).toBe('session-tok-1');
    expect(capturedHeaders.authorization).toContain(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/',
    );
    expect(capturedHeaders.authorization).toContain('/us-east-1/bedrock/aws4_request');
    expect(capturedHeaders.authorization).toContain(
      'SignedHeaders=host;x-amz-content-sha256;x-amz-date;x-amz-security-token',
    );
    expect(result.text).toBe('Hello from SigV4');
  });

  it('classifies HTTP 400/401/403 as non-retryable, 429/503 as retryable, and redacts secrets', async () => {
    const routing = defaultServerConfig().routing;
    const client = new BedrockProviderClient({ bearerToken: 'ABSK_secret_1234567890abcdef' });

    globalThis.fetch = (async () =>
      jsonResponse(
        { message: 'Denied for AKIAIOSFODNN7EXAMPLE and ABSK_secret_1234567890abcdef' },
        403,
      )) as typeof fetch;

    await expect(
      client.execute(
        { task: 'story', messages: [{ role: 'user', content: 'hi' }] },
        routing,
        { provider: 'bedrock', model: 'global.amazon.ergo-1.0' },
      ),
    ).rejects.toMatchObject({ status: 403, retryable: false });

    try {
      await client.execute(
        { task: 'story', messages: [{ role: 'user', content: 'hi' }] },
        routing,
        { provider: 'bedrock', model: 'global.amazon.ergo-1.0' },
      );
    } catch (err) {
      expect(err).toBeInstanceOf(ProviderError);
      expect((err as Error).message).not.toContain('AKIAIOSFODNN7EXAMPLE');
      expect((err as Error).message).not.toContain('ABSK_secret_1234567890abcdef');
    }

    globalThis.fetch = (async () => jsonResponse({ message: 'Throttled' }, 429)) as typeof fetch;
    await expect(
      client.execute(
        { task: 'story', messages: [{ role: 'user', content: 'hi' }] },
        routing,
        { provider: 'bedrock', model: 'global.amazon.ergo-1.0' },
      ),
    ).rejects.toMatchObject({ status: 429, retryable: true });
  });
});

describe('BflProviderClient', () => {
  it('handles sync Ready responses, immediately fetches sample without x-key, and omits imageUrl', async () => {
    const routing = defaultServerConfig().routing;
    const requests: Array<{ url: string; headers: Record<string, string>; body?: Record<string, unknown> }> = [];
    const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      requests.push({
        url,
        headers,
        ...(init?.body ? { body: JSON.parse(String(init.body)) as Record<string, unknown> } : {}),
      });
      if (url.startsWith('https://api.eu.bfl.ai/v1/')) {
        return jsonResponse({
          id: 'bfl-task-1',
          status: 'Ready',
          result: { sample: 'https://delivery.bfl.ai/signed-sample.jpg' },
        });
      }
      return new Response(jpegBytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }) as typeof fetch;

    const client = new BflProviderClient('bfl-key-123');
    const result = await client.execute(
      { task: 'cover', prompt: 'Desert stars', negativePrompt: 'text', size: '1024*1536' },
      routing,
      { provider: 'bfl', model: 'flux-2-pro' },
    );

    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe('https://api.eu.bfl.ai/v1/flux-2-pro');
    expect(requests[0].headers['x-key']).toBe('bfl-key-123');
    expect(requests[0].body).toMatchObject({
      prompt: 'Desert stars\n\nAvoid: text',
      width: 1024,
      height: 1536,
      output_format: 'jpeg',
    });
    expect(requests[1].url).toBe('https://delivery.bfl.ai/signed-sample.jpg');
    expect(requests[1].headers['x-key']).toBeUndefined();
    expect(result.imageUrl).toBeUndefined();
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.imageBase64).toBe(`data:image/jpeg;base64,${Buffer.from(jpegBytes).toString('base64')}`);
    expect(result.providerRequestId).toBe('bfl-task-1');
  });

  it('polls async jobs, forwards input_image for spot_image, and handles moderation/timeouts', async () => {
    const routing = defaultServerConfig().routing;
    let pollCount = 0;
    let capturedPostBody: Record<string, unknown> = {};

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/flux-2-klein-4b')) {
        capturedPostBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({ id: 'job-2', polling_url: 'https://api.eu.bfl.ai/v1/get_result?id=job-2' });
      }
      if (url.includes('/get_result?id=job-2')) {
        pollCount += 1;
        if (pollCount === 1) return jsonResponse({ status: 'Pending' });
        return jsonResponse({ status: 'Ready', result: { sample: 'https://delivery.bfl.ai/spot.png' } });
      }
      return new Response(Uint8Array.from([137, 80, 78, 71]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      });
    }) as typeof fetch;

    const client = new BflProviderClient('bfl-key', { pollIntervalMs: 0, maxPollWaitMs: 500 });
    const result = await client.execute(
      {
        task: 'spot_image',
        prompt: 'A brass astrolabe',
        inputImage: 'data:image/png;base64,AAAA',
      },
      routing,
      { provider: 'bfl', model: 'flux-2-klein-4b' },
    );

    expect(capturedPostBody.input_image).toBe('data:image/png;base64,AAAA');
    expect(pollCount).toBe(2);
    expect(result.imageBase64).toMatch(/^data:image\/png;base64,/);

    // Content moderation is non-retryable (422)
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('get_result')) return jsonResponse({ status: 'Request Moderated' });
      return jsonResponse({ id: 'job-mod', polling_url: 'https://api.eu.bfl.ai/v1/get_result?id=job-mod' });
    }) as typeof fetch;
    await expect(
      client.execute({ task: 'page_image', prompt: 'test' }, routing, { provider: 'bfl', model: 'flux-2-klein-4b' }),
    ).rejects.toMatchObject({ status: 422, retryable: false });

    // Polling timeout is retryable (504)
    const fastTimeout = new BflProviderClient('bfl-key', { pollIntervalMs: 0, maxPollWaitMs: 12 });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('get_result')) return jsonResponse({ status: 'Pending' });
      return jsonResponse({ id: 'job-slow', polling_url: 'https://api.eu.bfl.ai/v1/get_result?id=job-slow' });
    }) as typeof fetch;
    await expect(
      fastTimeout.execute({ task: 'page_image', prompt: 'test' }, routing, { provider: 'bfl', model: 'flux-2-klein-4b' }),
    ).rejects.toMatchObject({ status: 504, retryable: true });
  });
});

describe('RecraftProviderClient', () => {
  it('requests b64_json, detects MIME from magic bytes, and returns data URL', async () => {
    const routing = defaultServerConfig().routing;
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return jsonResponse({
        data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUg==', image_id: 'recraft-img-1' }],
      });
    }) as typeof fetch;

    const client = new RecraftProviderClient('recraft-secret-key');
    const result = await client.execute(
      { task: 'spot_image', prompt: 'Watercolor crescent moon', size: '1024*1024' },
      routing,
      { provider: 'recraft', model: 'recraftv4_1_flash' },
    );

    expect(capturedUrl).toBe('https://external.api.recraft.ai/v1/images/generations');
    expect(capturedHeaders.authorization).toBe('Bearer recraft-secret-key');
    expect(capturedBody).toMatchObject({
      model: 'recraftv4_1_flash',
      prompt: 'Watercolor crescent moon',
      response_format: 'b64_json',
      size: '1024x1024',
    });
    expect(result).toEqual({
      model: 'recraftv4_1_flash',
      providerRequestId: 'recraft-img-1',
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      imageBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      mimeType: 'image/png',
    });
  });
});

describe('InworldTtsProviderClient', () => {
  it('normalizes Basic auth, sanitizes Alibaba/Gemini voices, and parses WORD timestamps', async () => {
    const routing = defaultServerConfig().routing;
    const requests: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url: String(input),
        auth: headers.get('authorization') ?? '',
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return jsonResponse({
        audioContent: 'SUQzAwAAAA==',
        timestampInfo: {
          wordAlignment: {
            words: ['Hello', ' ', 'world'],
            wordStartTimeSeconds: [0.0, 0.4, 0.5],
            wordEndTimeSeconds: [0.4, 0.5, 0.9],
          },
        },
      });
    }) as typeof fetch;

    const client = new InworldTtsProviderClient('key-id:secret-val');
    const result = await client.execute(
      { task: 'tts', text: 'Hello world', voice: 'Cherry' },
      routing,
      { provider: 'inworld', model: 'inworld-tts-2-flash' },
    );

    expect(requests[0].url).toBe('https://api.inworld.ai/tts/v1/voice');
    expect(requests[0].auth).toBe(`Basic ${Buffer.from('key-id:secret-val').toString('base64')}`);
    expect(requests[0].body).toMatchObject({
      text: 'Hello world',
      voiceId: 'Ashley',
      modelId: 'inworld-tts-2-flash',
      timestampType: 'WORD',
      audioConfig: { audioEncoding: 'MP3', sampleRateHertz: 24000 },
    });
    expect(result).toEqual({
      model: 'inworld-tts-2-flash',
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      charCount: 11,
      audioBase64: 'SUQzAwAAAA==',
      mimeType: 'audio/mpeg',
      wordTimestamps: [
        { word: 'Hello', startSec: 0.0, endSec: 0.4 },
        { word: 'world', startSec: 0.5, endSec: 0.9 },
      ],
    });

    // Preserves custom Inworld voice names
    await client.execute(
      { task: 'tts', text: 'Salam', voice: 'Dennis' },
      routing,
      { provider: 'inworld', model: 'inworld-tts-2' },
    );
    expect(requests[1].body.voiceId).toBe('Dennis');
  });
});


describe('Gemini thinking configuration and usage instrumentation', () => {
  it('uses thinkingLevel on Gemini 3.8+ and preserves thinkingBudget for Gemini 2.5', () => {
    const routing = defaultServerConfig().routing;
    expect(buildGeminiThinkingConfig('gemini-3.8-flash', { geminiThinkingBudget: 0 })).toEqual({ thinkingLevel: 'LOW' });
    expect(buildGeminiThinkingConfig('gemini-3.8-flash', { geminiThinkingLevel: 'MEDIUM', geminiThinkingBudget: 0 })).toEqual({ thinkingLevel: 'MEDIUM' });
    expect(buildGeminiThinkingConfig('gemini-2.5-flash', { geminiThinkingBudget: 0 })).toEqual({ thinkingBudget: 0 });
    expect(routing.geminiThinkingLevel).toBe('LOW');
  });

  it('records thoughtsTokenCount and finishReason while billing them as output tokens', async () => {
    let generationConfig: Record<string, unknown> = {};
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { generationConfig: Record<string, unknown> };
      generationConfig = payload.generationConfig;
      return jsonResponse({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'A short story.' }] } }],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, thoughtsTokenCount: 3, cachedContentTokenCount: 2 },
      });
    }) as typeof fetch;

    const routing = defaultServerConfig().routing;
    const result = await new GeminiProviderClient('AIza-gemini-test-key').execute(
      { task: 'story', messages: [{ role: 'user', content: 'Write a story.' }] },
      routing,
      { provider: 'gemini', model: 'gemini-3.8-flash' },
    );

    expect(generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(JSON.stringify(generationConfig)).not.toContain('thinkingBudget');
    expect(JSON.stringify(generationConfig)).not.toContain('MINIMAL');
    expect(result).toMatchObject({
      inputTokens: 12,
      outputTokens: 11,
      thoughtsTokens: 3,
      cachedTokens: 2,
      finishReason: 'STOP',
      text: 'A short story.',
    });
  });
});

describe('RoutedProviderClient, testProviderConnection, credentials, crypto & cost', () => {
  it('preserves 2-arg RoutedProviderClient compatibility and routes 6 providers when extras are provided', async () => {
    const routing = defaultServerConfig().routing;
    const twoArg = new RoutedProviderClient(
      new AlibabaProviderClient('sk-alibaba'),
      new GeminiProviderClient('AIza-gemini'),
    );
    await expect(
      twoArg.execute(
        { task: 'spot_image', prompt: 'moon' },
        routing,
        { provider: 'bfl', model: 'flux-2-klein-4b' },
      ),
    ).rejects.toThrow(/not configured on this server/i);

    globalThis.fetch = (async () =>
      jsonResponse({
        data: [{ b64_json: '/9j/4AAQSkZJRg==' }],
      })) as typeof fetch;

    const sixArg = new RoutedProviderClient(
      new AlibabaProviderClient('sk-alibaba'),
      new GeminiProviderClient('AIza-gemini'),
      {
        bedrock: new BedrockProviderClient({ bearerToken: 'ABSK_1234567890abcdef' }),
        bfl: new BflProviderClient('bfl-key'),
        recraft: new RecraftProviderClient('recraft-key'),
        inworld: new InworldTtsProviderClient('inworld-b64-token'),
      },
    );
    const res = await sixArg.execute(
      { task: 'spot_image', prompt: 'moon' },
      routing,
      { provider: 'recraft', model: 'recraftv4' },
    );
    expect(res.mimeType).toBe('image/jpeg');
  });

  it('probes all new providers in testProviderConnection and reports credential status safely', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('bedrock-runtime')) return jsonResponse({ inputTokens: 2 }, 200);
      if (url.includes('bfl.ai')) return jsonResponse({ status: 'Task not found' }, 404);
      if (url.includes('recraft.ai')) return jsonResponse({ id: 'u1' }, 200);
      if (url.includes('inworld.ai')) return jsonResponse({ voices: [{ voiceId: 'Ashley' }] }, 200);
      return jsonResponse({}, 404);
    }) as typeof fetch;

    expect(
      (
        await testProviderConnection({
          provider: 'bedrock',
          region: 'eu-central-1',
          model: 'global.amazon.ergo-1.0',
          bedrockCredentials: { bearerToken: 'ABSK_1234567890abcdef' },
        })
      ).ok,
    ).toBe(true);
    expect(
      (await testProviderConnection({ provider: 'bfl', baseUrl: 'https://api.eu.bfl.ai/v1', apiKeySource: 'bfl-123' }))
        .ok,
    ).toBe(true);
    expect(
      (
        await testProviderConnection({
          provider: 'recraft',
          baseUrl: 'https://external.api.recraft.ai/v1',
          apiKeySource: 'recraft-123',
        })
      ).ok,
    ).toBe(true);
    expect(
      (
        await testProviderConnection({
          provider: 'inworld',
          baseUrl: 'https://api.inworld.ai',
          apiKeySource: 'inworld-123',
        })
      ).ok,
    ).toBe(true);

    const prevBedrock = process.env.BEDROCK_API_KEY;
    const prevBfl = process.env.BFL_API_KEY;
    try {
      process.env.BEDROCK_API_KEY = '<value will be resolved during runtime>';
      process.env.BFL_API_KEY = 'bfl-live';
      const status = getProviderCredentialStatus();
      expect(status.bedrock).toBe(false);
      expect(status.bfl).toBe(true);
    } finally {
      if (prevBedrock === undefined) delete process.env.BEDROCK_API_KEY;
      else process.env.BEDROCK_API_KEY = prevBedrock;
      if (prevBfl === undefined) delete process.env.BFL_API_KEY;
      else process.env.BFL_API_KEY = prevBfl;
    }
  });

  it('redacts AWS/Basic/Bedrock secrets and prices new models + spot_image correctly', () => {
    expect(redactText('Bearer tok== Basic dXNlcjpzZWNyZXQ= AKIAIOSFODNN7EXAMPLE ABSK1234567890abcdef')).toBe(
      '[REDACTED] [REDACTED] [REDACTED] [REDACTED]',
    );
    expect(redactText('Basic auth failed')).toBe('Basic auth failed');

    expect(isModelCompatibleForSlot('bfl', 'flux-2-klein-4b', 'pageSpotImage')).toBe(true);
    expect(isModelCompatibleForSlot('bfl', 'flux-2-klein-4b', 'story')).toBe(false);
    expect(isModelCompatibleForSlot('alibaba', 'flux-2-custom', 'pageSpotImage')).toBe(false);
    expect(modelsForSlot('bedrock', 'story', defaultServerConfig().routing.allowedModels)).toContain(
      'global.amazon.ergo-1.0',
    );

    expect(estimateCallCostUsd({ model: 'recraftv4_1_flash', imageCount: 1 })).toBe(0.007);
    expect(estimateCallCostUsd({ model: 'inworld-tts-2-flash', charCount: 1_000_000 })).toBe(15);

    const analytics = summarizeAnalytics(
      [
        {
          usageId: 'u-spot',
          installationId: 'i1',
          utcDate: '2026-12-01',
          task: 'spot_image',
          provider: 'recraft',
          model: 'recraftv4_1_flash',
          status: 'ok',
          durationMs: 400,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          imageCount: 1,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      [],
      new Date('2026-12-01T12:00:00.000Z'),
    );
    expect(analytics.costSummary.byTask.image).toBe(0.007);
  });

  it('extracts exact provider-reported costs and granular usage across BFL, Recraft, Inworld, Bedrock, and Gemini', async () => {
    const routing = defaultServerConfig().routing;
    const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);

    // 1. BFL cost in credits (3 credits = $0.03)
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('https://api.eu.bfl.ai/v1/')) {
        return jsonResponse({
          id: 'bfl-cost-1',
          status: 'Ready',
          cost: 3,
          result: { sample: 'https://delivery.bfl.ai/sample.jpg' },
        });
      }
      return new Response(jpegBytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }) as typeof fetch;

    const bflRes = await new BflProviderClient('bfl-key').execute(
      { task: 'cover', prompt: 'Starry desert' },
      routing,
      { provider: 'bfl', model: 'flux-2-pro' },
    );
    expect(bflRes.providerReportedCostUsd).toBe(0.03);

    // 2. Recraft credits (40 API units = $0.04)
    globalThis.fetch = (async () =>
      jsonResponse({
        credits: 40,
        data: [{ b64_json: Buffer.from(jpegBytes).toString('base64'), image_id: 'rec-1' }],
      })) as typeof fetch;

    const recraftRes = await new RecraftProviderClient('rec-key').execute(
      { task: 'cover', prompt: 'Lanterns' },
      routing,
      { provider: 'recraft', model: 'recraftv4' },
    );
    expect(recraftRes.providerReportedCostUsd).toBe(0.04);

    // 3. Inworld processedCharactersCount
    globalThis.fetch = (async () =>
      jsonResponse({
        audioContent: 'SUQz',
        usage: { processedCharactersCount: 142, modelId: 'inworld-tts-2-flash' },
      })) as typeof fetch;

    const inworldRes = await new InworldTtsProviderClient('inw-key').execute(
      { task: 'tts', text: 'Hello world' },
      routing,
      { provider: 'inworld', model: 'inworld-tts-2-flash' },
    );
    expect(inworldRes.charCount).toBe(142);

    // 4. Bedrock cacheWriteInputTokens
    globalThis.fetch = (async () =>
      jsonResponse({
        output: { message: { content: [{ text: 'ok' }] } },
        usage: { inputTokens: 200, outputTokens: 50, cacheReadInputTokens: 20, cacheWriteInputTokens: 80 },
      })) as typeof fetch;

    const bedrockRes = await new BedrockProviderClient({ bearerToken: 'ABSK_test' }).execute(
      { task: 'story', messages: [{ role: 'user', content: 'hi' }] },
      routing,
      { provider: 'bedrock', model: 'global.anthropic.claude-sonnet-4-5-20250929-v1:0' },
    );
    expect(bedrockRes.inputTokens).toBe(220);
    expect(bedrockRes.cachedTokens).toBe(20);
    expect(bedrockRes.cacheWriteTokens).toBe(80);

    // 5. Gemini TTS usageMetadata (audio output tokens not double-counted in outputTokens)
    globalThis.fetch = (async () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: 'UklGRg==' } }] } }],
        usageMetadata: {
          promptTokenCount: 25,
          candidatesTokenCount: 600,
          candidatesTokensDetails: [{ modality: 'AUDIO', tokenCount: 600 }],
        },
      })) as typeof fetch;

    const geminiTtsRes = await new GeminiProviderClient('gem-key').execute(
      { task: 'tts', text: 'Once upon a time' },
      routing,
      { provider: 'gemini', model: 'gemini-2.5-flash-preview-tts' },
    );
    expect(geminiTtsRes.inputTokens).toBe(25);
    expect(geminiTtsRes.outputTokens).toBe(0);
    expect(geminiTtsRes.audioTokens).toBe(600);

    // 6. Gemini STT usageMetadata (audio input tokens split from text input tokens + thoughtsTokenCount)
    globalThis.fetch = (async () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: 'a little camel' }] } }],
        usageMetadata: {
          promptTokenCount: 540,
          candidatesTokenCount: 12,
          thoughtsTokenCount: 3,
          promptTokensDetails: [
            { modality: 'TEXT', tokenCount: 40 },
            { modality: 'AUDIO', tokenCount: 500 },
          ],
        },
      })) as typeof fetch;

    const geminiSttRes = await new GeminiProviderClient('gem-key').execute(
      { task: 'stt', audioData: 'data:audio/webm;base64,AAAA', language: 'en' },
      routing,
      { provider: 'gemini', model: 'gemini-3.8-flash' },
    );
    expect(geminiSttRes.inputTokens).toBe(40);
    expect(geminiSttRes.audioTokens).toBe(500);
    expect(geminiSttRes.outputTokens).toBe(15);

    // 7. Alibaba STT puts usage.input_tokens in audioTokens and 0 in inputTokens
    globalThis.fetch = (async () =>
      jsonResponse({
        request_id: 'ali-stt-1',
        output: { choices: [{ message: { content: 'مرحبا' } }] },
        usage: { input_tokens: 320, output_tokens: 8 },
      })) as typeof fetch;

    const aliSttRes = await new AlibabaProviderClient('ali-key').execute(
      { task: 'stt', audioData: 'data:audio/webm;base64,AAAA', language: 'ar' },
      routing,
      { provider: 'alibaba', model: 'qwen-audio-3.0-asr-flash' },
    );
    expect(aliSttRes.inputTokens).toBe(0);
    expect(aliSttRes.audioTokens).toBe(320);
    expect(aliSttRes.outputTokens).toBe(8);

    // 8. BFL Pending cost: 0 followed by Ready without cost falls back to undefined (rate card)
    let bflPollCount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/get_result')) {
        bflPollCount += 1;
        return jsonResponse({
          id: 'bfl-pending-1',
          status: 'Ready',
          result: { sample: 'https://delivery.bfl.ai/pending-sample.jpg' },
        });
      }
      if (url.startsWith('https://api.eu.bfl.ai/v1/')) {
        return jsonResponse({
          id: 'bfl-pending-1',
          status: 'Pending',
          cost: 0,
          polling_url: 'https://api.eu.bfl.ai/v1/get_result?id=bfl-pending-1',
        });
      }
      return new Response(jpegBytes, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }) as typeof fetch;

    const bflPendingRes = await new BflProviderClient('bfl-key', { pollIntervalMs: 1 }).execute(
      { task: 'cover', prompt: 'Desert moon', inputImage: 'data:image/png;base64,AAAA' },
      routing,
      { provider: 'bfl', model: 'flux-2-pro' },
    );
    expect(bflPollCount).toBe(1);
    expect(bflPendingRes.providerReportedCostUsd).toBeUndefined();
    expect(bflPendingRes.refImageCount).toBe(1);
  });
});
