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
});
