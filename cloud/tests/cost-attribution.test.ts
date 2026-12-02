import { describe, expect, it } from 'vitest';
import { estimateCallCostUsd, summarizeAnalytics } from '../src/server/core/cost';
import { InMemoryBushiStore } from '../src/server/core/store';
import type { ProviderClient, ProviderGenerateResult } from '../src/server/core/provider';
import { createHandler } from '../src/server/httpDispatcher';

describe('estimateCallCostUsd', () => {
  it('computes token cost with cached input discount and 6-decimal rounding', () => {
    // qwen4-max: $1.20/M input, $0.30/M cached, $6.00/M output
    const cost = estimateCallCostUsd({
      model: 'qwen4-max',
      inputTokens: 1_000_000,
      cachedTokens: 500_000,
      outputTokens: 250_000,
    });
    // 0.5M * 1.2 + 0.5M * 0.3 + 0.25M * 6.0 = 0.6 + 0.15 + 1.5 = 2.25
    expect(cost).toBe(2.25);
  });

  it('computes per-image and character-billed TTS costs', () => {
    const imgCost = estimateCallCostUsd({ model: 'wan2.7-image', imageCount: 2 });
    expect(imgCost).toBe(0.06);

    // qwen-audio-3.0-tts-plus: $15/M chars
    const ttsCost = estimateCallCostUsd({ model: 'qwen-audio-3.0-tts-plus', charCount: 1000 });
    expect(ttsCost).toBe(0.015);
  });

  it('applies customPricing overrides when provided', () => {
    const cost = estimateCallCostUsd(
      { model: 'qwen4-max', inputTokens: 1_000_000, outputTokens: 0 },
      { 'qwen4-max': { inputPerMillionUsd: 0.5 } },
    );
    expect(cost).toBe(0.5);
  });
});

describe('summarizeAnalytics', () => {
  it('aggregates 7d/30d/all-time spend, avg USD per book, P50/P95 latency, and funnel counts', () => {
    const now = new Date('2026-12-01T12:00:00.000Z');
    const summary = summarizeAnalytics(
      [
        {
          usageId: 'u1',
          installationId: 'i1',
          utcDate: '2026-12-01',
          task: 'story',
          bookId: 'book-1',
          provider: 'alibaba',
          model: 'qwen4-max',
          status: 'ok',
          durationMs: 1000,
          inputTokens: 1000,
          outputTokens: 500,
          cachedTokens: 0,
          estimatedCostUsd: 0.1,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
        {
          usageId: 'u2',
          installationId: 'i1',
          utcDate: '2026-11-20',
          task: 'cover',
          bookId: 'book-1',
          provider: 'alibaba',
          model: 'wan2.7-image',
          status: 'ok',
          durationMs: 2000,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          imageCount: 1,
          estimatedCostUsd: 0.03,
          createdAt: '2026-11-20T10:00:00.000Z',
        },
        {
          usageId: 'u3',
          installationId: 'i1',
          utcDate: '2026-10-01',
          task: 'story',
          bookId: 'book-2',
          provider: 'alibaba',
          model: 'qwen4-max',
          status: 'error',
          durationMs: 3000,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          estimatedCostUsd: 0.07,
          routeAttempts: [
            { provider: 'alibaba', model: 'qwen4-max', outcome: 'error', durationMs: 1500 },
            { provider: 'gemini', model: 'gemini-3.8-flash', outcome: 'error', durationMs: 1500 },
          ],
          createdAt: '2026-10-01T10:00:00.000Z',
        },
      ],
      [
        {
          installationId: 'i1',
          eventId: 'e1',
          activationGroupId: 'g1',
          type: 'app.session_start',
          timestamp: '2026-12-01T09:00:00.000Z',
          receivedAt: '2026-12-01T09:00:01.000Z',
        },
        {
          installationId: 'i1',
          eventId: 'e2',
          activationGroupId: 'g1',
          type: 'generation.started',
          timestamp: '2026-12-01T09:01:00.000Z',
          receivedAt: '2026-12-01T09:01:01.000Z',
        },
        {
          installationId: 'i1',
          eventId: 'e3',
          activationGroupId: 'g1',
          type: 'generation.completed',
          timestamp: '2026-12-01T09:02:00.000Z',
          receivedAt: '2026-12-01T09:02:01.000Z',
        },
        {
          installationId: 'i1',
          eventId: 'e4',
          activationGroupId: 'g1',
          type: 'reader.completed',
          timestamp: '2026-12-01T09:05:00.000Z',
          receivedAt: '2026-12-01T09:05:01.000Z',
        },
        {
          installationId: 'i1',
          eventId: 'e5',
          activationGroupId: 'g1',
          type: 'app.crash',
          timestamp: '2026-12-01T09:06:00.000Z',
          receivedAt: '2026-12-01T09:06:01.000Z',
        },
      ],
      now,
    );

    expect(summary.costSummary.totalUsd7d).toBe(0.1);
    expect(summary.costSummary.totalUsd30d).toBe(0.13);
    expect(summary.costSummary.totalUsdAllTime).toBe(0.2);
    expect(summary.costSummary.uniqueBooks).toBe(2);
    expect(summary.costSummary.avgUsdPerBook).toBe(0.1);
    expect(summary.costSummary.byTask.text).toBe(0.17);
    expect(summary.costSummary.byTask.image).toBe(0.03);

    const storyLatency = summary.latencySummary.find((t) => t.task === 'story');
    expect(storyLatency).toMatchObject({
      count: 2,
      p50Ms: 1000,
      p95Ms: 3000,
      errorRate: 0.5,
      failoverRate: 0.5,
    });

    expect(summary.funnelSummary).toEqual({
      sessionStarts: 1,
      generationStarted: 1,
      generationCompleted: 1,
      readerCompleted: 1,
      crashes: 1,
    });
  });
});

describe('cost attribution end-to-end in httpDispatcher', () => {
  it('persists estimatedCostUsd on /generate and exposes analytics on /admin/summary', async () => {
    const store = new InMemoryBushiStore();
    const provider: ProviderClient = {
      async execute(): Promise<ProviderGenerateResult> {
        return {
          model: 'qwen4-max',
          text: 'Once upon a time',
          inputTokens: 100_000,
          outputTokens: 50_000,
          cachedTokens: 0,
        };
      },
    };
    const handler = createHandler({
      store,
      provider,
      adminEmails: ['owner@bushi.books'],
      now: () => new Date('2026-12-01T12:00:00.000Z'),
    });

    const createRes = await handler({
      rawPath: '/admin/codes',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Cost Test', mode: 'family', dailyBookLimit: 5 }),
      requestContext: { http: { method: 'POST' }, authorizer: { jwt: { claims: { email: 'owner@bushi.books' } } } },
    });
    const { code } = JSON.parse(createRes.body!) as { code: string };

    const actRes = await handler({
      rawPath: '/activate',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, label: 'Device', displayName: 'Omar', email: 'omar@example.com' }),
      requestContext: { http: { method: 'POST' } },
    });
    const { token } = JSON.parse(actRes.body!) as { token: string };

    const genRes = await handler({
      rawPath: '/generate',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ task: 'story', bookId: 'book-cost-1', messages: [{ role: 'user', content: 'Hi' }] }),
      requestContext: { http: { method: 'POST' } },
    });
    expect(genRes.statusCode).toBe(200);

    const summaryRes = await handler({
      rawPath: '/admin/summary',
      headers: {},
      requestContext: { http: { method: 'GET' }, authorizer: { jwt: { claims: { email: 'owner@bushi.books' } } } },
    });
    expect(summaryRes.statusCode).toBe(200);
    const summary = JSON.parse(summaryRes.body!) as {
      costSummary: { totalUsdAllTime: number; uniqueBooks: number; avgUsdPerBook: number };
    };
    expect(summary.costSummary.uniqueBooks).toBe(1);
    expect(summary.costSummary.totalUsdAllTime).toBeGreaterThan(0);
    expect(summary.costSummary.avgUsdPerBook).toBe(summary.costSummary.totalUsdAllTime);
  });
});
