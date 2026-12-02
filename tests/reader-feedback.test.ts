import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CloudApiError,
  CloudClient,
  CloudRevokedError,
  type CloudHttpResponse,
  type FetchLike,
} from '../src/main/cloud/cloudClient';
import { createServices, registerIpc } from '../src/main/ipc';
import type { SecretStorageAdapter } from '../src/main/security/secrets';
import {
  enqueueFeedback,
  loadPendingFeedback,
  removePendingFeedback,
  type PendingFeedback,
} from '../src/main/store/feedbackQueue';
import { assetUrl } from '../src/shared/ipc';
import {
  buildIssueFeedbackMessage,
  canRegeneratePageArt,
  extractSheetTargets,
  extractSpreadTargets,
  hasRatedBook,
  isValidFeedbackPageIndex,
  markBookRated,
  RATED_STORAGE_KEY_PREFIX,
  ratedStorageKey,
  sanitizeFeedbackRating,
  sanitizeFeedbackTags,
  shouldShowRatingCard,
  type StorageLike,
} from '../src/shared/readerFeedback';
import { FEEDBACK_RATINGS, FEEDBACK_TAGS, FEEDBACK_TYPES } from '../src/shared/types';

const ipcHandlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getVersion: () => '1.0.21',
    getAppPath: () => process.cwd(),
    getPath: () => '',
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (event: unknown, payload: unknown) => Promise<unknown>) => {
      ipcHandlers.set(channel, handler);
    }),
  },
  shell: { openPath: vi.fn(async () => '') },
  systemPreferences: { askForMediaAccess: vi.fn(async () => true) },
}));

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function fakeAdapter(): SecretStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (buf) => {
      const text = buf.toString('utf8');
      if (!text.startsWith('enc:')) throw new Error('bad ciphertext');
      return text.slice(4);
    },
  };
}

function httpRes(status: number, body: unknown): CloudHttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => 'application/json' },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function fakeFetch(responses: CloudHttpResponse[]) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  const queue = [...responses];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body: init?.body ? JSON.parse(init.body) : null,
    });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected fetch call: ${url}`);
    return next;
  };
  return { fetchImpl, calls };
}

const CLOUD_BASE = 'https://cloud.example.com';

let tempRoot = '';
let previousCloudUrl: string | undefined;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'bushi-feedback-'));
  ipcHandlers.clear();
  previousCloudUrl = process.env.BUSHI_CLOUD_URL;
  process.env.BUSHI_CLOUD_URL = CLOUD_BASE;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.unstubAllGlobals();
  if (previousCloudUrl === undefined) delete process.env.BUSHI_CLOUD_URL;
  else process.env.BUSHI_CLOUD_URL = previousCloudUrl;
  rmSync(tempRoot, { recursive: true, force: true });
});

describe('readerFeedback pure helpers', () => {
  it('exposes contract constants for feedback types, ratings, and tags', () => {
    expect(FEEDBACK_TYPES).toEqual(['suggestion', 'issue', 'rating']);
    expect(FEEDBACK_RATINGS).toEqual(['loved', 'okay', 'disliked']);
    expect(FEEDBACK_TAGS).toEqual([
      'great_story',
      'weird_image',
      'arabic_tashkeel',
      'voice_issue',
      'too_long',
      'too_short',
      'other',
    ]);
  });

  it('persists and checks book rating keys safely', () => {
    const storage = memoryStorage();
    expect(ratedStorageKey('book_1')).toBe(`${RATED_STORAGE_KEY_PREFIX}book_1`);
    expect(hasRatedBook(storage, 'book_1')).toBe(false);

    expect(markBookRated(storage, 'book_1')).toBe(true);
    expect(storage.data.get('bushi-books:rated:book_1')).toBe('1');
    expect(hasRatedBook(storage, 'book_1')).toBe(true);
    expect(hasRatedBook(storage, 'book_2')).toBe(false);

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };
    expect(hasRatedBook(throwingStorage, 'book_1')).toBe(false);
    expect(markBookRated(throwingStorage, 'book_1')).toBe(false);
    expect(hasRatedBook(null, 'book_1')).toBe(false);
    expect(markBookRated(undefined, 'book_1')).toBe(false);
  });

  it('gates the end-of-book rating card to final spread of unrated non-bundled books', () => {
    const storage = memoryStorage();
    const book = { id: 'book_1', bundled: false };

    expect(shouldShowRatingCard({ book, spread: 3, totalSpreads: 4, storage })).toBe(true);
    expect(shouldShowRatingCard({ book, spread: 0, totalSpreads: 4, storage })).toBe(false);
    expect(shouldShowRatingCard({ book, spread: 2, totalSpreads: 4, storage })).toBe(false);
    expect(shouldShowRatingCard({ book: { id: 'starter_1', bundled: true }, spread: 3, totalSpreads: 4, storage })).toBe(
      false,
    );
    expect(shouldShowRatingCard({ book, spread: 0, totalSpreads: 0, storage })).toBe(false);
    expect(shouldShowRatingCard({ book, spread: 3, totalSpreads: 4, dismissed: true, storage })).toBe(false);
    expect(shouldShowRatingCard({ book, spread: 3, totalSpreads: 4, hasRated: true })).toBe(false);

    markBookRated(storage, 'book_1');
    expect(shouldShowRatingCard({ book, spread: 3, totalSpreads: 4, storage })).toBe(false);
  });

  it('hides the end-of-book rating card for zero-page or unfinished books', () => {
    const storage = memoryStorage();
    expect(
      shouldShowRatingCard({
        book: { id: 'empty_book', bundled: false, pages: [], status: 'complete' },
        spread: 0,
        totalSpreads: 1,
        storage,
      }),
    ).toBe(false);
    expect(
      shouldShowRatingCard({
        book: { id: 'gen_book', bundled: false, pages: [{ index: 1 }], status: 'generating' },
        spread: 0,
        totalSpreads: 1,
        storage,
      }),
    ).toBe(false);
    expect(
      shouldShowRatingCard({
        book: { id: 'failed_book', bundled: false, pages: [{ index: 1 }], status: 'failed' },
        spread: 0,
        totalSpreads: 1,
        storage,
      }),
    ).toBe(false);
    expect(
      shouldShowRatingCard({
        book: { id: 'done_book', bundled: false, pages: [{ index: 1 }], status: 'complete' },
        spread: 1,
        totalSpreads: 2,
        storage,
      }),
    ).toBe(true);
  });

  it('extracts per-sheet and per-spread feedback targets accurately', () => {
    expect(extractSheetTargets({ kind: 'cover' }, true)).toEqual([
      {
        targetKey: 'cover',
        pageIndex: 0,
        regeneratePageIndex: null,
        labelKind: 'cover',
        hasImage: true,
      },
    ]);
    expect(extractSheetTargets({ kind: 'title' }, true)).toEqual([]);
    expect(extractSheetTargets({ kind: 'page', page: { index: 3, image: { file: 'page-03.png' } } })).toEqual([
      {
        targetKey: 'page:3',
        pageIndex: 3,
        regeneratePageIndex: 3,
        labelKind: 'page',
        hasImage: true,
      },
    ]);

    const spreadTargets = extractSpreadTargets(
      [
        { kind: 'cover' },
        { kind: 'title' },
        { kind: 'page', page: { index: 1, image: { file: 'page-01.png' } } },
        { kind: 'page', page: { index: 2, image: { file: null } } },
        { kind: 'page', page: { index: 2, image: { file: null } } },
      ],
      false,
    );
    expect(spreadTargets).toEqual([
      { targetKey: 'cover', pageIndex: 0, regeneratePageIndex: null, labelKind: 'cover', hasImage: false },
      { targetKey: 'page:1', pageIndex: 1, regeneratePageIndex: 1, labelKind: 'page', hasImage: true },
      { targetKey: 'page:2', pageIndex: 2, regeneratePageIndex: 2, labelKind: 'page', hasImage: false },
    ]);
  });

  it('enforces capability gating for page art regeneration', () => {
    expect(canRegeneratePageArt('activated', { canRegenerateImages: true })).toBe(true);
    expect(canRegeneratePageArt('activated', { canRegenerateImages: false })).toBe(false);
    expect(canRegeneratePageArt('read-only', { canRegenerateImages: true })).toBe(false);
    expect(canRegeneratePageArt('read-only', null)).toBe(false);
  });

  it('sanitizes ratings, tags, page indices, and builds fallback issue messages', () => {
    expect(sanitizeFeedbackRating('loved')).toBe('loved');
    expect(sanitizeFeedbackRating('bad_value')).toBeUndefined();
    expect(sanitizeFeedbackTags(['weird_image', 'unknown', 'weird_image', 'arabic_tashkeel'])).toEqual([
      'weird_image',
      'arabic_tashkeel',
    ]);
    expect(sanitizeFeedbackTags('not-an-array')).toEqual([]);

    expect(isValidFeedbackPageIndex(0)).toBe(true);
    expect(isValidFeedbackPageIndex(1)).toBe(true);
    expect(isValidFeedbackPageIndex(1000)).toBe(true);
    expect(isValidFeedbackPageIndex(-1)).toBe(false);
    expect(isValidFeedbackPageIndex(1.5)).toBe(false);
    expect(isValidFeedbackPageIndex('2')).toBe(false);
    expect(isValidFeedbackPageIndex(1001)).toBe(false);

    expect(
      buildIssueFeedbackMessage({ note: '  Extra finger on hand  ', pageIndex: 2, tags: ['weird_image'] }),
    ).toBe('Extra finger on hand');
    expect(buildIssueFeedbackMessage({ pageIndex: 0, tags: ['weird_image'] })).toBe('Cover: Weird image');
    expect(buildIssueFeedbackMessage({ pageIndex: 2, tags: ['arabic_tashkeel'] })).toBe('Page 2: Arabic tashkeel');
    expect(buildIssueFeedbackMessage({ pageIndex: 4 })).toBe('Page 4: Issue reported');
    expect(buildIssueFeedbackMessage({})).toBe('Issue reported');
  });
});

describe('assetUrl & imageUrl cache-busting', () => {
  it('appends an encoded version query parameter only when version is provided', () => {
    expect(assetUrl('book_1', 'page-01.png')).toBe('bushi://app/library/book_1/page-01.png');
    expect(assetUrl('book_1', 'page-01.png', null)).toBe('bushi://app/library/book_1/page-01.png');
    expect(assetUrl('book_1', 'page-01.png', '')).toBe('bushi://app/library/book_1/page-01.png');
    expect(assetUrl('book_1', 'page-01.png', '2026-12-02T13:00:00.000Z')).toBe(
      'bushi://app/library/book_1/page-01.png?v=2026-12-02T13%3A00%3A00.000Z',
    );
  });

  it('wires imageUrl and BookSheet to pass book.updatedAt for cache-busting', () => {
    const apiSource = readFileSync(fileURLToPath(new URL('../src/renderer/lib/api.ts', import.meta.url)), 'utf8');
    const sheetSource = readFileSync(
      fileURLToPath(new URL('../src/renderer/components/BookSheet.tsx', import.meta.url)),
      'utf8',
    );
    expect(apiSource).toContain('assetUrl(bookId, image.file, version)');
    expect(sheetSource).toContain('imageUrl(book.id, page.image, book.updatedAt)');
    expect(sheetSource).toContain('imageUrl(book.id, book.cover, book.updatedAt)');
  });
});

describe('feedbackQueue offline persistence & legacy normalization', () => {
  it('enqueues ratings with empty message, enforces MAX_PENDING=5, and removes by id', () => {
    for (let i = 1; i <= 6; i++) {
      enqueueFeedback(tempRoot, {
        id: `fb_${i}`,
        type: 'rating',
        message: '',
        rating: 'loved',
        tags: ['great_story'],
        pageIndex: i - 1,
        screen: 'reader',
        bookId: 'book_1',
        bookTitle: 'Moon Boat',
        language: 'en',
        createdAt: `2026-12-02T00:00:0${i}Z`,
      });
    }

    const loaded = loadPendingFeedback(tempRoot);
    expect(loaded).toHaveLength(5);
    expect(loaded.map((item) => item.id)).toEqual(['fb_2', 'fb_3', 'fb_4', 'fb_5', 'fb_6']);
    expect(loaded[0]).toMatchObject({
      type: 'rating',
      message: '',
      rating: 'loved',
      tags: ['great_story'],
      pageIndex: 1,
    });

    removePendingFeedback(tempRoot, 'fb_4');
    expect(loadPendingFeedback(tempRoot).map((item) => item.id)).toEqual(['fb_2', 'fb_3', 'fb_5', 'fb_6']);
  });

  it('normalizes legacy entries and survives corrupt or non-array pending-feedback.json', () => {
    const queuePath = join(tempRoot, 'pending-feedback.json');
    writeFileSync(
      queuePath,
      JSON.stringify([
        {
          id: 'legacy_1',
          message: 'Legacy note without type',
          screen: 'library',
          language: 'fr',
          rating: 'not_real',
          tags: ['weird_image', 'bogus'],
          pageIndex: -5,
        },
        {
          id: 'invalid_empty_issue',
          type: 'issue',
          message: '   ',
          screen: 'reader',
          language: 'en',
        },
        'not-an-object',
      ]),
      'utf8',
    );

    const normalized = loadPendingFeedback(tempRoot);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]).toMatchObject({
      id: 'legacy_1',
      type: 'issue',
      message: 'Legacy note without type',
      language: 'en',
      tags: ['weird_image'],
    });
    expect(normalized[0].rating).toBeUndefined();
    expect(normalized[0].pageIndex).toBeUndefined();

    writeFileSync(queuePath, JSON.stringify({ corrupt: true }), 'utf8');
    expect(loadPendingFeedback(tempRoot)).toEqual([]);
    removePendingFeedback(tempRoot, 'missing');
    expect(loadPendingFeedback(tempRoot)).toEqual([]);

    writeFileSync(queuePath, '{not valid json', 'utf8');
    expect(loadPendingFeedback(tempRoot)).toEqual([]);
    const fresh: PendingFeedback = {
      id: 'fb_after_corrupt',
      type: 'rating',
      message: '',
      rating: 'okay',
      screen: 'reader',
      language: 'ar',
      createdAt: '2026-12-02T12:00:00.000Z',
    };
    enqueueFeedback(tempRoot, fresh);
    expect(loadPendingFeedback(tempRoot)).toHaveLength(1);
    expect(loadPendingFeedback(tempRoot)[0].id).toBe('fb_after_corrupt');
  });
});

describe('CloudClient.submitFeedback', () => {
  function activatedClient(fetchImpl: FetchLike) {
    const client = new CloudClient({
      userDataDir: tempRoot,
      apiBaseUrl: CLOUD_BASE,
      fetch: fetchImpl,
      secretAdapter: fakeAdapter(),
    });
    return client;
  }

  it('posts rating payload with rating, tags, and pageIndex to /feedback', async () => {
    const { fetchImpl, calls } = fakeFetch([
      httpRes(200, { installationId: 'inst_1', token: 'bb_tok', displayName: 'Family' }),
      httpRes(200, { ok: true }),
    ]);
    const client = activatedClient(fetchImpl);
    await client.activate({ code: 'CODE-1', displayName: 'Family', email: 'owner@example.com' });

    await client.submitFeedback({
      type: 'rating',
      message: '',
      rating: 'loved',
      tags: ['great_story'],
      pageIndex: 0,
      screen: 'reader',
      bookId: 'book_1',
      bookTitle: 'Starry Boat',
      language: 'en',
    });

    expect(calls[1].url).toBe(`${CLOUD_BASE}/feedback`);
    expect(calls[1].method).toBe('POST');
    expect(calls[1].headers.Authorization).toBe('Bearer bb_tok');
    expect(calls[1].body).toMatchObject({
      type: 'rating',
      message: '',
      rating: 'loved',
      tags: ['great_story'],
      pageIndex: 0,
      bookId: 'book_1',
    });
  });

  it('throws CloudApiError on 400 and CloudRevokedError on 401/403', async () => {
    const { fetchImpl } = fakeFetch([
      httpRes(200, { installationId: 'inst_1', token: 'bb_tok', displayName: 'Family' }),
      httpRes(400, { error: 'Invalid rating' }),
      httpRes(403, { error: 'Revoked', code: 'revoked' }),
    ]);
    const client = activatedClient(fetchImpl);
    await client.activate({ code: 'CODE-1', displayName: 'Family', email: 'owner@example.com' });

    await expect(
      client.submitFeedback({ type: 'rating', message: '', rating: 'okay', screen: 'reader', language: 'en' }),
    ).rejects.toBeInstanceOf(CloudApiError);

    await expect(
      client.submitFeedback({ type: 'issue', message: 'Bug', screen: 'reader', language: 'en' }),
    ).rejects.toBeInstanceOf(CloudRevokedError);
  });
});

describe('IPC feedback:submit validation & flushPendingFeedback', () => {
  function setupIpc() {
    const calls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ url, body });
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
      if (url.endsWith('/activate')) {
        return json({ installationId: 'inst_1', token: 'bb_tok', displayName: 'Family' });
      }
      if (url.endsWith('/config')) return json({ config: { version: 1 }, quota: null });
      if (url.endsWith('/feedback')) return json({ ok: true });
      throw new Error(`unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const services = createServices(tempRoot, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
    registerIpc(services);
    return { calls };
  }

  it('validates feedback type, rating, message, tags, and pageIndex', async () => {
    setupIpc();
    const submit = ipcHandlers.get('feedback:submit')!;

    await expect(submit(null, { type: 'bogus', message: 'hi', screen: 'reader', language: 'en' })).rejects.toThrow(
      'Choose a feedback type.',
    );
    await expect(submit(null, { type: 'rating', message: '', screen: 'reader', language: 'en' })).rejects.toThrow(
      'Choose a rating.',
    );
    await expect(
      submit(null, { type: 'rating', rating: 'meh', message: '', screen: 'reader', language: 'en' }),
    ).rejects.toThrow('Choose a rating.');
    await expect(
      submit(null, { type: 'issue', rating: 'bad', message: 'Broken', screen: 'reader', language: 'en' }),
    ).rejects.toThrow('Invalid feedback rating.');
    await expect(submit(null, { type: 'issue', message: '   ', screen: 'reader', language: 'en' })).rejects.toThrow(
      'Please enter a short message.',
    );
    await expect(
      submit(null, { type: 'suggestion', message: '', screen: 'reader', language: 'en' }),
    ).rejects.toThrow('Please enter a short message.');
    await expect(
      submit(null, { type: 'rating', rating: 'loved', tags: 'weird_image', screen: 'reader', language: 'en' }),
    ).rejects.toThrow('Invalid feedback tags.');
    for (const badPage of [-1, 1.5, '2', 1001]) {
      await expect(
        submit(null, {
          type: 'issue',
          message: 'Wrong picture',
          pageIndex: badPage,
          screen: 'reader',
          language: 'en',
        }),
      ).rejects.toThrow('Invalid page index.');
    }
  });

  it('queues unactivated ratings and flushes rating, tags, and pageIndex upon activation', async () => {
    const { calls } = setupIpc();
    const submit = ipcHandlers.get('feedback:submit')!;
    const activate = ipcHandlers.get('cloud:activate')!;

    const queued = await submit(null, {
      type: 'rating',
      rating: 'loved',
      tags: ['great_story', 'unknown_tag', 'great_story'],
      pageIndex: 0,
      screen: 'reader',
      bookId: 'book_9',
      bookTitle: 'Desert Lantern',
      language: 'ar',
    });
    expect(queued).toEqual({
      queued: true,
      message: 'Feedback saved and will be sent when this device is activated.',
    });
    expect(calls).toHaveLength(0);

    const onDisk = JSON.parse(readFileSync(join(tempRoot, 'pending-feedback.json'), 'utf8')) as PendingFeedback[];
    expect(onDisk).toHaveLength(1);
    expect(onDisk[0]).toMatchObject({
      type: 'rating',
      message: '',
      rating: 'loved',
      tags: ['great_story'],
      pageIndex: 0,
      bookId: 'book_9',
      language: 'ar',
    });

    await activate(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });
    await vi.waitFor(() => {
      expect(calls.some((call) => call.url.endsWith('/feedback'))).toBe(true);
    });
    const flushedCall = calls.find((call) => call.url.endsWith('/feedback'));
    expect(flushedCall?.body).toMatchObject({
      type: 'rating',
      message: '',
      rating: 'loved',
      tags: ['great_story'],
      pageIndex: 0,
      bookId: 'book_9',
      language: 'ar',
    });
    await vi.waitFor(() => {
      expect(loadPendingFeedback(tempRoot)).toEqual([]);
    });
  });

  it('submits directly when activated without queueing to disk', async () => {
    const { calls } = setupIpc();
    const submit = ipcHandlers.get('feedback:submit')!;
    const activate = ipcHandlers.get('cloud:activate')!;

    await activate(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });

    const res = await submit(null, {
      type: 'issue',
      message: 'Page 2: Weird image',
      tags: ['weird_image'],
      pageIndex: 2,
      screen: 'reader',
      bookId: 'book_2',
      bookTitle: 'Palm Tree',
      language: 'en',
    });

    expect(res).toEqual({ queued: false, message: 'Feedback sent.' });
    const fbCall = calls.find((call) => call.url.endsWith('/feedback'));
    expect(fbCall?.body).toMatchObject({
      type: 'issue',
      message: 'Page 2: Weird image',
      tags: ['weird_image'],
      pageIndex: 2,
      bookId: 'book_2',
    });
    expect(loadPendingFeedback(tempRoot)).toEqual([]);
  });

  it('deduplicates concurrent cloud:activate feedback flushes into a single POST /feedback', async () => {
    enqueueFeedback(tempRoot, {
      id: 'queued_concurrent_1',
      type: 'rating',
      message: '',
      rating: 'loved',
      screen: 'reader',
      bookId: 'book_concurrent',
      language: 'en',
      createdAt: '2026-12-02T12:00:00.000Z',
    });

    let releaseFeedback!: () => void;
    const feedbackGate = new Promise<void>((resolve) => {
      releaseFeedback = resolve;
    });
    const feedbackBodies: Array<Record<string, unknown> | null> = [];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
      if (url.endsWith('/activate')) {
        return json({ installationId: 'inst_1', token: 'bb_tok', displayName: 'Family' });
      }
      if (url.endsWith('/config')) return json({ config: { version: 1 }, quota: null });
      if (url.endsWith('/feedback')) {
        feedbackBodies.push(body);
        await feedbackGate;
        return json({ ok: true });
      }
      throw new Error(`unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const services = createServices(tempRoot, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
    registerIpc(services);
    const activate = ipcHandlers.get('cloud:activate')!;

    const first = activate(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });
    const second = activate(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });
    await Promise.all([first, second]);

    await vi.waitFor(() => {
      expect(feedbackBodies).toHaveLength(1);
    });
    releaseFeedback();

    await vi.waitFor(() => {
      expect(loadPendingFeedback(tempRoot)).toEqual([]);
    });
    expect(feedbackBodies).toHaveLength(1);
    expect(feedbackBodies[0]).toMatchObject({ bookId: 'book_concurrent', rating: 'loved' });
  });

  it('evicts non-retryable 400 poison pills so subsequent queued items flush, while preserving retryable failures', async () => {
    enqueueFeedback(tempRoot, {
      id: 'poison_400',
      type: 'issue',
      message: 'Bad payload item',
      screen: 'reader',
      bookId: 'book_bad',
      language: 'en',
      createdAt: '2026-12-02T12:00:00.000Z',
    });
    enqueueFeedback(tempRoot, {
      id: 'valid_after_400',
      type: 'rating',
      message: '',
      rating: 'okay',
      screen: 'reader',
      bookId: 'book_good',
      language: 'en',
      createdAt: '2026-12-02T12:01:00.000Z',
    });

    const sentBookIds: unknown[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      const json = (payload: unknown, status = 200) =>
        new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
      if (url.endsWith('/activate')) {
        return json({ installationId: 'inst_1', token: 'bb_tok', displayName: 'Family' });
      }
      if (url.endsWith('/config')) return json({ config: { version: 1 }, quota: null });
      if (url.endsWith('/feedback')) {
        sentBookIds.push(body?.bookId);
        if (body?.bookId === 'book_bad') return json({ error: 'Invalid payload' }, 400);
        return json({ ok: true });
      }
      throw new Error(`unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const services = createServices(tempRoot, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
    registerIpc(services);
    const activate = ipcHandlers.get('cloud:activate')!;

    await activate(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });
    await vi.waitFor(() => {
      expect(sentBookIds).toEqual(['book_bad', 'book_good']);
    });
    await vi.waitFor(() => {
      expect(loadPendingFeedback(tempRoot)).toEqual([]);
    });

    for (const status of [500, 429, 401]) {
      const subDir = mkdtempSync(join(tmpdir(), `bushi-retry-${status}-`));
      try {
        enqueueFeedback(subDir, {
          id: `retry_${status}_1`,
          type: 'issue',
          message: 'First',
          screen: 'reader',
          language: 'en',
          createdAt: '2026-12-02T12:00:00.000Z',
        });
        enqueueFeedback(subDir, {
          id: `retry_${status}_2`,
          type: 'issue',
          message: 'Second',
          screen: 'reader',
          language: 'en',
          createdAt: '2026-12-02T12:01:00.000Z',
        });

        let fbCalls = 0;
        globalThis.fetch = vi.fn(async (input) => {
          const url = String(input);
          const json = (payload: unknown, code = 200) =>
            new Response(JSON.stringify(payload), { status: code, headers: { 'content-type': 'application/json' } });
          if (url.endsWith('/activate')) {
            return json({ installationId: 'inst_1', token: 'bb_tok', displayName: 'Family' });
          }
          if (url.endsWith('/config')) return json({ config: { version: 1 }, quota: null });
          if (url.endsWith('/feedback')) {
            fbCalls += 1;
            return json({ error: 'Retry later' }, status);
          }
          throw new Error(`unexpected fetch URL: ${url}`);
        }) as typeof fetch;

        ipcHandlers.clear();
        const retryServices = createServices(subDir, fileURLToPath(new URL('../skills', import.meta.url)), () => null);
        registerIpc(retryServices);
        const retryActivate = ipcHandlers.get('cloud:activate')!;
        await retryActivate(null, { code: 'BUSHI-TEST-CODE', displayName: 'Family', email: 'owner@example.com' });

        await vi.waitFor(() => {
          expect(fbCalls).toBe(1);
        });
        // Give flush loop a tick to ensure it broke without continuing to the second item
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(fbCalls).toBe(1);
        expect(loadPendingFeedback(subDir).map((item) => item.id)).toEqual([
          `retry_${status}_1`,
          `retry_${status}_2`,
        ]);
      } finally {
        rmSync(subDir, { recursive: true, force: true });
      }
    }
  });
});

describe('reader UI stacking, keyguard, and bookId reset contracts', () => {
  it('keeps FullScreenReader below Modal (z-[45] < z-50) and guards aiPrompt in keydown handler', () => {
    const fsSource = readFileSync(
      fileURLToPath(new URL('../src/renderer/screens/FullScreenReader.tsx', import.meta.url)),
      'utf8',
    );
    const modalSource = readFileSync(
      fileURLToPath(new URL('../src/renderer/components/Modal.tsx', import.meta.url)),
      'utf8',
    );

    expect(modalSource).toContain('fixed inset-0 z-50');
    expect(fsSource).toContain('fixed inset-0 z-[45] flex flex-col bg-cream');
    expect(fsSource).not.toContain('fixed inset-0 z-50');
    expect(fsSource).toContain('aiPrompt');
    expect(fsSource).toContain('if (aiPrompt) return;');
  });

  it('resets spread, book, flip, and fullscreen when bookId changes in ReaderScreen', () => {
    const readerSource = readFileSync(
      fileURLToPath(new URL('../src/renderer/screens/ReaderScreen.tsx', import.meta.url)),
      'utf8',
    );

    const resetMatch = readerSource.match(/useEffect\(\(\) => \{[\s\S]*?setHasRated[\s\S]*?\}, \[bookId\]\);/);
    expect(resetMatch).not.toBeNull();
    const resetBlock = resetMatch![0];
    expect(resetBlock).toContain('setBook(null)');
    expect(resetBlock).toContain('setSpread(0)');
    expect(resetBlock).toContain('setFlip(null)');
    expect(resetBlock).toContain('setTurned(false)');
    expect(resetBlock).toContain('setFullscreen(false)');
  });
});
