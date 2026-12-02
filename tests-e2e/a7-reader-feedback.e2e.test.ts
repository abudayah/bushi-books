import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudClient } from '../src/main/cloud/cloudClient';
import { createServices, registerIpc, type Services } from '../src/main/ipc';
import type { SecretStorageAdapter } from '../src/main/security/secrets';
import {
  enqueueFeedback,
  loadPendingFeedback,
  MAX_SCREENSHOT_BYTES,
  type PendingFeedback,
} from '../src/main/store/feedbackQueue';
import * as sharedIpc from '../src/shared/ipc';
import * as sharedTypes from '../src/shared/types';
import {
  ALL_CAPABILITIES,
  CLOUD_BASE,
  createMemoryStorage,
  createTempUserData,
  createThrowingStorage,
  installMockCloudFetch,
  INSTALL_TOKEN,
  loadRendererApi,
  loadSharedReaderFeedbackModule,
  PNG_1X1_ALT_BASE64,
  PNG_1X1_BASE64,
  seedBookInLibrary,
  type CapabilitiesMap,
  type MockCloudOptions,
  type RecordedCloudCall,
} from './helpers/electronHarness';

interface MockWindowState {
  destroyed: boolean;
  sent: Array<{ channel: string; payload: unknown }>;
  captureSize: { width: number; height: number };
  jpeg60Size: number;
  jpeg45Bytes: Buffer;
}

const ipcHandlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();
let windowState: MockWindowState | null = null;

function buildMockBrowserWindow(state: MockWindowState) {
  const webContents = {
    send: vi.fn((channel: string, payload: unknown) => {
      state.sent.push({ channel, payload });
    }),
    capturePage: vi.fn(async () => ({
      getSize: () => state.captureSize,
      resize: (_dims: { width: number; height: number }) => ({
        toJPEG: (quality: number) =>
          quality === 60 ? Buffer.alloc(state.jpeg60Size, 1) : state.jpeg45Bytes,
      }),
      toJPEG: (quality: number) =>
        quality === 60 ? Buffer.alloc(state.jpeg60Size, 1) : state.jpeg45Bytes,
    })),
  };
  return {
    webContents,
    isDestroyed: () => state.destroyed,
  };
}

let activeMockWindow: ReturnType<typeof buildMockBrowserWindow> | null = null;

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
  shell: {
    openPath: vi.fn(async () => ''),
    openExternal: vi.fn(async () => {}),
  },
  systemPreferences: {
    askForMediaAccess: vi.fn(async () => true),
  },
  dialog: {
    showSaveDialog: vi.fn(async () => ({ canceled: true, filePath: undefined })),
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
  },
}));

let rootCleanup: (() => void) | null = null;
let rootDir = '';
let previousCloudUrl: string | undefined;
const originalFetch = globalThis.fetch;

beforeEach(() => {
  const tmp = createTempUserData('bushi-a7-e2e-');
  rootDir = tmp.dir;
  rootCleanup = tmp.cleanup;
  ipcHandlers.clear();
  windowState = null;
  activeMockWindow = null;
  previousCloudUrl = process.env.BUSHI_CLOUD_URL;
  process.env.BUSHI_CLOUD_URL = CLOUD_BASE;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (previousCloudUrl === undefined) delete process.env.BUSHI_CLOUD_URL;
  else process.env.BUSHI_CLOUD_URL = previousCloudUrl;
  rootCleanup?.();
  rootCleanup = null;
});

function fakeSecretAdapter(): SecretStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (buf) => buf.toString('utf8').slice(4),
  };
}

function setupElectronApp(options: MockCloudOptions & { withWindow?: boolean } = {}): {
  services: Services;
  calls: RecordedCloudCall[];
  winState: MockWindowState | null;
} {
  const calls = installMockCloudFetch(options);
  if (options.withWindow) {
    windowState = {
      destroyed: false,
      sent: [],
      captureSize: { width: 2400, height: 1600 },
      jpeg60Size: 250_000,
      jpeg45Bytes: Buffer.from('mock-jpeg-45'),
    };
    activeMockWindow = buildMockBrowserWindow(windowState);
  }
  const services = createServices(
    rootDir,
    fileURLToPath(new URL('../skills', import.meta.url)),
    () => (activeMockWindow as unknown as ReturnType<Services['window']>),
  );
  registerIpc(services);
  return { services, calls, winState: windowState };
}

async function invokeIpc<T = unknown>(channel: string, payload?: unknown, event: unknown = null): Promise<T> {
  const handler = ipcHandlers.get(channel);
  if (!handler) throw new Error(`Missing IPC handler for channel ${channel}`);
  return (await handler(event, payload)) as T;
}

async function activateDevice(displayName = 'Bushi Family'): Promise<void> {
  await invokeIpc('cloud:activate', {
    code: 'BUSHI-E2E-ALPHA',
    displayName,
    email: 'parent@example.com',
  });
}

function getRequiredFn(mod: Record<string, unknown>, name: string): (...args: unknown[]) => unknown {
  const fn = mod[name];
  expect(typeof fn, `Expected helper function ${name} in src/shared/readerFeedback.ts`).toBe('function');
  return fn as (...args: unknown[]) => unknown;
}

describe('Tier 1 — Happy Path (F1, F2, F4 Electron IPC & Pure Helpers)', () => {
  it('Tier 1 [F1]: exports FEEDBACK_TYPES, FEEDBACK_RATINGS, and all 7 FEEDBACK_TAGS from src/shared/types.ts', () => {
    const typesMod = sharedTypes as Record<string, unknown>;
    expect(typesMod.FEEDBACK_TYPES).toEqual(['suggestion', 'issue', 'rating']);
    expect(typesMod.FEEDBACK_RATINGS).toEqual(['loved', 'okay', 'disliked']);
    expect(typesMod.FEEDBACK_TAGS).toEqual([
      'great_story',
      'weird_image',
      'arabic_tashkeel',
      'voice_issue',
      'too_long',
      'too_short',
      'other',
    ]);
  });

  it('Tier 1 [F1]: src/shared/ipc.ts re-exports feedback contracts and src/shared/readerFeedback.ts loads cleanly', async () => {
    const ipcMod = sharedIpc as Record<string, unknown>;
    expect(ipcMod.FEEDBACK_TYPES).toEqual(['suggestion', 'issue', 'rating']);
    expect(ipcMod.FEEDBACK_RATINGS).toEqual(['loved', 'okay', 'disliked']);
    expect(ipcMod.FEEDBACK_TAGS).toHaveLength(7);

    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists, `Expected ${loaded.path} to exist`).toBe(true);
    expect(loaded.mod).not.toBeNull();
  });

  it('Tier 1 [F1]: shouldShowRatingCard returns true on final spread of an unrated non-starter book', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const shouldShowRatingCard = getRequiredFn(loaded.mod!, 'shouldShowRatingCard');
    const storage = createMemoryStorage();

    expect(
      shouldShowRatingCard({
        book: { id: 'gen-book-1', bundled: false },
        spread: 2,
        totalSpreads: 3,
        storage,
      }),
    ).toBe(true);
  });

  it('Tier 1 [F1]: markBookRated writes "1" under bushi-books:rated:<bookId> and isolates per bookId', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const markBookRated = getRequiredFn(loaded.mod!, 'markBookRated');
    const hasRatedBook = getRequiredFn(loaded.mod!, 'hasRatedBook');
    const ratedStorageKey = getRequiredFn(loaded.mod!, 'ratedStorageKey');

    const storage = createMemoryStorage();
    expect(ratedStorageKey('book-alpha')).toBe('bushi-books:rated:book-alpha');
    expect(markBookRated(storage, 'book-alpha')).toBe(true);
    expect(storage.getItem('bushi-books:rated:book-alpha')).toBe('1');
    expect(hasRatedBook(storage, 'book-alpha')).toBe(true);
    expect(hasRatedBook(storage, 'book-beta')).toBe(false);
  });

  it('Tier 1 [F1]: extractSpreadTargets maps cover (pageIndex: 0, regeneratePageIndex: null) and 1-based story pages, skipping title sheet', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const extractSpreadTargets = getRequiredFn(loaded.mod!, 'extractSpreadTargets');

    const spread0 = extractSpreadTargets([{ kind: 'cover' }, { kind: 'title' }], true);
    expect(spread0).toEqual([
      {
        targetKey: 'cover',
        pageIndex: 0,
        regeneratePageIndex: null,
        labelKind: 'cover',
        hasImage: true,
      },
    ]);

    const spread1 = extractSpreadTargets(
      [
        { kind: 'page', page: { index: 1, image: { file: 'assets/page-01.png' } } },
        { kind: 'page', page: { index: 2, image: { file: null } } },
      ],
      true,
    );
    expect(spread1).toEqual([
      {
        targetKey: 'page:1',
        pageIndex: 1,
        regeneratePageIndex: 1,
        labelKind: 'page',
        hasImage: true,
      },
      {
        targetKey: 'page:2',
        pageIndex: 2,
        regeneratePageIndex: 2,
        labelKind: 'page',
        hasImage: false,
      },
    ]);
  });

  it('Tier 1 [F2]: activated device submits type "rating" with empty message and sends Bearer token + rating/tags to POST /feedback', async () => {
    const { calls } = setupElectronApp();
    await activateDevice();

    const res = await invokeIpc<{ queued: boolean; message: string }>('feedback:submit', {
      type: 'rating',
      rating: 'loved',
      tags: ['great_story'],
      message: '',
      screen: 'reader',
      bookId: 'book-123',
      bookTitle: 'Lantern Fox',
      language: 'en',
    });

    expect(res.queued).toBe(false);
    const fbCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(fbCall).toBeDefined();
    expect(fbCall!.headers.authorization).toBe(`Bearer ${INSTALL_TOKEN}`);
    expect(fbCall!.body).toMatchObject({
      type: 'rating',
      rating: 'loved',
      tags: ['great_story'],
      message: '',
      screen: 'reader',
      bookId: 'book-123',
      bookTitle: 'Lantern Fox',
      language: 'en',
    });
  });

  it('Tier 1 [F2]: activated device submits per-page type "issue" with pageIndex and tag to POST /feedback', async () => {
    const { calls } = setupElectronApp();
    await activateDevice();

    const res = await invokeIpc<{ queued: boolean }>('feedback:submit', {
      type: 'issue',
      pageIndex: 2,
      tags: ['weird_image'],
      message: 'Page 2: Weird image',
      screen: 'reader',
      bookId: 'book-456',
      bookTitle: 'Moon Boat',
      language: 'en',
    });

    expect(res.queued).toBe(false);
    const fbCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(fbCall?.body).toMatchObject({
      type: 'issue',
      pageIndex: 2,
      tags: ['weird_image'],
      message: 'Page 2: Weird image',
      bookId: 'book-456',
    });
  });

  it('Tier 1 [F2]: unactivated device queues type "rating" into pending-feedback.json with zero network calls', async () => {
    const { calls } = setupElectronApp();

    const res = await invokeIpc<{ queued: boolean }>('feedback:submit', {
      type: 'rating',
      rating: 'okay',
      tags: ['too_short'],
      message: '',
      screen: 'reader',
      bookId: 'book-offline-1',
      language: 'en',
    });

    expect(res.queued).toBe(true);
    expect(calls).toHaveLength(0);
    const pending = loadPendingFeedback(rootDir);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      type: 'rating',
      rating: 'okay',
      tags: ['too_short'],
      message: '',
      bookId: 'book-offline-1',
    });
  });

  it('Tier 1 [F2]: cloud:activate flushes queued rating and per-page issue items and clears pending-feedback.json', async () => {
    const { calls } = setupElectronApp();

    await invokeIpc('feedback:submit', {
      type: 'rating',
      rating: 'loved',
      tags: ['great_story'],
      message: '',
      screen: 'reader',
      bookId: 'book-q1',
      language: 'en',
    });
    await invokeIpc('feedback:submit', {
      type: 'issue',
      pageIndex: 1,
      tags: ['arabic_tashkeel'],
      message: 'Page 1: Missing diacritics',
      screen: 'reader',
      bookId: 'book-q2',
      language: 'ar',
    });
    expect(loadPendingFeedback(rootDir)).toHaveLength(2);

    await activateDevice();

    await vi.waitFor(() => {
      const fbCalls = calls.filter((c) => c.url.endsWith('/feedback'));
      expect(fbCalls).toHaveLength(2);
      expect(loadPendingFeedback(rootDir)).toHaveLength(0);
    });

    const fbCalls = calls.filter((c) => c.url.endsWith('/feedback'));
    expect(fbCalls[0].body).toMatchObject({ type: 'rating', rating: 'loved', tags: ['great_story'], bookId: 'book-q1' });
    expect(fbCalls[1].body).toMatchObject({
      type: 'issue',
      pageIndex: 1,
      tags: ['arabic_tashkeel'],
      bookId: 'book-q2',
      language: 'ar',
    });
  });

  it('Tier 1 [F2]: feedback:submit attaches appVersion, os, theme, colorMode, and compressed JPEG screenshot', async () => {
    const { calls } = setupElectronApp({ withWindow: true });
    await activateDevice();

    await invokeIpc('feedback:submit', {
      type: 'suggestion',
      message: 'Add more animal characters!',
      screen: 'wizard',
      language: 'en',
    });

    const fbCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(fbCall?.body).toMatchObject({
      appVersion: '1.0.21',
      os: process.platform,
      theme: 'monochrome',
      colorMode: 'system',
    });
    const screenshot = fbCall?.body?.screenshot as string | undefined;
    expect(typeof screenshot).toBe('string');
    expect(Buffer.from(screenshot!, 'base64').toString('utf8')).toBe('mock-jpeg-45');
    expect(Buffer.from(screenshot!, 'base64').length).toBeLessThanOrEqual(MAX_SCREENSHOT_BYTES);
  });

  it('Tier 1 [F4]: activated library:regenerate redraws story page, writes new bytes, advances updatedAt, and records diagnostics', async () => {
    const { services, calls } = setupElectronApp({
      imageBase64Sequence: [PNG_1X1_ALT_BASE64],
    });
    const seeded = seedBookInLibrary(rootDir, {
      id: 'regen-page-book',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await activateDevice();

    const updated = await invokeIpc<sharedTypes.Book>('library:regenerate', {
      bookId: seeded.id,
      pageIndex: 1,
      reason: 'weird_image',
    });

    const genImageCall = calls.find((c) => c.url.endsWith('/generate') && c.body?.task === 'page_image');
    expect(genImageCall?.body).toMatchObject({
      task: 'page_image',
      bookId: seeded.id,
      regenerate: true,
    });
    expect(updated.updatedAt).not.toBe(seeded.updatedAt);
    const assetOnDisk = readFileSync(services.library.assetPath(seeded.id, updated.pages[0].image.file!));
    expect(assetOnDisk.equals(Buffer.from(PNG_1X1_ALT_BASE64, 'base64'))).toBe(true);
    expect(services.diagnostics.report().text).toContain('Flagged illustration (page 1)');
    expect(services.diagnostics.report().text).toContain('weird_image');
  });

  it('Tier 1 [F4]: activated library:regenerate with pageIndex: null redraws cover and advances updatedAt', async () => {
    const { services, calls } = setupElectronApp({
      imageBase64Sequence: [PNG_1X1_ALT_BASE64],
    });
    const seeded = seedBookInLibrary(rootDir, { id: 'regen-cover-book' });
    await activateDevice();

    const updated = await invokeIpc<sharedTypes.Book>('library:regenerate', {
      bookId: seeded.id,
      pageIndex: null,
      reason: 'cover_issue',
    });

    const genCoverCall = calls.find((c) => c.url.endsWith('/generate') && c.body?.task === 'cover');
    expect(genCoverCall?.body).toMatchObject({
      task: 'cover',
      bookId: seeded.id,
      regenerate: true,
    });
    expect(updated.updatedAt).not.toBe(seeded.updatedAt);
    const coverBytes = readFileSync(services.library.assetPath(seeded.id, updated.cover.file!));
    expect(coverBytes.equals(Buffer.from(PNG_1X1_ALT_BASE64, 'base64'))).toBe(true);
    expect(services.diagnostics.report().text).toContain('Flagged illustration (cover)');
  });

  it('Tier 1 [F4]: imageUrl(bookId, image, version) appends cache-busted ?v= query param that changes after regeneration', async () => {
    const { imageUrl } = await loadRendererApi();
    setupElectronApp({ imageBase64Sequence: [PNG_1X1_ALT_BASE64] });
    const seeded = seedBookInLibrary(rootDir, { id: 'cache-bust-book' });
    await activateDevice();

    const beforeUrl = imageUrl(seeded.id, seeded.pages[0].image, seeded.updatedAt);
    expect(beforeUrl).toBe(`bushi://app/library/cache-bust-book/assets/page-01.png?v=${encodeURIComponent(seeded.updatedAt)}`);

    await new Promise((r) => setTimeout(r, 5));
    const updated = await invokeIpc<sharedTypes.Book>('library:regenerate', {
      bookId: seeded.id,
      pageIndex: 1,
    });
    const afterUrl = imageUrl(updated.id, updated.pages[0].image, updated.updatedAt);
    expect(afterUrl).toContain('?v=');
    expect(afterUrl).not.toBe(beforeUrl);
  });
});

describe('Tier 2 — Boundary, Negative, Security & Error Paths (F1, F2, F4)', () => {
  it('Tier 2 [F1]: shouldShowRatingCard returns false for bundled starter books even on final spread', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const shouldShowRatingCard = getRequiredFn(loaded.mod!, 'shouldShowRatingCard');
    const storage = createMemoryStorage();

    expect(
      shouldShowRatingCard({
        book: { id: 'starter-treasure-island-en', bundled: true },
        spread: 2,
        totalSpreads: 3,
        storage,
      }),
    ).toBe(false);
  });

  it('Tier 2 [F1]: shouldShowRatingCard returns false on non-final spreads and zero totalSpreads', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const shouldShowRatingCard = getRequiredFn(loaded.mod!, 'shouldShowRatingCard');
    const storage = createMemoryStorage();

    expect(shouldShowRatingCard({ book: { id: 'b1', bundled: false }, spread: 0, totalSpreads: 3, storage })).toBe(false);
    expect(shouldShowRatingCard({ book: { id: 'b1', bundled: false }, spread: 1, totalSpreads: 3, storage })).toBe(false);
    expect(shouldShowRatingCard({ book: { id: 'b1', bundled: false }, spread: 0, totalSpreads: 0, storage })).toBe(false);
  });

  it('Tier 2 [F1]: shouldShowRatingCard returns false when book was already rated or dismissed', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const shouldShowRatingCard = getRequiredFn(loaded.mod!, 'shouldShowRatingCard');
    const markBookRated = getRequiredFn(loaded.mod!, 'markBookRated');

    const storage = createMemoryStorage();
    markBookRated(storage, 'rated-book');
    expect(
      shouldShowRatingCard({ book: { id: 'rated-book', bundled: false }, spread: 2, totalSpreads: 3, storage }),
    ).toBe(false);
    expect(
      shouldShowRatingCard({
        book: { id: 'dismissed-book', bundled: false },
        spread: 2,
        totalSpreads: 3,
        dismissed: true,
      }),
    ).toBe(false);
  });

  it('Tier 2 [F1]: hasRatedBook and markBookRated degrade gracefully without throwing when storage throws', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const hasRatedBook = getRequiredFn(loaded.mod!, 'hasRatedBook');
    const markBookRated = getRequiredFn(loaded.mod!, 'markBookRated');
    const throwingStorage = createThrowingStorage();

    expect(() => hasRatedBook(throwingStorage, 'book-1')).not.toThrow();
    expect(hasRatedBook(throwingStorage, 'book-1')).toBe(false);
    expect(() => markBookRated(throwingStorage, 'book-1')).not.toThrow();
    expect(markBookRated(throwingStorage, 'book-1')).toBe(false);
  });

  it('Tier 2 [F1]: sanitizeFeedbackTags and sanitizeFeedbackPageIndex strip unknown/duplicate tags and reject negative/non-integer pageIndex', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const sanitizeFeedbackTags = getRequiredFn(loaded.mod!, 'sanitizeFeedbackTags');
    const sanitizeFeedbackPageIndex = getRequiredFn(loaded.mod!, 'sanitizeFeedbackPageIndex');

    expect(
      sanitizeFeedbackTags(['great_story', 'bogus_tag', 'great_story', 'weird_image', 42]),
    ).toEqual(['great_story', 'weird_image']);
    expect(sanitizeFeedbackPageIndex(0)).toBe(0);
    expect(sanitizeFeedbackPageIndex(12)).toBe(12);
    expect(sanitizeFeedbackPageIndex(-1)).toBeUndefined();
    expect(sanitizeFeedbackPageIndex(1.5)).toBeUndefined();
    expect(sanitizeFeedbackPageIndex(99999)).toBeUndefined();
  });

  it('Tier 2 [F2]: feedback:submit rejects unknown type, missing/invalid rating for rating type, and empty message for issue/suggestion', async () => {
    setupElectronApp();

    await expect(
      invokeIpc('feedback:submit', { type: 'invalid', message: 'hi', screen: 'reader', language: 'en' }),
    ).rejects.toThrow();
    await expect(
      invokeIpc('feedback:submit', { type: 'rating', message: '', screen: 'reader', language: 'en' }),
    ).rejects.toThrow();
    await expect(
      invokeIpc('feedback:submit', { type: 'rating', rating: 'amazing', message: '', screen: 'reader', language: 'en' }),
    ).rejects.toThrow();
    await expect(
      invokeIpc('feedback:submit', { type: 'issue', message: '   ', screen: 'reader', language: 'en' }),
    ).rejects.toThrow();
    await expect(
      invokeIpc('feedback:submit', { type: 'suggestion', message: '', screen: 'home', language: 'en' }),
    ).rejects.toThrow();
  });

  it('Tier 2 [F2]: feedback:submit rejects negative/non-integer pageIndex and invalid tags shape, while deduplicating valid tags', async () => {
    const { calls } = setupElectronApp();
    await activateDevice();

    await expect(
      invokeIpc('feedback:submit', {
        type: 'issue',
        message: 'Bad page',
        pageIndex: -1,
        screen: 'reader',
        language: 'en',
      }),
    ).rejects.toThrow();

    await expect(
      invokeIpc('feedback:submit', {
        type: 'issue',
        message: 'Bad page float',
        pageIndex: 1.5,
        screen: 'reader',
        language: 'en',
      }),
    ).rejects.toThrow();

    await expect(
      invokeIpc('feedback:submit', {
        type: 'rating',
        rating: 'loved',
        tags: 'not-an-array',
        message: '',
        screen: 'reader',
        language: 'en',
      }),
    ).rejects.toThrow();

    await invokeIpc('feedback:submit', {
      type: 'rating',
      rating: 'loved',
      tags: ['great_story', 'great_story', 'not_a_real_tag', 'too_short'],
      message: '',
      screen: 'reader',
      language: 'en',
    });

    const fbCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(fbCall?.body?.tags).toEqual(['great_story', 'too_short']);
  });

  it('Tier 2 [F2]: loadPendingFeedback normalizes legacy v1.0.21 entries, drops corrupted entries/non-array JSON, and caps at MAX_PENDING = 5', () => {
    const legacyFile = join(rootDir, 'pending-feedback.json');
    writeFileSync(legacyFile, JSON.stringify({ notAnArray: true }), 'utf8');
    expect(loadPendingFeedback(rootDir)).toEqual([]);

    writeFileSync(
      legacyFile,
      JSON.stringify([
        { id: 'corrupt-empty-msg', type: 'issue', message: '', screen: 'reader', language: 'en' },
        { id: 'legacy-1', type: 'issue', message: 'Legacy issue from v1.0.21', screen: 'home', language: 'en', createdAt: '2026-01-01T00:00:00.000Z' },
        'garbage-string',
      ]),
      'utf8',
    );
    const loaded = loadPendingFeedback(rootDir);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toMatchObject({ id: 'legacy-1', type: 'issue', message: 'Legacy issue from v1.0.21' });

    for (let i = 1; i <= 7; i += 1) {
      enqueueFeedback(rootDir, {
        id: `cap-${i}`,
        type: 'rating',
        rating: 'loved',
        message: '',
        screen: 'reader',
        language: 'en',
        createdAt: `2026-01-0${i}T00:00:00.000Z`,
      } as unknown as PendingFeedback);
    }
    const capped = loadPendingFeedback(rootDir);
    expect(capped).toHaveLength(5);
    expect(capped.map((entry) => entry.id)).toEqual(['cap-3', 'cap-4', 'cap-5', 'cap-6', 'cap-7']);
  });

  it('Tier 2 [F2]: failed POST /feedback (HTTP 500) during flush preserves remaining items in pending-feedback.json', async () => {
    const { calls } = setupElectronApp({ failFeedbackStatus: 500 });

    await invokeIpc('feedback:submit', {
      type: 'rating',
      rating: 'disliked',
      tags: ['too_long'],
      message: '',
      screen: 'reader',
      bookId: 'book-fail-flush',
      language: 'en',
    });
    expect(loadPendingFeedback(rootDir)).toHaveLength(1);

    await activateDevice();

    await vi.waitFor(() => {
      expect(calls.some((c) => c.url.endsWith('/feedback'))).toBe(true);
    });
    // Give flush promise a tick to settle
    await new Promise((r) => setTimeout(r, 20));
    expect(loadPendingFeedback(rootDir)).toHaveLength(1);
    expect(loadPendingFeedback(rootDir)[0].bookId).toBe('book-fail-flush');
  });

  it('Tier 2 [F2]: rejects untrusted IPC sender and disallowed senderFrame URL before touching queue or cloud', async () => {
    const { calls } = setupElectronApp({ withWindow: true });

    await expect(
      invokeIpc(
        'feedback:submit',
        { type: 'rating', rating: 'loved', message: '', screen: 'reader', language: 'en' },
        { sender: { bogus: true }, senderFrame: { url: 'file:///app/index.html' } },
      ),
    ).rejects.toThrow(/Untrusted IPC sender/i);

    await expect(
      invokeIpc(
        'feedback:submit',
        { type: 'rating', rating: 'loved', message: '', screen: 'reader', language: 'en' },
        { sender: activeMockWindow!.webContents, senderFrame: { url: 'https://evil.example.com/phish.html' } },
      ),
    ).rejects.toThrow(/Untrusted IPC frame/i);

    expect(loadPendingFeedback(rootDir)).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('Tier 2 [F4]: library:regenerate rejects with bushi-access:activation-required when unactivated (0 network calls)', async () => {
    const { calls } = setupElectronApp();
    const seeded = seedBookInLibrary(rootDir, { id: 'unactivated-regen' });

    await expect(
      invokeIpc('library:regenerate', { bookId: seeded.id, pageIndex: 1 }),
    ).rejects.toThrow('bushi-access:activation-required');
    expect(calls).toHaveLength(0);
  });

  it('Tier 2 [F4]: library:regenerate rejects with bushi-access:capability-disabled when canRegenerateImages is false', async () => {
    setupElectronApp({
      capabilities: { ...ALL_CAPABILITIES, canRegenerateImages: false } as CapabilitiesMap,
    });
    const seeded = seedBookInLibrary(rootDir, { id: 'disabled-regen' });
    await activateDevice();

    await expect(
      invokeIpc('library:regenerate', { bookId: seeded.id, pageIndex: 1 }),
    ).rejects.toThrow('bushi-access:capability-disabled');
  });

  it('Tier 2 [F4]: library:regenerate rejects with bushi-access:offline when activated device is offline', async () => {
    const { services } = setupElectronApp();
    const seeded = seedBookInLibrary(rootDir, { id: 'offline-regen' });
    await activateDevice();

    const offlineClient = new CloudClient({
      userDataDir: rootDir,
      apiBaseUrl: CLOUD_BASE,
      secretAdapter: fakeSecretAdapter(),
      autoFlush: false,
      isOnline: () => false,
    });
    services.cloud = offlineClient;

    await expect(
      invokeIpc('library:regenerate', { bookId: seeded.id, pageIndex: 1 }),
    ).rejects.toThrow('bushi-access:offline');
    expect(offlineClient.getStatus().accessState).toBe('activated');
  });

  it('Tier 2 [F4]: library:regenerate rejects unknown bookId, out-of-range pageIndex, and concurrent regeneration', async () => {
    const { services } = setupElectronApp();
    const seeded = seedBookInLibrary(rootDir, { id: 'bad-target-book' });
    await activateDevice();

    await expect(
      invokeIpc('library:regenerate', { bookId: 'missing-book-id', pageIndex: 1 }),
    ).rejects.toThrow(/not in the library/i);

    await expect(
      invokeIpc('library:regenerate', { bookId: seeded.id, pageIndex: 99 }),
    ).rejects.toThrow(/does not exist/i);

    // Concurrent regeneration guard on same book
    let resolveSlowFetch: ((res: Response) => void) | null = null;
    const baseFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      if (url.endsWith('/generate') && body?.task === 'page_image') {
        return await new Promise<Response>((resolve) => {
          resolveSlowFetch = resolve;
        });
      }
      return await baseFetch(input, init);
    }) as typeof fetch;

    const first = services.generator.regenerate(seeded.id, 1);
    await vi.waitFor(() => {
      expect(resolveSlowFetch).not.toBeNull();
    });
    await expect(services.generator.regenerate(seeded.id, 2)).rejects.toThrow(/Already regenerating/i);

    resolveSlowFetch!(
      new Response(JSON.stringify({ b64_json: PNG_1X1_BASE64, model: 'wan2.6', quota: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await first;
  });
});

describe('Tier 3 — Pairwise Cross-Feature Integrations (A7 Electron)', () => {
  it('Tier 3 [F1 × F2]: shared contract payload queues offline and flushes on cloud:activate matching wire Contract #1', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const { calls } = setupElectronApp();
    const typesMod = sharedTypes as Record<string, unknown>;
    const ratings = typesMod.FEEDBACK_RATINGS as readonly string[];
    const tags = typesMod.FEEDBACK_TAGS as readonly string[];

    const submitRes = await invokeIpc<{ queued: boolean }>('feedback:submit', {
      type: 'rating',
      rating: ratings[0],
      tags: [tags[0], tags[5]],
      message: '',
      screen: 'reader',
      bookId: 'pairwise-12',
      bookTitle: 'Pairwise Book',
      language: 'en',
    });
    expect(submitRes.queued).toBe(true);
    const queued = loadPendingFeedback(rootDir);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ type: 'rating', rating: 'loved', tags: ['great_story', 'too_short'] });

    await activateDevice();
    await vi.waitFor(() => {
      expect(calls.filter((c) => c.url.endsWith('/feedback'))).toHaveLength(1);
      expect(loadPendingFeedback(rootDir)).toHaveLength(0);
    });
    const fbCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(fbCall?.body).toMatchObject({
      type: 'rating',
      rating: 'loved',
      tags: ['great_story', 'too_short'],
      message: '',
      bookId: 'pairwise-12',
      language: 'en',
    });
  });

  it('Tier 3 [F2 × F4]: per-page issue report + library:regenerate sends both cloud requests, logs diagnostics, and busts imageUrl', async () => {
    const { imageUrl } = await loadRendererApi();
    const { services, calls } = setupElectronApp({
      withWindow: true,
      imageBase64Sequence: [PNG_1X1_ALT_BASE64],
    });
    const seeded = seedBookInLibrary(rootDir, { id: 'pairwise-24' });
    await activateDevice();

    const oldUrl = imageUrl(seeded.id, seeded.pages[0].image, seeded.updatedAt);

    await invokeIpc('feedback:submit', {
      type: 'issue',
      pageIndex: 1,
      tags: ['weird_image'],
      message: 'Page 1: Extra paws on the fox',
      screen: 'reader',
      bookId: seeded.id,
      bookTitle: seeded.title,
      language: seeded.language,
    });

    await new Promise((r) => setTimeout(r, 5));
    const updated = await invokeIpc<sharedTypes.Book>('library:regenerate', {
      bookId: seeded.id,
      pageIndex: 1,
      reason: 'weird_image',
    });

    const newUrl = imageUrl(updated.id, updated.pages[0].image, updated.updatedAt);
    expect(calls.some((c) => c.url.endsWith('/feedback') && c.body?.pageIndex === 1)).toBe(true);
    expect(calls.some((c) => c.url.endsWith('/generate') && c.body?.task === 'page_image' && c.body?.regenerate === true)).toBe(true);
    expect(services.diagnostics.report().text).toContain('weird_image');
    expect(newUrl).not.toBe(oldUrl);
    expect(newUrl).toContain('?v=');
  });

  it('Tier 3 [F3 × F1]: tracks non-starter book spreads 0 -> final, persists rated key, and keeps a second book unrated', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const shouldShowRatingCard = getRequiredFn(loaded.mod!, 'shouldShowRatingCard');
    const markBookRated = getRequiredFn(loaded.mod!, 'markBookRated');

    const storage = createMemoryStorage();
    const bookA = { id: 'gen-book-A', bundled: false };
    const bookB = { id: 'gen-book-B', bundled: false };

    expect(shouldShowRatingCard({ book: bookA, spread: 0, totalSpreads: 3, storage })).toBe(false);
    expect(shouldShowRatingCard({ book: bookA, spread: 1, totalSpreads: 3, storage })).toBe(false);
    expect(shouldShowRatingCard({ book: bookA, spread: 2, totalSpreads: 3, storage })).toBe(true);

    markBookRated(storage, bookA.id);
    expect(shouldShowRatingCard({ book: bookA, spread: 2, totalSpreads: 3, storage })).toBe(false);
    expect(shouldShowRatingCard({ book: bookB, spread: 2, totalSpreads: 3, storage })).toBe(true);
  });

  it('Tier 3 [F4 × F5]: Arabic RTL book maps spread targets cleanly and translates Arabic page-feedback/redraw strings in RTL', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const extractSpreadTargets = getRequiredFn(loaded.mod!, 'extractSpreadTargets');
    const { getDirection, translate } = await import('../src/renderer/i18n/core');

    const arBook = makeArabicTestBook();
    expect(getDirection(arBook.language)).toBe('rtl');

    const targets = extractSpreadTargets(
      [
        { kind: 'page', page: arBook.pages[0] },
        { kind: 'page', page: arBook.pages[1] },
      ],
      true,
    ) as Array<{ pageIndex: number; regeneratePageIndex: number | null }>;

    expect(targets.map((tgt) => tgt.pageIndex)).toEqual([1, 2]);
    const pageLabel = translate('ar', 'reader.pageTargetPage' as never, { n: targets[0].pageIndex });
    expect(pageLabel).toMatch(/[\u0600-\u06FF]/);
    expect(pageLabel).toContain('1');
    expect(translate('ar', 'reader.redrawButton' as never)).toMatch(/[\u0600-\u06FF]/);
  });

  it('Tier 3 [F2 × F3]: offline rating/issue queue caps at MAX_PENDING = 5 keeping newest and flushes FIFO on activation', async () => {
    const { calls } = setupElectronApp();

    for (let i = 1; i <= 6; i += 1) {
      await invokeIpc('feedback:submit', {
        type: 'rating',
        rating: i % 2 === 0 ? 'loved' : 'okay',
        tags: ['great_story'],
        message: `Note ${i}`,
        screen: 'reader',
        bookId: `fifo-book-${i}`,
        language: 'en',
      });
    }

    const queued = loadPendingFeedback(rootDir);
    expect(queued).toHaveLength(5);
    expect(queued.map((item) => item.bookId)).toEqual([
      'fifo-book-2',
      'fifo-book-3',
      'fifo-book-4',
      'fifo-book-5',
      'fifo-book-6',
    ]);

    await activateDevice();
    await vi.waitFor(() => {
      expect(calls.filter((c) => c.url.endsWith('/feedback'))).toHaveLength(5);
      expect(loadPendingFeedback(rootDir)).toHaveLength(0);
    });

    const flushedBookIds = calls.filter((c) => c.url.endsWith('/feedback')).map((c) => c.body?.bookId);
    expect(flushedBookIds).toEqual([
      'fifo-book-2',
      'fifo-book-3',
      'fifo-book-4',
      'fifo-book-5',
      'fifo-book-6',
    ]);
  });

  it('Tier 3 [F4 × Capability Gating]: unactivated allows offline feedback while blocking redraw; canRegenerateImages is enforced independently', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const canRegeneratePageArt = getRequiredFn(loaded.mod!, 'canRegeneratePageArt');

    const { calls } = setupElectronApp({
      capabilities: {
        ...ALL_CAPABILITIES,
        canGenerateStories: true,
        canGenerateImages: true,
        canRegenerateImages: false,
      } as CapabilitiesMap,
    });
    const seeded = seedBookInLibrary(rootDir, { id: 'cap-gate-book' });

    expect(canRegeneratePageArt('read-only', ALL_CAPABILITIES)).toBe(false);
    expect(canRegeneratePageArt('activated', { canRegenerateImages: false })).toBe(false);
    expect(canRegeneratePageArt('activated', { canRegenerateImages: true })).toBe(true);

    // Offline feedback works unactivated while redraw fails
    const fbOffline = await invokeIpc<{ queued: boolean }>('feedback:submit', {
      type: 'issue',
      pageIndex: 1,
      tags: ['weird_image'],
      message: 'Page 1: Needs redraw',
      screen: 'reader',
      bookId: seeded.id,
      language: 'en',
    });
    expect(fbOffline.queued).toBe(true);
    await expect(
      invokeIpc('library:regenerate', { bookId: seeded.id, pageIndex: 1 }),
    ).rejects.toThrow('bushi-access:activation-required');

    await activateDevice();
    await vi.waitFor(() => {
      expect(calls.filter((c) => c.url.endsWith('/feedback'))).toHaveLength(1);
    });
    await expect(
      invokeIpc('library:regenerate', { bookId: seeded.id, pageIndex: 1 }),
    ).rejects.toThrow('bushi-access:capability-disabled');
  });
});

describe('Tier 4 — Real-World Electron End-to-End User Scenarios', () => {
  it('Tier 4 [Scenario 1]: New generated EN book read-through -> offline rating queue -> activation flush -> never re-prompts', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const shouldShowRatingCard = getRequiredFn(loaded.mod!, 'shouldShowRatingCard');
    const markBookRated = getRequiredFn(loaded.mod!, 'markBookRated');

    const { calls } = setupElectronApp({ withWindow: true });
    const book = seedBookInLibrary(rootDir, {
      id: 'scenario-1-book',
      bundled: false,
      language: 'en',
      title: 'The Lantern Library',
    });
    const storage = createMemoryStorage();
    // 5 sheets (cover, title, p1, p2, p3) => 3 spreads (0, 1, 2)
    const totalSpreads = Math.ceil((2 + book.pages.length) / 2);

    expect(shouldShowRatingCard({ book, spread: 0, totalSpreads, storage })).toBe(false);
    expect(shouldShowRatingCard({ book, spread: totalSpreads - 1, totalSpreads, storage })).toBe(true);

    const submitRes = await invokeIpc<{ queued: boolean }>('feedback:submit', {
      type: 'rating',
      rating: 'loved',
      tags: ['great_story'],
      message: '',
      screen: 'reader',
      bookId: book.id,
      bookTitle: book.title,
      language: 'en',
    });
    expect(submitRes.queued).toBe(true);
    markBookRated(storage, book.id);

    // Re-opening the book on final spread never re-prompts
    expect(shouldShowRatingCard({ book, spread: totalSpreads - 1, totalSpreads, storage })).toBe(false);
    expect(calls).toHaveLength(0);

    // Activate device and confirm pending rating flushes automatically
    await activateDevice();
    await vi.waitFor(() => {
      expect(calls.filter((c) => c.url.endsWith('/feedback'))).toHaveLength(1);
      expect(loadPendingFeedback(rootDir)).toHaveLength(0);
    });
    const fbCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(fbCall?.body).toMatchObject({
      type: 'rating',
      rating: 'loved',
      tags: ['great_story'],
      message: '',
      bookId: book.id,
      bookTitle: 'The Lantern Library',
    });
  });

  it('Tier 4 [Scenario 2]: Activated parent flags page 2 weird illustration w/ screenshot -> redraws -> cache-busted ?v= URL', async () => {
    const { imageUrl } = await loadRendererApi();
    const { services, calls } = setupElectronApp({
      withWindow: true,
      imageBase64Sequence: [PNG_1X1_ALT_BASE64],
    });
    const book = seedBookInLibrary(rootDir, {
      id: 'scenario-2-book',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await activateDevice();

    const originalPage2Url = imageUrl(book.id, book.pages[1].image, book.updatedAt);

    const fbRes = await invokeIpc<{ queued: boolean }>('feedback:submit', {
      type: 'issue',
      pageIndex: 2,
      tags: ['weird_image'],
      message: 'Page 2: Fox has three ears',
      screen: 'reader',
      bookId: book.id,
      bookTitle: book.title,
      language: 'en',
    });
    expect(fbRes.queued).toBe(false);

    await new Promise((r) => setTimeout(r, 5));
    const redrawn = await invokeIpc<sharedTypes.Book>('library:regenerate', {
      bookId: book.id,
      pageIndex: 2,
      reason: 'weird_image',
    });

    const fbCall = calls.find((c) => c.url.endsWith('/feedback'));
    expect(fbCall?.body).toMatchObject({
      type: 'issue',
      pageIndex: 2,
      tags: ['weird_image'],
      bookId: book.id,
    });
    expect(typeof fbCall?.body?.screenshot).toBe('string');

    const redrawnBytes = readFileSync(services.library.assetPath(book.id, redrawn.pages[1].image.file!));
    expect(redrawnBytes.equals(Buffer.from(PNG_1X1_ALT_BASE64, 'base64'))).toBe(true);

    const redrawnPage2Url = imageUrl(redrawn.id, redrawn.pages[1].image, redrawn.updatedAt);
    expect(redrawnPage2Url).not.toBe(originalPage2Url);
    expect(redrawnPage2Url).toContain(`?v=${encodeURIComponent(redrawn.updatedAt)}`);
  });

  it('Tier 4 [Scenario 3]: Read-only starter book (bundled: true) shows zero rating card, gates redraw, yet queues offline feedback', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const shouldShowRatingCard = getRequiredFn(loaded.mod!, 'shouldShowRatingCard');
    const canRegeneratePageArt = getRequiredFn(loaded.mod!, 'canRegeneratePageArt');

    const { calls } = setupElectronApp();
    const starterBook = seedBookInLibrary(rootDir, {
      id: 'starter-treasure-island-en',
      bundled: true,
      title: 'Treasure Island',
    });
    const storage = createMemoryStorage();
    const totalSpreads = Math.ceil((2 + starterBook.pages.length) / 2);

    expect(shouldShowRatingCard({ book: starterBook, spread: totalSpreads - 1, totalSpreads, storage })).toBe(false);
    expect(canRegeneratePageArt('read-only', ALL_CAPABILITIES)).toBe(false);

    await expect(
      invokeIpc('library:regenerate', { bookId: starterBook.id, pageIndex: 1, reason: 'weird_image' }),
    ).rejects.toThrow('bushi-access:activation-required');

    const queued = await invokeIpc<{ queued: boolean }>('feedback:submit', {
      type: 'issue',
      pageIndex: 1,
      tags: ['too_long'],
      message: 'Page 1: Text feels a bit dense',
      screen: 'reader',
      bookId: starterBook.id,
      bookTitle: starterBook.title,
      language: 'en',
    });
    expect(queued.queued).toBe(true);
    expect(loadPendingFeedback(rootDir)).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });

  it('Tier 4 [Scenario 4]: Arabic RTL book + legacy v1.0.21 pending-feedback.json continuity on upgrade and activation', async () => {
    const loaded = await loadSharedReaderFeedbackModule();
    expect(loaded.exists).toBe(true);
    const extractSpreadTargets = getRequiredFn(loaded.mod!, 'extractSpreadTargets');

    // Pre-populate legacy v1.0.21 pending-feedback.json BEFORE booting services
    writeFileSync(
      join(rootDir, 'pending-feedback.json'),
      JSON.stringify([
        {
          id: 'v1021-legacy-1',
          type: 'issue',
          message: 'Legacy bug report before A7 upgrade',
          screen: 'library',
          language: 'en',
          createdAt: '2026-01-10T10:00:00.000Z',
        },
      ]),
      'utf8',
    );

    const { calls } = setupElectronApp();
    const arBook = seedBookInLibrary(rootDir, {
      id: 'scenario-4-ar-book',
      language: 'ar',
      bundled: false,
    });
    expect(arBook.language).toBe('ar');

    const targets = extractSpreadTargets(
      [
        { kind: 'cover' },
        { kind: 'page', page: arBook.pages[0] },
      ],
      true,
    ) as Array<{ pageIndex: number }>;
    expect(targets.map((t) => t.pageIndex)).toEqual([0, 1]);

    // Submit a new Arabic per-page issue alongside the legacy entry
    await invokeIpc('feedback:submit', {
      type: 'issue',
      pageIndex: 1,
      tags: ['arabic_tashkeel'],
      message: 'الصفحة ١: ينقصها بعض التشكيل',
      screen: 'reader',
      bookId: arBook.id,
      bookTitle: arBook.title,
      language: 'ar',
    });
    expect(loadPendingFeedback(rootDir)).toHaveLength(2);

    await activateDevice('عائلة بوشي');
    await vi.waitFor(() => {
      expect(calls.filter((c) => c.url.endsWith('/feedback'))).toHaveLength(2);
      expect(loadPendingFeedback(rootDir)).toHaveLength(0);
    });

    const fbBodies = calls.filter((c) => c.url.endsWith('/feedback')).map((c) => c.body);
    expect(fbBodies[0]).toMatchObject({
      type: 'issue',
      message: 'Legacy bug report before A7 upgrade',
      screen: 'library',
      language: 'en',
    });
    expect(fbBodies[1]).toMatchObject({
      type: 'issue',
      pageIndex: 1,
      tags: ['arabic_tashkeel'],
      bookId: arBook.id,
      language: 'ar',
    });
  });
});

function makeArabicTestBook() {
  return {
    id: 'ar-rtl-book',
    language: 'ar' as const,
    pages: [
      { index: 1, image: { file: 'assets/page-01.png' } },
      { index: 2, image: { file: 'assets/page-02.png' } },
    ],
  };
}

// Keep unused import check clean for existsSync
void existsSync;
