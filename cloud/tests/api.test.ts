import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VERIFIED_REFERENCES,
  defaultServerConfig,
  matchVerifiedReferences,
} from '../src/server/core/defaults';
import type { ProviderClient, ProviderGenerateRequest, ProviderGenerateResult } from '../src/server/core/provider';
import { InMemoryBushiStore } from '../src/server/core/store';
import { createHandler } from '../src/server/httpDispatcher';
import type { ApiEvent, ApiResult } from '../src/server/httpDispatcher';

function makeMockProvider(
  customExecute?: (req: ProviderGenerateRequest) => Promise<ProviderGenerateResult>,
): ProviderClient & { calls: ProviderGenerateRequest[] } {
  const calls: ProviderGenerateRequest[] = [];
  return {
    calls,
    async execute(req: ProviderGenerateRequest, routing): Promise<ProviderGenerateResult> {
      calls.push(req);
      if (customExecute) return customExecute(req);
      if (req.task === 'skill_compile') {
        return {
          model: routing.skillCompileModel,
          text: JSON.stringify({
            title: 'Kindness & Sharing',
            appliesTo: ['outline', 'story'],
            ageBands: ['early', 'middle'],
            languages: ['en', 'ar'],
            instruction: 'Encourage sharing toys warmly without lecturing.',
            icon: '🤝',
            safetyFlags: [],
          }),
          inputTokens: 42,
          outputTokens: 64,
          cachedTokens: 0,
          providerRequestId: 'req-skill-1',
        };
      }
      return {
        model: req.task === 'outline' ? routing.outlineModel : routing.storyModel,
        text: `Generated ${req.task} for ${req.bookId ?? 'unknown'}`,
        inputTokens: 100,
        outputTokens: 200,
        cachedTokens: 10,
        providerRequestId: `req-${calls.length}`,
      };
    },
  };
}

function makeEvent(options: {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  adminClaims?: Record<string, unknown> | null;
  rawQueryString?: string;
}): ApiEvent {
  const { method, path, headers, body, adminClaims, rawQueryString } = options;
  return {
    rawPath: path,
    rawQueryString,
    headers,
    body: body === undefined ? null : JSON.stringify(body),
    requestContext: {
      http: { method },
      ...(adminClaims ? { authorizer: { jwt: { claims: adminClaims } } } : {}),
    },
  };
}

function parseJson<T = Record<string, unknown>>(res: ApiResult): T {
  return JSON.parse(res.body ?? '{}') as T;
}

const ADMIN_CLAIMS = { email: 'owner@example.com', sub: 'cognito-sub-1' };

async function createAndActivate(
  handler: ReturnType<typeof createHandler>,
  options: { mode?: 'teacher' | 'family'; dailyBookLimit?: number; label?: string } = {},
) {
  const codeRes = await handler(
    makeEvent({
      method: 'POST',
      path: '/admin/codes',
      adminClaims: ADMIN_CLAIMS,
      body: {
        mode: options.mode ?? 'teacher',
        dailyBookLimit: options.dailyBookLimit ?? 10,
        label: options.label ?? 'Classroom A',
      },
    }),
  );
  expect(codeRes.statusCode).toBe(201);
  const { code } = parseJson<{ code: string }>(codeRes);

  const actRes = await handler(
    makeEvent({
      method: 'POST',
      path: '/activate',
      body: { code, label: options.label ?? 'Classroom A', email: 'organizer@example.com', appVersion: '2.0.0', os: 'darwin' },
    }),
  );
  expect(actRes.statusCode).toBe(200);
  const activated = parseJson<{
    installationId: string;
    token: string;
    mode: string;
    label: string;
    quota: { books: { used: number; limit: number }; secondary: { used: number; limit: number } };
  }>(actRes);

  return { code, ...activated };
}

describe('Bushi Books v2 Cloud Backend API', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Auth sanity checks', () => {
    it('allows unauthenticated GET /health and rejects unauthenticated client/admin routes', async () => {
      const store = new InMemoryBushiStore();
      const provider = makeMockProvider();
      const fixedNow = new Date('2026-11-29T12:00:00.000Z');
      const handler = createHandler({
        store,
        provider,
        adminEmails: ['owner@example.com'],
        now: () => fixedNow,
      });

      const healthRes = await handler(makeEvent({ method: 'GET', path: '/health' }));
      expect(healthRes.statusCode).toBe(200);
      expect(parseJson(healthRes)).toEqual({ status: 'ok', time: fixedNow.toISOString() });

      // Client routes require valid bearer token
      for (const [method, path] of [
        ['GET', '/config'],
        ['POST', '/generate'],
        ['POST', '/skills/compile'],
        ['POST', '/events'],
      ] as const) {
        const missingRes = await handler(makeEvent({ method, path }));
        expect(missingRes.statusCode).toBe(401);

        const invalidRes = await handler(
          makeEvent({ method, path, headers: { authorization: 'Bearer bb_inst_invalid_token' } }),
        );
        expect(invalidRes.statusCode).toBe(401);
      }

      // Admin routes require Cognito JWT claims and matching adminEmails
      const noClaimsRes = await handler(makeEvent({ method: 'GET', path: '/admin/summary' }));
      expect(noClaimsRes.statusCode).toBe(401);

      const wrongEmailRes = await handler(
        makeEvent({
          method: 'GET',
          path: '/admin/summary',
          adminClaims: { email: 'stranger@example.com', sub: 's2' },
        }),
      );
      expect(wrongEmailRes.statusCode).toBe(403);

      const allowedRes = await handler(
        makeEvent({
          method: 'GET',
          path: '/admin/summary',
          adminClaims: ADMIN_CLAIMS,
        }),
      );
      expect(allowedRes.statusCode).toBe(200);
    });
  });

  it('includes pilot overview metrics and per-installation daily quota usage in the admin summary', async () => {
    const fixedNow = new Date('2026-11-29T10:00:00.000Z');
    const store = new InMemoryBushiStore();
    const provider = makeMockProvider(async (req) => {
      if (req.bookId === 'book-failed') {
        throw new Error('Provider timeout while processing request.');
      }
      return {
        model: 'qwen-test',
        text: 'Generated successfully.',
        inputTokens: 20,
        outputTokens: 30,
        cachedTokens: 5,
        providerRequestId: 'req-summary-test',
      };
    });
    const handler = createHandler({ store, provider, now: () => fixedNow });
    const { installationId, token } = await createAndActivate(handler, { label: 'Teacher 01' });
    const headers = { authorization: `Bearer ${token}` };

    const generate = (task: string, bookId: string) =>
      handler(makeEvent({
        method: 'POST',
        path: '/generate',
        headers,
        body: {
          task,
          bookId,
          messages: [{ role: 'user', content: 'Create a short learning story.' }],
        },
      }));

    expect((await generate('outline', 'book-1')).statusCode).toBe(200);
    expect((await generate('story', 'book-1')).statusCode).toBe(200);
    expect((await generate('story', 'book-failed')).statusCode).toBe(502);
    expect((await generate('page_image', 'book-2')).statusCode).toBe(200);

    const summaryRes = await handler(makeEvent({
      method: 'GET',
      path: '/admin/summary',
      adminClaims: ADMIN_CLAIMS,
    }));
    expect(summaryRes.statusCode).toBe(200);

    const summary = parseJson<{
      overview: {
        todayUtc: string;
        booksGeneratedToday: number;
        aiCallsToday: number;
        errorsLast24Hours: number;
      };
      groups: {
        list: Array<{
          activationGroupId: string;
          todayQuota: {
            books: { used: number; limit: number };
            secondary: { used: number; limit: number };
          };
          installations: Array<{ installationId: string }>;
        }>;
      };
      usage: {
        recentErrors: Array<{ errorMessage?: string; errorCode?: string }>;
      };
    }>(summaryRes);

    expect(summary.overview).toEqual({
      todayUtc: '2026-11-29',
      booksGeneratedToday: 1,
      aiCallsToday: 4,
      errorsLast24Hours: 1,
    });
    expect(summary.groups.list).toHaveLength(1);
    expect(summary.groups.list[0].todayQuota).toEqual({
      books: { used: 2, limit: 10 },
      secondary: { used: 1, limit: 30 },
    });
    expect(summary.groups.list[0].installations).toEqual([expect.objectContaining({ installationId })]);
    expect(summary.usage.recentErrors).toHaveLength(1);
    expect(summary.usage.recentErrors[0].errorMessage).toContain('Provider timeout');
  });

  it('1. One activation code registers multiple devices with distinct credentials', async () => {
    const store = new InMemoryBushiStore();
    const provider = makeMockProvider();
    const handler = createHandler({ store, provider, now: () => new Date('2026-11-29T10:00:00.000Z') });

    const codeRes = await handler(
      makeEvent({
        method: 'POST',
        path: '/admin/codes',
        adminClaims: ADMIN_CLAIMS,
        body: { mode: 'family', dailyBookLimit: 10, label: 'Family 1' },
      }),
    );
    expect(codeRes.statusCode).toBe(201);
    const { code } = parseJson<{ code: string }>(codeRes);
    expect(code).toMatch(/^BUSHI-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const firstActivate = await handler(
      makeEvent({
        method: 'POST',
        path: '/activate',
        body: { code, label: 'Family iPad', email: 'parent@example.com' },
      }),
    );
    expect(firstActivate.statusCode).toBe(200);
    const firstBody = parseJson<{
      installationId: string;
      token: string;
      mode: string;
      activationGroupId: string;
      quota: { books: { used: number; limit: number } };
    }>(firstActivate);
    expect(firstBody.installationId).toMatch(/^inst_/);
    expect(firstBody.token).toMatch(/^bb_inst_/);
    expect(firstBody.mode).toBe('family');
    expect(firstBody.activationGroupId).toMatch(/^grp_/);
    expect(firstBody.quota.books).toEqual({ used: 0, limit: 10 });

    const secondActivate = await handler(
      makeEvent({
        method: 'POST',
        path: '/activate',
        body: { code, displayName: 'Second Device', email: 'parent@example.com' },
      }),
    );
    expect(secondActivate.statusCode).toBe(200);
    const secondBody = parseJson<{ installationId: string; token: string; activationGroupId: string }>(secondActivate);
    expect(secondBody.installationId).not.toBe(firstBody.installationId);
    expect(secondBody.token).not.toBe(firstBody.token);
    expect(secondBody.activationGroupId).toBe(firstBody.activationGroupId);
  });

  it('2. Revoked installation is blocked with 403 on all client routes', async () => {
    const store = new InMemoryBushiStore();
    const provider = makeMockProvider();
    const handler = createHandler({ store, provider, now: () => new Date('2026-11-29T10:00:00.000Z') });

    const { installationId, token } = await createAndActivate(handler);

    const revokeRes = await handler(
      makeEvent({
        method: 'PUT',
        path: `/admin/installations/${installationId}`,
        adminClaims: ADMIN_CLAIMS,
        body: { revoked: true },
      }),
    );
    expect(revokeRes.statusCode).toBe(200);
    expect(parseJson<{ installation: { revoked: boolean } }>(revokeRes).installation.revoked).toBe(true);

    const authHeaders = { authorization: `Bearer ${token}` };

    const configRes = await handler(makeEvent({ method: 'GET', path: '/config', headers: authHeaders }));
    expect(configRes.statusCode).toBe(403);
    expect(parseJson<{ error: { code: string } }>(configRes).error.code).toBe('revoked');

    const generateRes = await handler(
      makeEvent({
        method: 'POST',
        path: '/generate',
        headers: authHeaders,
        body: { task: 'outline', bookId: 'book-1', messages: [{ role: 'user', content: 'hi' }] },
      }),
    );
    expect(generateRes.statusCode).toBe(403);

    const compileRes = await handler(
      makeEvent({
        method: 'POST',
        path: '/skills/compile',
        headers: authHeaders,
        body: { rawText: 'Teach patience in a gentle story.' },
      }),
    );
    expect(compileRes.statusCode).toBe(403);

    const eventsRes = await handler(
      makeEvent({
        method: 'POST',
        path: '/events',
        headers: authHeaders,
        body: { events: [{ eventId: 'ev-1', type: 'app.open', timestamp: '2026-11-29T10:00:00.000Z' }] },
      }),
    );
    expect(eventsRes.statusCode).toBe(403);
  });

  it('3. Enforces daily 10-book UTC quota while allowing retries/resumes of already-started bookIds', async () => {
    const fixedDate = new Date('2026-11-29T14:00:00.000Z');
    vi.useFakeTimers();
    vi.setSystemTime(fixedDate);

    const store = new InMemoryBushiStore();
    const provider = makeMockProvider();
    const handler = createHandler({ store, provider, now: () => new Date() });

    const { token } = await createAndActivate(handler, { dailyBookLimit: 10 });
    const headers = { authorization: `Bearer ${token}` };

    for (let i = 1; i <= 10; i++) {
      const res = await handler(
        makeEvent({
          method: 'POST',
          path: '/generate',
          headers,
          body: { task: 'outline', bookId: `book-${i}`, messages: [{ role: 'user', content: `Book ${i}` }] },
        }),
      );
      expect(res.statusCode).toBe(200);
      const body = parseJson<{ quota: { books: { used: number; limit: number } } }>(res);
      expect(body.quota.books).toEqual({ used: i, limit: 10 });
    }

    // 11th distinct bookId is rejected with 429 and quota payload
    const eleventhRes = await handler(
      makeEvent({
        method: 'POST',
        path: '/generate',
        headers,
        body: { task: 'outline', bookId: 'book-11', messages: [{ role: 'user', content: 'Book 11' }] },
      }),
    );
    expect(eleventhRes.statusCode).toBe(429);
    const eleventhBody = parseJson<{
      error: { code: string; message: string };
      quota: { kind: string; books: { used: number; limit: number }; utcDate: string; resetsAt: string };
    }>(eleventhRes);
    expect(eleventhBody.error.code).toBe('quota_exceeded');
    expect(eleventhBody.quota.kind).toBe('books');
    expect(eleventhBody.quota.books).toEqual({ used: 10, limit: 10 });
    expect(eleventhBody.quota.utcDate).toBe('2026-11-29');

    // Retrying/resuming an already-started bookId (story or outline) succeeds without consuming another slot
    const resumeRes = await handler(
      makeEvent({
        method: 'POST',
        path: '/generate',
        headers,
        body: { task: 'story', bookId: 'book-1', messages: [{ role: 'user', content: 'Continue book 1' }] },
      }),
    );
    expect(resumeRes.statusCode).toBe(200);
    const resumeBody = parseJson<{ quota: { books: { used: number; limit: number } } }>(resumeRes);
    expect(resumeBody.quota.books).toEqual({ used: 10, limit: 10 });
  });

  it('4. GET /config returns 200 with etag, 304 on If-None-Match (both casings), and updated version after PUT /admin/config', async () => {
    const store = new InMemoryBushiStore();
    const provider = makeMockProvider();
    const handler = createHandler({ store, provider, now: () => new Date('2026-11-29T10:00:00.000Z') });

    const { token } = await createAndActivate(handler);

    const firstRes = await handler(
      makeEvent({
        method: 'GET',
        path: '/config',
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(firstRes.statusCode).toBe(200);
    const etag = firstRes.headers?.etag;
    expect(etag).toBeTruthy();
    const firstBody = parseJson<{ config: { version: number } }>(firstRes);
    expect(firstBody.config.version).toBe(1);

    // Lowercase if-none-match
    const notModLower = await handler(
      makeEvent({
        method: 'GET',
        path: '/config',
        headers: { authorization: `Bearer ${token}`, 'if-none-match': etag! },
      }),
    );
    expect(notModLower.statusCode).toBe(304);

    // Mixed-case If-None-Match
    const notModMixed = await handler(
      makeEvent({
        method: 'GET',
        path: '/config',
        headers: { authorization: `Bearer ${token}`, 'If-None-Match': etag! },
      }),
    );
    expect(notModMixed.statusCode).toBe(304);

    // PUT /admin/config with Cognito JWT claims and NO installation bearer token
    const putRes = await handler(
      makeEvent({
        method: 'PUT',
        path: '/admin/config',
        adminClaims: ADMIN_CLAIMS,
        body: {
          features: { allowCustomSkills: false, maxActiveCustomSkillsPerBook: 2 },
        },
      }),
    );
    expect(putRes.statusCode).toBe(200);
    const putBody = parseJson<{ config: { version: number; features: { allowCustomSkills: boolean } } }>(putRes);
    expect(putBody.config.version).toBe(2);
    expect(putBody.config.features.allowCustomSkills).toBe(false);

    // Client GET /config with old ETag now returns 200 with updated version
    const updatedRes = await handler(
      makeEvent({
        method: 'GET',
        path: '/config',
        headers: { authorization: `Bearer ${token}`, 'If-None-Match': etag! },
      }),
    );
    expect(updatedRes.statusCode).toBe(200);
    expect(updatedRes.headers?.etag).not.toBe(etag);
    const updatedBody = parseJson<{ config: { version: number; features: { allowCustomSkills: boolean } } }>(
      updatedRes,
    );
    expect(updatedBody.config.version).toBe(2);
    expect(updatedBody.config.features.allowCustomSkills).toBe(false);
  });

  it('5. POST /skills/compile compiles plain text via mock provider and records TeacherSkillLogRecord', async () => {
    const store = new InMemoryBushiStore();
    const provider = makeMockProvider();
    const handler = createHandler({ store, provider, now: () => new Date('2026-11-29T10:00:00.000Z') });

    const { installationId, token } = await createAndActivate(handler, { mode: 'teacher', label: 'Ms. Nadia' });

    const compileRes = await handler(
      makeEvent({
        method: 'POST',
        path: '/skills/compile',
        headers: { authorization: `Bearer ${token}` },
        body: { rawText: 'Teach children to share toys kindly with classmates.' },
      }),
    );
    expect(compileRes.statusCode).toBe(200);
    const compileBody = parseJson<{
      skillId: string;
      compiled: { title: string; instruction: string };
      model: string;
    }>(compileRes);
    expect(compileBody.skillId).toMatch(/^skill_/);
    expect(compileBody.compiled.title).toBe('Kindness & Sharing');
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0].task).toBe('skill_compile');

    const storedLogs = await store.listTeacherSkillLogs();
    expect(storedLogs).toHaveLength(1);
    expect(storedLogs[0]).toMatchObject({
      installationId,
      installationLabel: 'Ms. Nadia',
      mode: 'teacher',
      action: 'compile',
      skillId: compileBody.skillId,
      rawText: 'Teach children to share toys kindly with classmates.',
    });

    const summaryRes = await handler(
      makeEvent({
        method: 'GET',
        path: '/admin/summary',
        adminClaims: ADMIN_CLAIMS,
      }),
    );
    expect(summaryRes.statusCode).toBe(200);
    const summaryBody = parseJson<{ teacherSkillLogs: Array<{ skillId?: string }> }>(summaryRes);
    expect(summaryBody.teacherSkillLogs).toHaveLength(1);
    expect(summaryBody.teacherSkillLogs[0].skillId).toBe(compileBody.skillId);
  });

  it('6. POST /events deduplicates repeated eventIds and redacts secrets in stored payloads', async () => {
    const store = new InMemoryBushiStore();
    const provider = makeMockProvider();
    const handler = createHandler({ store, provider, now: () => new Date('2026-11-29T10:00:00.000Z') });

    const { token } = await createAndActivate(handler);
    const headers = { authorization: `Bearer ${token}` };

    const batch1 = await handler(
      makeEvent({
        method: 'POST',
        path: '/events',
        headers,
        body: {
          events: [
            {
              eventId: 'evt-1',
              type: 'book.error',
              timestamp: '2026-11-29T09:55:00.000Z',
              payload: {
                message: 'Failed with key sk-1234567890abcdef1234 and token bb_inst_secret_token_999',
                nested: { apiKey: 'sk-anotherSecretKey12345' },
              },
            },
            {
              eventId: 'evt-1', // duplicate within same batch
              type: 'book.error',
              timestamp: '2026-11-29T09:55:00.000Z',
            },
            {
              eventId: 'evt-2',
              type: 'book.completed',
              timestamp: '2026-11-29T09:56:00.000Z',
              payload: { bookId: 'book-42' },
            },
          ],
        },
      }),
    );
    expect(batch1.statusCode).toBe(200);
    expect(parseJson(batch1)).toEqual({ inserted: 2, duplicates: 0 });

    // Replay one existing eventId + one new eventId
    const batch2 = await handler(
      makeEvent({
        method: 'POST',
        path: '/events',
        headers,
        body: {
          events: [
            { eventId: 'evt-1', type: 'book.error', timestamp: '2026-11-29T09:55:00.000Z' },
            { eventId: 'evt-3', type: 'app.open', timestamp: '2026-11-29T09:57:00.000Z' },
          ],
        },
      }),
    );
    expect(batch2.statusCode).toBe(200);
    expect(parseJson(batch2)).toEqual({ inserted: 1, duplicates: 1 });

    const storedEvents = await store.listTelemetryEvents();
    expect(storedEvents).toHaveLength(3);
    const evt1 = storedEvents.find((e) => e.eventId === 'evt-1');
    expect(evt1).toBeDefined();
    const serialized = JSON.stringify(evt1?.payload ?? {});
    expect(serialized).not.toContain('sk-1234567890abcdef1234');
    expect(serialized).not.toContain('bb_inst_secret_token_999');
    expect(serialized).not.toContain('sk-anotherSecretKey12345');
  });

  it('7. matchVerifiedReferences matches سيارة / food / bedtime and returns verbatim entries with citations', () => {
    const refs = defaultServerConfig().verifiedReferences;
    expect(refs).toEqual(DEFAULT_VERIFIED_REFERENCES);

    const carMatches = matchVerifiedReferences(refs, {
      includeDua: true,
      queryText: 'قصة عن ركوب سيارة جديدة',
    });
    expect(carMatches).toHaveLength(1);
    expect(carMatches[0].id).toBe('dua-riding-vehicle');
    expect(carMatches[0].arabic).toBe(
      'بِسْمِ اللَّهِ، الْحَمْدُ لِلَّهِ، سُبْحَانَ الَّذِي سَخَّرَ لَنَا هَذَا وَمَا كُنَّا لَهُ مُقْرِنِينَ، وَإِنَّا إِلَى رَبِّنَا لَمُنْقَلِبُونَ',
    );
    expect(carMatches[0].source).toContain('حصن المسلم');

    const foodMatches = matchVerifiedReferences(refs, {
      includeDua: true,
      queryText: 'A warm story about sharing food at dinner',
    });
    expect(foodMatches).toHaveLength(1);
    expect(foodMatches[0].id).toBe('dua-food-before');
    expect(foodMatches[0].arabic).toBe('بِسْمِ اللَّهِ');
    expect(foodMatches[0].source).toBe('رواه البخاري ومسلم — حصن المسلم');

    const foodGratitudeMatches = matchVerifiedReferences(refs, {
      includeDua: true,
      queryText: 'gratitude for food',
    });
    expect(foodGratitudeMatches).toHaveLength(1);
    expect(foodGratitudeMatches[0].id).toBe('dua-food-after');
    expect(foodGratitudeMatches[0].source).toContain('حصن المسلم');

    const foodToddlerMatches = matchVerifiedReferences(refs, {
      includeDua: true,
      queryText: 'food',
      ageBand: 'toddler',
    });
    expect(foodToddlerMatches).toHaveLength(1);
    expect(foodToddlerMatches[0].id).toBe('dua-food-before');
    expect(foodToddlerMatches[0].arabic).toBe('بِسْمِ اللَّهِ');
    expect(foodToddlerMatches[0].source).toBe('رواه البخاري ومسلم — حصن المسلم');

    const bedtimeMatches = matchVerifiedReferences(refs, {
      includeDua: true,
      includeHadith: true,
      queryText: 'A calm bedtime story before sleep',
    });
    expect(bedtimeMatches.length).toBeGreaterThanOrEqual(1);
    expect(bedtimeMatches[0].id).toBe('dua-sleep');
    expect(bedtimeMatches[0].arabic).toBe('بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا');
    expect(bedtimeMatches[0].source).toBe('رواه البخاري — حصن المسلم');
  });

  it('8. POST /generate with task explain uses a secondary op and does not consume a book slot', async () => {
    const store = new InMemoryBushiStore();
    const provider = makeMockProvider();
    const handler = createHandler({ store, provider, now: () => new Date('2026-11-29T10:00:00.000Z') });

    const { token } = await createAndActivate(handler, { dailyBookLimit: 1 });
    const headers = { authorization: `Bearer ${token}` };

    const explainRes = await handler(
      makeEvent({
        method: 'POST',
        path: '/generate',
        headers,
        body: {
          task: 'explain',
          messages: [{ role: 'user', content: 'Explain the word سَخَّرَ for a child.' }],
        },
      }),
    );
    expect(explainRes.statusCode).toBe(200);
    const explainBody = parseJson<{
      text: string;
      quota: { books: { used: number; limit: number }; secondary: { used: number; limit: number } };
    }>(explainRes);
    expect(explainBody.quota.books).toEqual({ used: 0, limit: 1 });
    expect(explainBody.quota.secondary.used).toBe(1);
    expect(provider.calls[0].task).toBe('explain');
  });

  it('9. PUT /admin/config rejects http:// alibabaBaseUrl and task models missing from allowedModels', async () => {
    const store = new InMemoryBushiStore();
    const provider = makeMockProvider();
    const handler = createHandler({ store, provider, now: () => new Date('2026-11-29T10:00:00.000Z') });
    const baseRouting = defaultServerConfig().routing;

    const httpRes = await handler(
      makeEvent({
        method: 'PUT',
        path: '/admin/config',
        adminClaims: ADMIN_CLAIMS,
        body: {
          routing: {
            ...baseRouting,
            alibabaBaseUrl: 'http://dashscope.aliyuncs.com/compatible-mode/v1',
          },
        },
      }),
    );
    expect(httpRes.statusCode).toBe(400);
    expect(parseJson<{ error: { code: string } }>(httpRes).error.code).toBe('invalid_config');

    const unlistedModelRes = await handler(
      makeEvent({
        method: 'PUT',
        path: '/admin/config',
        adminClaims: ADMIN_CLAIMS,
        body: {
          routing: {
            ...baseRouting,
            storyModel: 'qwen-unlisted-model',
          },
        },
      }),
    );
    expect(unlistedModelRes.statusCode).toBe(400);
    expect(parseJson<{ error: { code: string } }>(unlistedModelRes).error.code).toBe('invalid_config');
  });

  describe('POST /generate idempotency and GET recovery', () => {
    it('returns a completed result without a second provider call or secondary quota charge', async () => {
      const store = new InMemoryBushiStore();
      const provider = makeMockProvider();
      const handler = createHandler({ store, provider, now: () => new Date('2026-12-01T10:00:00.000Z') });
      const { token } = await createAndActivate(handler);
      const headers = { authorization: `Bearer ${token}`, 'x-idempotency-key': 'page-image-replay-01' };
      const body = { task: 'page_image', bookId: 'book-1', prompt: 'A moonlit garden.' };

      const first = await handler(makeEvent({ method: 'POST', path: '/generate', headers, body }));
      const second = await handler(makeEvent({ method: 'POST', path: '/generate', headers, body }));

      expect(first.statusCode).toBe(200);
      expect(second.statusCode).toBe(200);
      expect(parseJson(second)).toEqual(parseJson(first));
      expect(provider.calls).toHaveLength(1);
      expect((await store.getDailyQuota((await store.listActivationGroups())[0].activationGroupId, '2026-12-01')).secondaryOps).toBe(1);
      expect(await store.listUsageLogs()).toHaveLength(1);

      const mismatch = await handler(makeEvent({
        method: 'POST',
        path: '/generate',
        headers,
        body: { ...body, prompt: 'A different prompt.' },
      }));
      expect(mismatch.statusCode).toBe(409);
      expect(parseJson<{ error: { code: string } }>(mismatch).error.code).toBe('idempotency_conflict');
      expect(provider.calls).toHaveLength(1);
    });

    it('reclaims a failed provider attempt using the same key', async () => {
      let calls = 0;
      const store = new InMemoryBushiStore();
      const provider = makeMockProvider(async () => {
        calls += 1;
        if (calls === 1) throw new Error('temporary provider outage');
        return { model: 'gemini-3.8-flash', text: 'Recovered result', inputTokens: 8, outputTokens: 5, cachedTokens: 0 };
      });
      const handler = createHandler({ store, provider, now: () => new Date('2026-12-01T11:00:00.000Z') });
      const { token } = await createAndActivate(handler);
      const headers = { authorization: `Bearer ${token}`, 'x-idempotency-key': 'story-retry-key-01' };
      const body = { task: 'outline', bookId: 'book-retry', messages: [{ role: 'user', content: 'A fox learns patience.' }] };

      const failed = await handler(makeEvent({ method: 'POST', path: '/generate', headers, body }));
      expect(failed.statusCode).toBe(502);
      expect((await store.getGeneration((await store.listInstallations())[0].installationId, 'story-retry-key-01'))?.status).toBe('failed');

      const retry = await handler(makeEvent({ method: 'POST', path: '/generate', headers, body }));
      expect(retry.statusCode).toBe(200);
      expect(parseJson<{ text: string }>(retry).text).toBe('Recovered result');
      expect(calls).toBe(2);
      expect((await store.getGeneration((await store.listInstallations())[0].installationId, 'story-retry-key-01'))?.status).toBe('completed');
    });

    it('reports running/completed GET recovery and removes claims rejected by quota', async () => {
      let finish!: (result: ProviderGenerateResult) => void;
      let markStarted!: () => void;
      const providerStarted = new Promise<void>((resolve) => { markStarted = resolve; });
      let providerCalls = 0;
      const store = new InMemoryBushiStore();
      const provider = makeMockProvider(async () => {
        providerCalls += 1;
        if (providerCalls === 1) {
          markStarted();
          return new Promise((resolve) => { finish = resolve; });
        }
        return { model: 'gemini-3.8-flash', text: 'Quota fixture result', inputTokens: 3, outputTokens: 2, cachedTokens: 0 };
      });
      const handler = createHandler({ store, provider, now: () => new Date('2026-12-01T12:00:00.000Z') });
      const { installationId, token } = await createAndActivate(handler, { dailyBookLimit: 2 });
      const headers = { authorization: `Bearer ${token}`, 'x-idempotency-key': 'running-recovery-key' };
      const post = handler(makeEvent({
        method: 'POST',
        path: '/generate',
        headers,
        body: { task: 'outline', bookId: 'book-recover', messages: [{ role: 'user', content: 'A small adventure.' }] },
      }));
      await providerStarted;
      expect(finish).toBeTypeOf('function');

      const running = await handler(makeEvent({
        method: 'GET',
        path: '/generate',
        headers: { authorization: `Bearer ${token}` },
        rawQueryString: 'idempotencyKey=running-recovery-key',
      }));
      expect(running.statusCode).toBe(202);

      finish({ model: 'gemini-3.8-flash', text: 'Recovered book', inputTokens: 9, outputTokens: 4, cachedTokens: 0 });
      expect((await post).statusCode).toBe(200);

      const completed = await handler(makeEvent({
        method: 'GET',
        path: '/generate',
        headers: { authorization: `Bearer ${token}` },
        rawQueryString: 'idempotencyKey=running-recovery-key',
      }));
      expect(completed.statusCode).toBe(200);
      expect(parseJson<{ status: string; text: string }>(completed)).toMatchObject({ status: 'completed', text: 'Recovered book' });

      // Consume the second book slot, then ensure a quota-rejected claim does not stay running.
      const useSlot = await handler(makeEvent({
        method: 'POST',
        path: '/generate',
        headers: { authorization: `Bearer ${token}` },
        body: { task: 'outline', bookId: 'book-slot-used', messages: [{ role: 'user', content: 'One.' }] },
      }));
      expect(useSlot.statusCode).toBe(200);
      const quotaDenied = await handler(makeEvent({
        method: 'POST',
        path: '/generate',
        headers: { authorization: `Bearer ${token}`, 'x-idempotency-key': 'quota-cleanup-key' },
        body: { task: 'outline', bookId: 'book-over-limit', messages: [{ role: 'user', content: 'Two.' }] },
      }));
      expect(quotaDenied.statusCode).toBe(429);
      expect(await store.getGeneration(installationId, 'quota-cleanup-key')).toBeNull();
    });


    it('returns 400 for missing and 404 for unknown or expired recovery keys', async () => {
      const store = new InMemoryBushiStore();
      const provider = makeMockProvider();
      const handler = createHandler({ store, provider, now: () => new Date('2026-12-01T12:00:00.000Z') });
      const { installationId, token } = await createAndActivate(handler);
      const headers = { authorization: `Bearer ${token}` };

      const missing = await handler(makeEvent({ method: 'GET', path: '/generate', headers }));
      expect(missing.statusCode).toBe(400);

      const unknown = await handler(makeEvent({
        method: 'GET',
        path: '/generate',
        headers,
        rawQueryString: 'idempotencyKey=unknown-recovery-key',
      }));
      expect(unknown.statusCode).toBe(404);
      expect(parseJson<{ error: { code: string } }>(unknown).error.code).toBe('generation_not_found');

      const group = (await store.listActivationGroups())[0];
      await store.claimGeneration({
        installationId,
        idempotencyKey: 'expired-recovery-key',
        activationGroupId: group.activationGroupId,
        task: 'story',
        requestHash: 'expired-request-hash',
        nowIso: '2026-11-30T12:00:00.000Z',
        leaseExpiresAtIso: '2026-11-30T12:03:00.000Z',
        expiresAtIso: '2026-12-01T11:00:00.000Z',
      });
      const expired = await handler(makeEvent({
        method: 'GET',
        path: '/generate',
        headers,
        rawQueryString: 'idempotencyKey=expired-recovery-key',
      }));
      expect(expired.statusCode).toBe(404);
      expect(parseJson<{ error: { code: string } }>(expired).error.code).toBe('generation_not_found');
      expect(provider.calls).toHaveLength(0);
    });

    it('waits for an in-flight request and attaches without executing the provider twice', async () => {
      let finish!: (result: ProviderGenerateResult) => void;
      const store = new InMemoryBushiStore();
      const provider = makeMockProvider(() => new Promise((resolve) => { finish = resolve; }));
      const handler = createHandler({ store, provider, now: () => new Date('2026-12-01T13:00:00.000Z') });
      const { token } = await createAndActivate(handler);
      const headers = { authorization: `Bearer ${token}`, 'x-idempotency-key': 'concurrent-claim-key' };
      const body = { task: 'outline', bookId: 'book-concurrent', messages: [{ role: 'user', content: 'A brave cat.' }] };
      const first = handler(makeEvent({ method: 'POST', path: '/generate', headers, body }));
      for (let i = 0; i < 20 && !finish; i += 1) await Promise.resolve();
      const second = handler(makeEvent({ method: 'POST', path: '/generate', headers, body }));
      finish({ model: 'gemini-3.8-flash', text: 'One generated story', inputTokens: 4, outputTokens: 3, cachedTokens: 0 });
      const [a, b] = await Promise.all([first, second]);
      expect(a.statusCode).toBe(200);
      expect(b.statusCode).toBe(200);
      expect(provider.calls).toHaveLength(1);
    });
  });

});
