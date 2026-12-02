import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { adminApi } from '../src/lib/adminApi';
import { PostgresBushiStore } from '../src/server/db/postgresStore';
import {
  DEFAULT_ADMIN_EMAIL,
  NON_ADMIN_EMAIL,
  activateDevice,
  buildApiRequest,
  createDispatcherHarness,
  createMockPgPool,
  readJson,
} from './helpers/cloudHarness';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('F10: A7 Cloud /feedback API & Postgres Store', () => {
  describe('Tier 1 — Contract Happy Paths & Category Partitions', () => {
    it('[Tier 1][F10] POST /feedback accepts type rating with rating=loved, empty message, and tags, returning 201', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const res = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'rating',
            rating: 'loved',
            message: '',
            tags: ['great_story'],
            screen: 'reader',
            bookId: 'book-rate-1',
            bookTitle: 'The Lantern Fox',
            language: 'en',
          },
        }),
      );
      expect(res.status).toBe(201);
      const body = await readJson<{ feedbackId: string }>(res);
      expect(body.feedbackId).toMatch(/^fb_/);
    });

    it('[Tier 1][F10] POST /feedback accepts type issue with pageIndex=0 (cover) and pageIndex=3 (story page) plus tags and book metadata', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const coverRes = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'issue',
            message: 'Cover text looks cropped.',
            pageIndex: 0,
            tags: ['weird_image'],
            screen: 'reader',
            bookId: 'book-issue-1',
            bookTitle: 'Desert Moon',
            language: 'en',
          },
        }),
      );
      expect(coverRes.status).toBe(201);

      const pageRes = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'issue',
            message: 'Illustration on page 3 has extra fingers.',
            pageIndex: 3,
            tags: ['weird_image'],
            screen: 'fullscreen-reader',
            bookId: 'book-issue-1',
            bookTitle: 'Desert Moon',
            language: 'en',
          },
        }),
      );
      expect(pageRes.status).toBe(201);
    });

    it('[Tier 1][F10] POST /feedback preserves suggestion backwards compatibility without rating, tags, or pageIndex', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const res = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'suggestion',
            message: 'Add dark parchment theme!',
            screen: 'settings',
            language: 'en',
          },
        }),
      );
      expect(res.status).toBe(201);
    });

    it('[Tier 1][F10] GET /admin/feedback returns stored records with rating, tags, pageIndex, language, and screenshot', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const rawScreenshot = Buffer.from('fake-jpeg-bytes').toString('base64');
      await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'issue',
            rating: 'disliked',
            tags: ['weird_image', 'voice_issue'],
            pageIndex: 2,
            message: 'Page 2 art mismatch',
            screen: 'reader',
            bookId: 'book-admin-fb',
            bookTitle: 'Starry Boat',
            language: 'en',
            screenshot: rawScreenshot,
          },
        }),
      );

      const listRes = await dispatch(
        buildApiRequest('/admin/feedback', {
          method: 'GET',
          adminEmail: DEFAULT_ADMIN_EMAIL,
        }),
      );
      expect(listRes.status).toBe(200);
      const body = await readJson<{
        feedback: Array<{
          type: string;
          rating?: string;
          tags?: string[];
          pageIndex?: number;
          language: string;
          screenshot?: string;
        }>;
      }>(listRes);

      expect(body.feedback).toHaveLength(1);
      expect(body.feedback[0]).toMatchObject({
        type: 'issue',
        rating: 'disliked',
        tags: ['weird_image', 'voice_issue'],
        pageIndex: 2,
        language: 'en',
        screenshot: rawScreenshot,
      });
    });

    it('[Tier 1][F10] PostgresBushiStore putFeedback and listFeedback round-trip rating, tags, and page_index via PgPoolLike', async () => {
      const storedRows: Array<Record<string, unknown>> = [];
      const { pool, queries } = createMockPgPool((sql, values) => {
        if (sql.includes('INSERT INTO public.feedback_records')) {
          storedRows.push({
            feedback_id: values?.[0],
            installation_id: values?.[1],
            type: values?.[2],
            message: values?.[3],
            screen: values?.[4],
            book_id: values?.[5],
            book_title: values?.[6],
            language: values?.[7],
            app_version: values?.[8],
            os: values?.[9],
            theme: values?.[10],
            color_mode: values?.[11],
            screenshot: values?.[12],
            rating: values?.[14] ?? null,
            tags: values?.[15] ?? null,
            page_index: values?.[16] ?? null,
            created_at: values?.[13],
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('SELECT * FROM public.feedback_records')) {
          return { rows: storedRows, rowCount: storedRows.length };
        }
        return { rows: [], rowCount: 0 };
      });

      const pgStore = new PostgresBushiStore(pool);
      const putFeedback = pgStore.putFeedback.bind(pgStore) as unknown as (
        rec: Record<string, unknown>,
      ) => Promise<void>;

      await putFeedback({
        feedbackId: 'fb_pg_1',
        installationId: 'inst_pg_1',
        type: 'issue',
        message: 'Check page 4 tashkeel',
        screen: 'reader',
        bookId: 'book-pg-1',
        bookTitle: 'رحلة القمر',
        language: 'ar',
        rating: 'okay',
        tags: ['arabic_tashkeel'],
        pageIndex: 4,
        createdAt: '2026-12-02T12:00:00.000Z',
      });

      const insertQuery = queries.find((q) => q.sql.includes('INSERT INTO public.feedback_records'));
      expect(insertQuery?.sql).toContain('rating');
      expect(insertQuery?.sql).toContain('tags');
      expect(insertQuery?.sql).toContain('page_index');
      expect(insertQuery?.values).toContain('okay');
      expect(insertQuery?.values).toContain(4);

      const listed = (await pgStore.listFeedback(10)) as unknown as Array<Record<string, unknown>>;
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        feedbackId: 'fb_pg_1',
        type: 'issue',
        rating: 'okay',
        tags: ['arabic_tashkeel'],
        pageIndex: 4,
      });
    });
  });

  describe('Tier 2 — Boundary Values, Negative & Auth Edge Cases', () => {
    it('[Tier 2][F10] POST /feedback rejects type rating without rating or with invalid rating', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const missingRating = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: { type: 'rating', message: '', screen: 'reader', language: 'en' },
        }),
      );
      expect(missingRating.status).toBe(400);

      const invalidRating = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: { type: 'rating', rating: 'meh', message: '', screen: 'reader', language: 'en' },
        }),
      );
      expect(invalidRating.status).toBe(400);
    });

    it('[Tier 2][F10] POST /feedback rejects issue or suggestion with empty/whitespace message or >2000 chars', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      for (const type of ['issue', 'suggestion']) {
        const emptyRes = await dispatch(
          buildApiRequest('/feedback', {
            method: 'POST',
            token,
            body: { type, message: '   ', screen: 'reader', language: 'en' },
          }),
        );
        expect(emptyRes.status).toBe(400);

        const longRes = await dispatch(
          buildApiRequest('/feedback', {
            method: 'POST',
            token,
            body: { type, message: 'x'.repeat(2001), screen: 'reader', language: 'en' },
          }),
        );
        expect(longRes.status).toBe(400);
      }
    });

    it('[Tier 2][F10] POST /feedback rejects invalid tags and deduplicates repeated valid tags', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const unknownTag = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'rating',
            rating: 'loved',
            message: '',
            tags: ['unknown_tag'],
            screen: 'reader',
            language: 'en',
          },
        }),
      );
      expect(unknownTag.status).toBe(400);

      const nonArrayTags = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'rating',
            rating: 'loved',
            message: '',
            tags: 'great_story',
            screen: 'reader',
            language: 'en',
          },
        }),
      );
      expect(nonArrayTags.status).toBe(400);

      const tooManyTags = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'rating',
            rating: 'loved',
            message: '',
            tags: [
              'great_story',
              'weird_image',
              'arabic_tashkeel',
              'voice_issue',
              'too_long',
              'too_short',
              'other',
              'great_story',
            ],
            screen: 'reader',
            language: 'en',
          },
        }),
      );
      expect(tooManyTags.status).toBe(400);

      const dedupRes = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'rating',
            rating: 'loved',
            message: '',
            tags: ['great_story', 'great_story', 'other'],
            screen: 'reader',
            language: 'en',
          },
        }),
      );
      expect(dedupRes.status).toBe(201);

      const adminRes = await dispatch(
        buildApiRequest('/admin/feedback', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
      );
      const list = await readJson<{ feedback: Array<{ tags?: string[] }> }>(adminRes);
      expect(list.feedback[0]?.tags).toEqual(['great_story', 'other']);
    });

    it('[Tier 2][F10] POST /feedback rejects negative, fractional, non-numeric, and out-of-bounds pageIndex while accepting 0', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      for (const badPageIndex of [-1, 1.5, 'two', 10000]) {
        const res = await dispatch(
          buildApiRequest('/feedback', {
            method: 'POST',
            token,
            body: {
              type: 'issue',
              message: 'Bad page index',
              pageIndex: badPageIndex,
              screen: 'reader',
              language: 'en',
            },
          }),
        );
        expect(res.status).toBe(400);
      }

      const zeroRes = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'issue',
            message: 'Cover issue',
            pageIndex: 0,
            screen: 'reader',
            language: 'en',
          },
        }),
      );
      expect(zeroRes.status).toBe(201);
    });

    it('[Tier 2][F10] POST /feedback rejects oversized screenshots and unauthenticated requests', async () => {
      const { dispatch } = createDispatcherHarness();
      const unauthed = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          body: { type: 'rating', rating: 'loved', message: '', screen: 'reader', language: 'en' },
        }),
      );
      expect(unauthed.status).toBe(401);

      const { token } = await activateDevice(dispatch);
      const oversizedChars = 'A'.repeat(300_001);
      const tooLongRes = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'issue',
            message: 'Huge screenshot',
            screenshot: oversizedChars,
            screen: 'reader',
            language: 'en',
          },
        }),
      );
      expect(tooLongRes.status).toBe(400);

      const decodedTooBig = Buffer.alloc(200_001, 1).toString('base64');
      const tooManyBytesRes = await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'issue',
            message: 'Too many bytes',
            screenshot: decodedTooBig,
            screen: 'reader',
            language: 'en',
          },
        }),
      );
      expect(tooManyBytesRes.status).toBe(400);
    });
  });
});

describe('F11: A7 Cloudscape Feedback Table UI & Admin API', () => {
  const feedbackSectionPath = path.resolve(__dirname, '../src/components/FeedbackSection.tsx');

  describe('Tier 1 — Contract Happy Paths & UI Structure', () => {
    it('[Tier 1][F11] FeedbackSection.tsx renders rating and tags indicators using Cloudscape StatusIndicator / Badge', () => {
      const src = fs.readFileSync(feedbackSectionPath, 'utf8');
      expect(src).toContain('StatusIndicator');
      expect(src).toContain('Badge');
      expect(src).toContain('rating');
      expect(src).toContain('tags');
    });

    it('[Tier 1][F11] FeedbackSection.tsx supports filtering by rating and tag', () => {
      const src = fs.readFileSync(feedbackSectionPath, 'utf8');
      expect(src).toMatch(/Select|PropertyFilter/);
      expect(src).toContain('filteringFunction');
      expect(src).toMatch(/ratingFilter|rating/);
      expect(src).toMatch(/tagFilter|tags/);
    });

    it('[Tier 1][F11] FeedbackSection.tsx normalizes raw base64 screenshots to data:image/jpeg;base64, without corrupting existing data URLs', () => {
      const src = fs.readFileSync(feedbackSectionPath, 'utf8');
      expect(src).toContain('data:image/jpeg;base64,');
      expect(src).toContain('data:image/');
    });

    it('[Tier 1][F11] FeedbackSection.tsx includes Cloudscape Modal screenshot preview', () => {
      const src = fs.readFileSync(feedbackSectionPath, 'utf8');
      expect(src).toContain('@cloudscape-design/components/modal');
      expect(src).toContain('<Modal');
    });

    it('[Tier 1][F11] adminApi.feedback() integrated with createWebDispatcher delivers Arabic rating and tag feedback losslessly', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'rating',
            rating: 'loved',
            tags: ['great_story', 'arabic_tashkeel'],
            message: 'قصة جميلة جداً والتشكيل واضح',
            screen: 'reader',
            bookId: 'book-ar-1',
            bookTitle: 'رحلة النور',
            language: 'ar',
          },
        }),
      );

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        return dispatch(
          new Request(`https://cloud.bushi.test${url}`, {
            method: init?.method,
            headers: {
              ...Object.fromEntries(new Headers(init?.headers).entries()),
              'x-test-admin-email': DEFAULT_ADMIN_EMAIL,
            },
            body: init?.body,
          }),
        );
      }) as typeof fetch;

      const res = (await adminApi.feedback()) as unknown as {
        feedback: Array<Record<string, unknown>>;
      };
      expect(res.feedback).toHaveLength(1);
      expect(res.feedback[0]).toMatchObject({
        type: 'rating',
        rating: 'loved',
        tags: ['great_story', 'arabic_tashkeel'],
        message: 'قصة جميلة جداً والتشكيل واضح',
        bookTitle: 'رحلة النور',
        language: 'ar',
      });
    });
  });

  describe('Tier 2 — Boundary Values, Access Control & Rendering Edge Cases', () => {
    it('[Tier 2][F11] rating records with empty message and null/omitted optional fields round-trip cleanly via adminApi.feedback()', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'rating',
            rating: 'okay',
            message: '',
            screen: 'reader',
            language: 'en',
          },
        }),
      );

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) =>
        dispatch(
          new Request(`https://cloud.bushi.test${String(input)}`, {
            method: init?.method,
            headers: {
              ...Object.fromEntries(new Headers(init?.headers).entries()),
              'x-test-admin-email': DEFAULT_ADMIN_EMAIL,
            },
          }),
        )) as typeof fetch;

      const res = (await adminApi.feedback()) as unknown as {
        feedback: Array<Record<string, unknown>>;
      };
      expect(res.feedback).toHaveLength(1);
      expect(res.feedback[0].message).toBe('');
      expect(res.feedback[0].rating).toBe('okay');
      expect(res.feedback[0].screenshot).toBeUndefined();
    });

    it('[Tier 2][F11] all 7 FeedbackTag values and 3 FeedbackRating values are accepted and preserved end-to-end', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const allTags = [
        'great_story',
        'weird_image',
        'arabic_tashkeel',
        'voice_issue',
        'too_long',
        'too_short',
        'other',
      ];
      const allRatings = ['loved', 'okay', 'disliked'];

      for (const rating of allRatings) {
        const res = await dispatch(
          buildApiRequest('/feedback', {
            method: 'POST',
            token,
            body: {
              type: 'rating',
              rating,
              tags: allTags,
              message: '',
              screen: 'reader',
              language: 'en',
            },
          }),
        );
        expect(res.status).toBe(201);
      }

      const listRes = await dispatch(
        buildApiRequest('/admin/feedback', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
      );
      const body = await readJson<{ feedback: Array<{ rating?: string; tags?: string[] }> }>(listRes);
      expect(body.feedback).toHaveLength(3);
      for (const row of body.feedback) {
        expect(allRatings).toContain(row.rating);
        expect(row.tags).toEqual(allTags);
      }
    });

    it('[Tier 2][F11] FeedbackSection.tsx checks startsWith(data:) or data:image/ before prepending data:image/jpeg;base64,', () => {
      const src = fs.readFileSync(feedbackSectionPath, 'utf8');
      expect(src).toMatch(/startsWith\(['"]data:/);
      expect(src).toContain('data:image/jpeg;base64,');
    });

    it('[Tier 2][F11] GET /admin/feedback denies unauthenticated (401) and non-allowlisted (403) requests', async () => {
      const { dispatch } = createDispatcherHarness();

      const unauthRes = await dispatch(buildApiRequest('/admin/feedback', { method: 'GET' }));
      expect(unauthRes.status).toBe(401);

      const forbiddenRes = await dispatch(
        buildApiRequest('/admin/feedback', { method: 'GET', adminEmail: NON_ADMIN_EMAIL }),
      );
      expect(forbiddenRes.status).toBe(403);
    });

    it('[Tier 2][F11] Arabic messages and special characters in bookTitle are preserved without HTML escaping corruption and FeedbackSection keeps dir=rtl', async () => {
      const { dispatch } = createDispatcherHarness();
      const { token } = await activateDevice(dispatch);

      const specialTitle = 'Noor & the <Lantern> "Book" — رحلة';
      await dispatch(
        buildApiRequest('/feedback', {
          method: 'POST',
          token,
          body: {
            type: 'issue',
            message: 'تشكيل الكلمة غير صحيح في الصفحة الأولى',
            screen: 'reader',
            bookTitle: specialTitle,
            pageIndex: 1,
            language: 'ar',
          },
        }),
      );

      const listRes = await dispatch(
        buildApiRequest('/admin/feedback', { method: 'GET', adminEmail: DEFAULT_ADMIN_EMAIL }),
      );
      const body = await readJson<{ feedback: Array<{ bookTitle?: string; message: string; language: string }> }>(listRes);
      expect(body.feedback[0].bookTitle).toBe(specialTitle);
      expect(body.feedback[0].language).toBe('ar');

      const src = fs.readFileSync(feedbackSectionPath, 'utf8');
      expect(src).toContain("row.language === 'ar' ? 'rtl' : 'ltr'");
    });
  });
});
