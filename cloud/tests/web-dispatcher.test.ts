import { describe, expect, it, vi } from 'vitest';
import { InMemoryBushiStore } from '../src/server/core/store';
import type { ProviderClient, ProviderGenerateResult } from '../src/server/core/provider';
import { createWebDispatcher } from '../src/server/httpDispatcher';

const stubProvider: ProviderClient = {
  async execute(): Promise<ProviderGenerateResult> {
    return {
      model: 'qwen-plus',
      text: 'ok',
      inputTokens: 1,
      outputTokens: 1,
      cachedTokens: 0,
    };
  },
};

describe('createWebDispatcher', () => {
  it('handles GET /health via Web Request and Response', async () => {
    const dispatch = createWebDispatcher({
      store: new InMemoryBushiStore(),
      provider: stubProvider,
      now: () => new Date('2026-12-01T12:00:00.000Z'),
    });

    const res = await dispatch(new Request('https://cloud.example.com/health'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 'ok',
      time: '2026-12-01T12:00:00.000Z',
    });
  });

  it('enforces Better Auth session and ADMIN_EMAIL_ALLOWLIST on /admin/*', async () => {
    const store = new InMemoryBushiStore();
    let currentEmail: string | null = null;
    const dispatch = createWebDispatcher({
      store,
      provider: stubProvider,
      adminEmails: ['owner@bushi.books'],
      resolveAdminEmail: async () => currentEmail,
    });

    const unauth = await dispatch(new Request('https://cloud.example.com/admin/summary'));
    expect(unauth.status).toBe(401);

    currentEmail = 'intruder@example.com';
    const forbidden = await dispatch(new Request('https://cloud.example.com/admin/summary'));
    expect(forbidden.status).toBe(403);

    currentEmail = 'owner@bushi.books';
    const ok = await dispatch(new Request('https://cloud.example.com/admin/summary'));
    expect(ok.status).toBe(200);
  });

  it('activates a device and fetches /config via Web Request and Response', async () => {
    const store = new InMemoryBushiStore();
    const dispatch = createWebDispatcher({
      store,
      provider: stubProvider,
      adminEmails: ['owner@bushi.books'],
      resolveAdminEmail: async () => 'owner@bushi.books',
    });

    const createRes = await dispatch(
      new Request('https://cloud.example.com/admin/codes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'Test Family', mode: 'family', dailyBookLimit: 5 }),
      }),
    );
    expect(createRes.status).toBe(201);
    const { code } = (await createRes.json()) as { code: string };

    const activateRes = await dispatch(
      new Request('https://cloud.example.com/activate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, label: 'iPad', displayName: 'Amina', email: 'amina@example.com' }),
      }),
    );
    expect(activateRes.status).toBe(200);
    const { token } = (await activateRes.json()) as { token: string };

    const configRes = await dispatch(
      new Request('https://cloud.example.com/config', {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(configRes.status).toBe(200);
    const configBody = (await configRes.json()) as { config: { version: number } };
    expect(configBody.config.version).toBeGreaterThanOrEqual(1);
  });

  it('catches async handler rejections and returns structured JSON 500s', async () => {
    const store = new InMemoryBushiStore();
    vi.spyOn(store, 'getActivationCode').mockRejectedValue(new Error('relation "public.activation_codes" does not exist'));
    vi.spyOn(store, 'listInstallations').mockRejectedValue(new Error('relation "public.installations" does not exist'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const dispatch = createWebDispatcher({
        store,
        provider: stubProvider,
        adminEmails: ['owner@bushi.books'],
        resolveAdminEmail: async () => 'owner@bushi.books',
      });

      const activateRes = await dispatch(
        new Request('https://cloud.example.com/activate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code: 'BUSHI-TEST-0001', label: 'iPad', displayName: 'Amina', email: 'amina@example.com' }),
        }),
      );
      expect(activateRes.status).toBe(500);
      expect(await activateRes.json()).toEqual({
        error: {
          code: 'internal_error',
          message: 'Something went wrong. Please try again.',
        },
      });

      const summaryRes = await dispatch(new Request('https://cloud.example.com/admin/summary'));
      expect(summaryRes.status).toBe(500);
      expect(await summaryRes.json()).toEqual({
        error: {
          code: 'internal_error',
          message: 'Something went wrong. Please try again.',
        },
      });

      expect(errorSpy).toHaveBeenCalledTimes(2);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('streams SSE heartbeats and result for POST /generate when Accept includes text/event-stream', async () => {
    const store = new InMemoryBushiStore();
    const slowProvider: ProviderClient = {
      async execute(): Promise<ProviderGenerateResult> {
        await new Promise((resolve) => setTimeout(resolve, 90));
        return {
          model: 'qwen-plus',
          text: '{"title":"Streamed"}',
          inputTokens: 10,
          outputTokens: 20,
          cachedTokens: 0,
        };
      },
    };
    const dispatch = createWebDispatcher({
      store,
      provider: slowProvider,
      adminEmails: ['owner@bushi.books'],
      resolveAdminEmail: async () => 'owner@bushi.books',
      sseHeartbeatMs: 30,
    });

    const createRes = await dispatch(
      new Request('https://cloud.example.com/admin/codes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'SSE Family', mode: 'family', dailyBookLimit: 5 }),
      }),
    );
    const { code } = (await createRes.json()) as { code: string };
    const activateRes = await dispatch(
      new Request('https://cloud.example.com/activate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, label: 'Mac', displayName: 'Omar', email: 'omar@example.com' }),
      }),
    );
    const { token } = (await activateRes.json()) as { token: string };

    const sseRes = await dispatch(
      new Request('https://cloud.example.com/generate', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'text/event-stream, application/json',
          'content-type': 'application/json',
          'x-idempotency-key': 'book-sse-1:story:initial',
        },
        body: JSON.stringify({
          task: 'story',
          bookId: 'book-sse-1',
          messages: [{ role: 'user', content: 'Tell a story' }],
        }),
      }),
    );

    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const bodyText = await sseRes.text();
    expect(bodyText).toContain(': connected\n\n');
    expect(bodyText).toContain(': keepalive\n\n');
    expect(bodyText).toContain('event: result\ndata: ');
    const dataLine = bodyText
      .split('\n')
      .find((line) => line.startsWith('data: '));
    const parsed = JSON.parse(dataLine!.slice('data: '.length)) as { text?: string; quota?: { books: { used: number } } };
    expect(parsed.text).toBe('{"title":"Streamed"}');
    expect(parsed.quota?.books.used).toBe(1);

    // Non-SSE callers still receive standard JSON.
    const jsonRes = await dispatch(
      new Request('https://cloud.example.com/generate', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          'content-type': 'application/json',
          'x-idempotency-key': 'book-sse-1:story:initial',
        },
        body: JSON.stringify({
          task: 'story',
          bookId: 'book-sse-1',
          messages: [{ role: 'user', content: 'Tell a story' }],
        }),
      }),
    );
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get('content-type')).toContain('application/json');
    expect((await jsonRes.json() as { text?: string }).text).toBe('{"title":"Streamed"}');
  });

  it('emits an SSE error event with status code when POST /generate fails validation or auth', async () => {
    const store = new InMemoryBushiStore();
    const dispatch = createWebDispatcher({
      store,
      provider: stubProvider,
      sseHeartbeatMs: 30,
    });

    const sseRes = await dispatch(
      new Request('https://cloud.example.com/generate', {
        method: 'POST',
        headers: {
          accept: 'text/event-stream',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ task: 'story' }),
      }),
    );
    expect(sseRes.status).toBe(200);
    const bodyText = await sseRes.text();
    expect(bodyText).toContain('event: error\ndata: ');
    const dataLine = bodyText.split('\n').find((line) => line.startsWith('data: '));
    const parsed = JSON.parse(dataLine!.slice('data: '.length)) as { status: number; error: { code: string } };
    expect(parsed.status).toBe(401);
    expect(parsed.error.code).toBe('unauthorized');
  });
});
