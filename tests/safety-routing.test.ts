import { afterEach, describe, expect, it, vi } from 'vitest';
import { rewriteSafeImagePrompt, verifySafetyWithModel } from '../src/main/ai/safety';
import type { CloudGenerateBridge } from '../src/main/ai/textClient';
import { CloudQuotaError } from '../src/main/cloud/cloudClient';
import type { ApiConfig } from '../src/shared/types';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function emptyApi(): ApiConfig {
  return {
    apiKey: '',
    baseUrl: 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',
    imageApiKey: '',
    imageBaseUrl: '',
    timeoutMs: 30000,
    storyProvider: 'alibaba',
    geminiApiKey: '',
  };
}

function forbidLocalFetch(): void {
  globalThis.fetch = vi.fn(async (input) => {
    throw new Error(`local provider fetch must not be called in cloud mode: ${String(input)}`);
  }) as typeof fetch;
}

function fakeCloud(responder: (request: Record<string, unknown>) => Promise<Record<string, unknown>>) {
  const requests: Record<string, unknown>[] = [];
  const cloud: CloudGenerateBridge = {
    isActivated: () => true,
    generate: async (request) => {
      requests.push(request as unknown as Record<string, unknown>);
      return responder(request as unknown as Record<string, unknown>) as never;
    },
  };
  return { cloud, requests };
}

describe('safety reviews route through the backend when activated', () => {
  it('sends the review as a safety task with the bookId and never touches a local provider', async () => {
    forbidLocalFetch();
    const { cloud, requests } = fakeCloud(async () => ({ content: JSON.stringify({ safe: true, issues: [] }) }));
    const result = await verifySafetyWithModel(emptyApi(), 'qwen3.8-flash', 'alibaba', 'idea', 'a kind lantern story', {
      cloud,
      bookId: 'book-1',
    });
    expect(result).toEqual({ safe: true, issues: [], source: 'model' });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ task: 'safety', bookId: 'book-1', jsonMode: true });
  });

  it('propagates an unsafe model verdict', async () => {
    forbidLocalFetch();
    const { cloud } = fakeCloud(async () => ({ content: JSON.stringify({ safe: false, issues: ['too scary'] }) }));
    const result = await verifySafetyWithModel(emptyApi(), 'qwen3.8-flash', 'alibaba', 'story', 'a scary tale', {
      cloud,
      bookId: 'book-1',
    });
    expect(result.safe).toBe(false);
    expect(result.issues).toEqual(['too scary']);
  });

  it('rewrites flagged image prompts through the cloud, not a local key', async () => {
    forbidLocalFetch();
    const { cloud, requests } = fakeCloud(async () => ({ content: 'A gentle sunny garden with smiling friends.' }));
    const rewritten = await rewriteSafeImagePrompt(emptyApi(), 'qwen3.8-flash', 'alibaba', 'a scary monster', ['too scary'], {
      cloud,
      bookId: 'book-2',
    });
    expect(rewritten).toBe('A gentle sunny garden with smiling friends.');
    expect(requests[0]).toMatchObject({ task: 'safety', bookId: 'book-2' });
  });

  it('does not swallow quota or revocation failures from the safety review', async () => {
    forbidLocalFetch();
    const { cloud } = fakeCloud(async () => {
      throw new CloudQuotaError('Daily limit reached', null);
    });
    await expect(
      verifySafetyWithModel(emptyApi(), 'qwen3.8-flash', 'alibaba', 'idea', 'a kind story', { cloud, bookId: 'b' }),
    ).rejects.toBeInstanceOf(CloudQuotaError);
    await expect(
      rewriteSafeImagePrompt(emptyApi(), 'qwen3.8-flash', 'alibaba', 'a prompt', ['issue'], { cloud, bookId: 'b' }),
    ).rejects.toBeInstanceOf(CloudQuotaError);
  });

  it('still short-circuits on the deterministic blocklist without any model call', async () => {
    const { cloud, requests } = fakeCloud(async () => ({ content: '{}' }));
    const result = await verifySafetyWithModel(emptyApi(), 'qwen3.8-flash', 'alibaba', 'idea', 'a story about murder', {
      cloud,
      bookId: 'b',
    });
    expect(result.safe).toBe(false);
    expect(result.source).toBe('blocklist');
    expect(requests).toHaveLength(0);
  });

  it('keeps the local provider path only for unactivated installs', async () => {
    await expect(
      verifySafetyWithModel(emptyApi(), 'qwen3.8-flash', 'alibaba', 'idea', 'a kind story', {}),
    ).rejects.toThrow(/No Alibaba API key/);
  });
});