import { afterEach, describe, expect, it } from 'vitest';
import { defaultServerConfig } from '../amplify/functions/api/core/defaults';
import {
  AlibabaProviderClient,
  GeminiProviderClient,
  ProviderError,
  RouteAttemptsError,
  RoutedProviderClient,
  executeWithFallback,
  type ProviderClient,
  type ProviderGenerateRequest,
} from '../amplify/functions/api/core/provider';
import { isModelCompatibleForSlot, modelsForSlot } from '../amplify/functions/api/core/modelRegistry';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('model capability registry', () => {
  it('only offers models for capabilities they support', () => {
    const allowed = defaultServerConfig().routing.allowedModels;
    expect(modelsForSlot('gemini', 'story', allowed)).toContain('gemini-3.8-flash');
    expect(modelsForSlot('gemini', 'cover', allowed)).toEqual(['gemini-3.1-flash-image', 'gemini-2.5-flash-image']);
    expect(modelsForSlot('alibaba', 'story', allowed)).not.toContain('wan2.7-image');
    expect(modelsForSlot('alibaba', 'cover', allowed)).toContain('wan2.7-image');
    expect(isModelCompatibleForSlot('alibaba', 'qwen-audio-3.0-tts-plus', 'tts')).toBe(true);
    expect(isModelCompatibleForSlot('alibaba', 'qwen-audio-3.0-tts-plus', 'stt')).toBe(false);
    expect(isModelCompatibleForSlot('gemini', 'gemini-3.1-flash-image', 'cover')).toBe(true);
  });

  it('generates base64 images via Gemini image models', async () => {
    const routing = defaultServerConfig().routing;
    let requestBody: Record<string, any> | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, any>;
      return jsonResponse({
        candidates: [{ content: { parts: [{ inlineData: { data: 'iVBORw0KGgo=', mimeType: 'image/png' } }] } }],
      });
    }) as typeof fetch;

    const result = await new GeminiProviderClient('gemini-key').execute(
      { task: 'cover', prompt: 'A friendly desert fox', size: '1024*1024' },
      routing,
      { provider: 'gemini', model: 'gemini-3.1-flash-image' },
    );

    expect(result.imageBase64).toBe('iVBORw0KGgo=');
    expect(result.mimeType).toBe('image/png');
    expect(requestBody?.generationConfig?.responseModalities).toEqual(['IMAGE']);
    expect(requestBody?.generationConfig?.imageConfig?.aspectRatio).toBe('1:1');
  });
});

describe('provider-specific TTS voice normalization', () => {
  it('uses a valid Gemini preset when an Alibaba voice is selected before failover', async () => {
    const routing = defaultServerConfig().routing;
    let requestBody: Record<string, any> | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body)) as Record<string, any>;
      return jsonResponse({
        candidates: [{ content: { parts: [{ inlineData: { data: 'YQ==', mimeType: 'audio/L16' } }] } }],
      });
    }) as typeof fetch;

    const client = new GeminiProviderClient('gemini-key');
    await client.execute(
      { task: 'tts', text: 'Hello', voice: 'Cherry' },
      routing,
      { provider: 'gemini', model: 'gemini-2.5-flash-preview-tts' },
    );

    expect(requestBody?.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName).toBe('Sulafat');
  });

  it('preserves valid Gemini voices and normalizes Gemini voices for Alibaba', async () => {
    const routing = defaultServerConfig().routing;
    const geminiBodies: Record<string, any>[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      geminiBodies.push(JSON.parse(String(init?.body)) as Record<string, any>);
      return jsonResponse({
        candidates: [{ content: { parts: [{ inlineData: { data: 'YQ==', mimeType: 'audio/L16' } }] } }],
      });
    }) as typeof fetch;

    await new GeminiProviderClient('gemini-key').execute(
      { task: 'tts', text: 'Hello', voice: 'Aoede' },
      routing,
      { provider: 'gemini', model: 'gemini-2.5-flash-preview-tts' },
    );
    expect(geminiBodies[0].generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Aoede');

    let alibabaBody: Record<string, any> | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      alibabaBody = JSON.parse(String(init?.body)) as Record<string, any>;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch;

    await new AlibabaProviderClient('alibaba-key').execute(
      { task: 'tts', text: 'Hello', voice: 'Aoede' },
      routing,
      { provider: 'alibaba', model: 'qwen-audio-3.0-tts-plus' },
    );
    expect(alibabaBody?.voice).toBe('Cherry');
  });
});

describe('Gemini authentication and fallback classification', () => {
  it('does not try a backup when Google rejects GEMINI_API_KEY', async () => {
    const routing = defaultServerConfig().routing;
    routing.fallbacks = {
      outline: [{ provider: 'alibaba', model: 'qwen3.8-flash' }],
    };
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return jsonResponse({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400);
    }) as typeof fetch;

    const provider = new RoutedProviderClient(
      new AlibabaProviderClient('alibaba-key'),
      new GeminiProviderClient('invalid-gemini-key'),
    );
    let caught: unknown;
    try {
      await executeWithFallback(
        provider,
        { task: 'outline', messages: [{ role: 'user', content: 'Create an outline' }] },
        routing,
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(RouteAttemptsError);
    expect((caught as RouteAttemptsError).failures).toHaveLength(1);
    expect((caught as Error).message).toContain('GEMINI_API_KEY');
    expect(fetchCalls).toBe(1);
  });

  it('tries the configured backup for a retryable 429 response', async () => {
    const routing = defaultServerConfig().routing;
    routing.fallbacks = {
      outline: [{ provider: 'alibaba', model: 'qwen3.8-flash' }],
    };
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('generativelanguage.googleapis.com')) {
        return jsonResponse({ error: { message: 'Rate limited' } }, 429);
      }
      return jsonResponse({ choices: [{ message: { content: 'backup result' } }] }, 200);
    }) as typeof fetch;

    const provider = new RoutedProviderClient(
      new AlibabaProviderClient('alibaba-key'),
      new GeminiProviderClient('gemini-key'),
    );
    const result = await executeWithFallback(
      provider,
      { task: 'outline', messages: [{ role: 'user', content: 'Create an outline' }] },
      routing,
    );

    expect(result.model).toBe('qwen3.8-flash');
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('dashscope-intl.aliyuncs.com');
  });

  it('does not retry unknown application exceptions', async () => {
    const routing = defaultServerConfig().routing;
    const calls: string[] = [];
    const provider: ProviderClient = {
      async execute(_request: ProviderGenerateRequest, _config, candidate) {
        calls.push(candidate?.model ?? 'unknown');
        throw new Error('unexpected application bug');
      },
    };

    await expect(executeWithFallback(
      provider,
      { task: 'outline', messages: [{ role: 'user', content: 'Create an outline' }] },
      routing,
      [
        { provider: 'gemini', model: 'gemini-3.8-flash' },
        { provider: 'alibaba', model: 'qwen3.8-flash' },
      ],
    )).rejects.toBeInstanceOf(RouteAttemptsError);

    expect(calls).toEqual(['gemini-3.8-flash']);
  });

  it('rejects a model that is in the provider allowlist but lacks the task capability', async () => {
    const routing = defaultServerConfig().routing;
    const provider: ProviderClient = {
      async execute() {
        throw new Error('provider should not be called');
      },
    };

    await expect(executeWithFallback(
      provider,
      { task: 'story', messages: [{ role: 'user', content: 'Write a story' }] },
      routing,
      [{ provider: 'alibaba', model: 'wan2.7-image' }],
    )).rejects.toBeInstanceOf(ProviderError);
  });
});
