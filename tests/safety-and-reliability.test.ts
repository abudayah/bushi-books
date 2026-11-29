import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BookGenerator } from '../src/main/ai/generator';
import { retryWithBackoff } from '../src/main/ai/http';
import { DEFAULT_NEGATIVE_PROMPT, generateImage } from '../src/main/ai/imageClient';
import { createCoverThumbnail, downscaleImageForPdf, type NativeImageModule } from '../src/main/ai/imageCodec';
import { coverPrompt, outlineMessages, storyMessages } from '../src/main/ai/prompts';
import {
  checkSafetyBlocklist,
  FRIENDLY_SAFETY_IDEA_ERROR,
  isModerationError,
  sanitizeImagePromptForSafety,
  verifySafetyWithModel,
} from '../src/main/ai/safety';
import { chatJson } from '../src/main/ai/textClient';
import { sanitizePdfFilename } from '../src/main/pdf/export';
import { buildPdfHtml } from '../src/main/pdf/template';
import { loadSkills } from '../src/main/skills';
import { ConfigStore } from '../src/main/store/configStore';
import { DiagnosticsStore } from '../src/main/store/diagnosticsStore';
import { LibraryStore } from '../src/main/store/libraryStore';
import { ProfileStore } from '../src/main/store/profileStore';
import { localDateKey, StateStore } from '../src/main/store/stateStore';
import type { Book, GenerationProgress } from '../src/shared/types';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('M4 safety blocklist & moderation detection', () => {
  it('blocks prophet depiction in idea, story, and image prompts while allowing boilerplate', () => {
    expect(checkSafetyBlocklist('draw Prophet Muhammad in the desert', 'idea').safe).toBe(false);
    expect(checkSafetyBlocklist('a portrait of prophet musa', 'imagePrompt').safe).toBe(false);
    expect(checkSafetyBlocklist('رسم النبي في الغابة', 'idea').safe).toBe(false);

    // Our own coverPrompt boilerplate includes "never depict prophets, messengers or religious figures"
    const sampleBook = {
      id: 'b1',
      profileId: 'p1',
      title: 'The Kind Fox',
      idea: 'a fox shares apples',
      author: 'Layla',
      format: 'chapter' as const,
      genre: 'kindness' as const,
      language: 'en' as const,
      age: 6,
      pageCount: 4,
      favorite: false,
      status: 'complete' as const,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      outline: 'A fox shares apples with neighbors.',
      bible: { setting: 'sunny meadow', style: '2D gouache', palette: ['#FFD166'], characters: [] },
      cover: { file: null, prompt: '', source: 'none' as const, model: null },
      pages: [],
      modelsUsed: {},
      warnings: [],
    } satisfies Book;
    expect(checkSafetyBlocklist(coverPrompt(sampleBook), 'imagePrompt').safe).toBe(true);
  });

  it('detects provider moderation errors and sanitizes unsafe prompts', () => {
    expect(isModerationError(new Error('DataInspectionFailed: Input data may contain inappropriate content.'))).toBe(true);
    expect(isModerationError(new Error('IMAGE_SAFETY blocked'))).toBe(true);
    expect(isModerationError(new Error('timeout'))).toBe(false);

    const sanitized = sanitizeImagePromptForSafety('a scary demon with wine');
    expect(sanitized.toLowerCase()).not.toContain('demon');
    expect(sanitized.toLowerCase()).not.toContain('wine');
    expect(sanitized.toLowerCase()).toContain('no text, letters, signs, labels or writing anywhere in the image');
  });

  it('runs second-pass fast-model safety check with strict JSON', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"safe":false,"issues":["scary"]}' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as typeof fetch;

    const result = await verifySafetyWithModel(
      { apiKey: 'sk-test', baseUrl: 'https://example.com/v1', imageApiKey: '', imageBaseUrl: '', timeoutMs: 5000 },
      'qwen3.8-flash',
      'alibaba',
      'idea',
      'A spooky monster chases kids',
    );
    expect(result).toEqual({ safe: false, issues: ['scary'], source: 'model' });
  });
});

describe('S3 HTTP backoff, JSON repair retry, offline, resume, and powerSaveBlocker', () => {
  it('retries transient 429/500 responses with backoff and respects AbortSignal', async () => {
    let attempts = 0;
    const value = await retryWithBackoff(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          const { HttpError } = await import('../src/main/ai/http');
          throw new HttpError('busy', 503, '');
        }
        return 'ok';
      },
      { retries: 2, baseMs: 5 },
    );
    expect(value).toBe('ok');
    expect(attempts).toBe(3);

    const controller = new AbortController();
    controller.abort();
    await expect(retryWithBackoff(async () => 'never', { retries: 2, baseMs: 5, signal: controller.signal })).rejects.toThrow();
  });

  it('repairs malformed JSON once in chatJson', async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      const content = calls === 1 ? 'not json at all' : '{"pages":[{"title":"P1","beat":"Start"}]}';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const parsed = await chatJson<{ pages: { title: string; beat: string }[] }>(
      { apiKey: 'sk-test', baseUrl: 'https://example.com/v1', imageApiKey: '', imageBaseUrl: '', timeoutMs: 5000 },
      'qwen4-max',
      [{ role: 'user', content: 'hi' }],
      {
        validate: (v): v is { pages: { title: string; beat: string }[] } =>
          Boolean(v && typeof v === 'object' && Array.isArray((v as { pages?: unknown }).pages)),
      },
    );
    expect(calls).toBe(2);
    expect(parsed.pages).toHaveLength(1);
  });

  describe('BookGenerator S3 & M4 integration', () => {
    let root = '';
    let events: GenerationProgress[] = [];
    let config: ConfigStore;
    let profiles: ProfileStore;
    let library: LibraryStore;
    let profileId = '';

    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'bushi-safe-'));
      events = [];
      config = new ConfigStore(root);
      profiles = new ProfileStore(root);
      library = new LibraryStore(root);
      profileId = profiles.create({ name: 'Anas', age: 7, avatar: '🦊' }).id;
      config.update({ api: { apiKey: 'sk-test-123' } });
    });

    afterEach(() => {
      rmSync(root, { recursive: true, force: true });
    });

    const settle = () => new Promise((resolve) => setTimeout(resolve, 140));

    it('fails with clear offline message when offline', async () => {
      const gen = new BookGenerator({
        config,
        skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
        library,
        profiles,
        state: new StateStore(root),
        diagnostics: new DiagnosticsStore(root, config),
        emit: (p) => events.push(p),
        isOnline: () => false,
      });

      gen.start({
        profileId,
        title: 'Offline Book',
        idea: 'a sunny day',
        format: 'chapter',
        genre: 'adventure',
        language: 'en',
        pageCount: 4,
        age: 7,
      });
      await settle();
      const last = events[events.length - 1];
      expect(last.phase).toBe('error');
      expect(last.error).toContain('Bushi needs the internet to make new books. Your old books still open.');
    });

    it('acquires and releases powerSaveBlocker during generation', async () => {
      const start = vi.fn(() => 42);
      const stop = vi.fn();
      const gen = new BookGenerator({
        config,
        skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
        library,
        profiles,
        state: new StateStore(root),
        diagnostics: new DiagnosticsStore(root, config),
        emit: (p) => events.push(p),
        isOnline: () => false,
        powerSaveBlocker: { start, stop },
      });

      gen.start({
        profileId,
        title: 'Power Save',
        idea: 'a garden',
        format: 'chapter',
        genre: 'adventure',
        language: 'en',
        pageCount: 4,
        age: 7,
      });
      await settle();
      expect(start).toHaveBeenCalledWith('prevent-app-suspension');
      expect(stop).toHaveBeenCalledWith(42);
    });

    it('blocks unsafe ideas immediately with friendly child-safe error', async () => {
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as unknown as typeof fetch;
      const gen = new BookGenerator({
        config,
        skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
        library,
        profiles,
        state: new StateStore(root),
        diagnostics: new DiagnosticsStore(root, config),
        emit: (p) => events.push(p),
      });

      gen.start({
        profileId,
        title: 'Blocked',
        idea: 'draw Prophet Muhammad in a cave',
        format: 'chapter',
        genre: 'history',
        language: 'en',
        pageCount: 4,
        age: 7,
      });
      await settle();
      const last = events[events.length - 1];
      expect(last.phase).toBe('error');
      expect(last.error).toBe(FRIENDLY_SAFETY_IDEA_ERROR);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('resumes per-page without duplicating already written pages or re-painting existing AI art', async () => {
      const gen = new BookGenerator({
        config,
        skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
        library,
        profiles,
        state: new StateStore(root),
        diagnostics: new DiagnosticsStore(root, config),
        emit: (p) => events.push(p),
        safetyCheck: false,
      });

      const { bookId } = gen.start({
        profileId,
        title: 'Resume Book',
        idea: 'a little boat',
        format: 'chapter',
        genre: 'adventure',
        language: 'en',
        pageCount: 4,
        age: 6, // batchSize = 5, so 1 story batch covers all 4 pages
      });
      // Wait for offline/no-fetch failure
      globalThis.fetch = (async () => { throw new Error('fetch failed'); }) as typeof fetch;
      await settle();

      // Seed partial progress: outline, 4 written pages, and AI cover + page 1 on disk
      const coverFile = library.writeAsset(bookId, 'cover.jpg', Buffer.from('cover-bytes'));
      const p1File = library.writeAsset(bookId, 'page-01.jpg', Buffer.from('p1-bytes'));
      const partial = library.get(bookId)!;
      library.save({
        ...partial,
        status: 'failed',
        outline: 'A boat sails across a calm bay.',
        beats: [
          { title: 'One', beat: 'Launch', layout: 'chapter-opener' },
          { title: 'Two', beat: 'Wave', layout: 'split-left' },
          { title: 'Three', beat: 'Island', layout: 'top-banner' },
          { title: 'Four', beat: 'Home', layout: 'split-right' },
        ],
        cover: { file: coverFile, prompt: 'cover', source: 'ai', model: 'wan2.7-image-pro', aspect: '3:4' },
        pages: [
          { index: 1, title: 'One', text: 'Page 1 text', panels: [], layout: 'chapter-opener', image: { file: p1File, prompt: 'p1', source: 'ai', model: 'wan2.7-image', aspect: '3:4' } },
          { index: 2, title: 'Two', text: 'Page 2 text', panels: [], layout: 'split-left', image: { file: null, prompt: 'p2', source: 'none', model: null, aspect: '3:4' } },
          { index: 3, title: 'Three', text: 'Page 3 text', panels: [], layout: 'top-banner', image: { file: null, prompt: 'p3', source: 'none', model: null, aspect: '3:2' } },
          { index: 4, title: 'Four', text: 'Page 4 text', panels: [], layout: 'split-right', image: { file: null, prompt: 'p4', source: 'none', model: null, aspect: '3:4' } },
        ],
      });

      const imageRequests: string[] = [];
      const textRequests: string[] = [];
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url.includes('/chat/completions')) {
          textRequests.push(url);
          return new Response('{}', { status: 200 });
        }
        if (url.includes('multimodal-generation')) {
          imageRequests.push(url);
          return new Response(
            JSON.stringify({ output: { choices: [{ message: { content: [{ image: 'https://cdn.example.com/art.png' }] } }] } }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === 'https://cdn.example.com/art.png') {
          return new Response(Buffer.from('png-bytes'), { status: 200 });
        }
        throw new Error(`Unexpected URL ${url}`);
      }) as typeof fetch;

      events = [];
      gen.retry(bookId);
      await settle();

      const final = events[events.length - 1];
      expect(final.phase).toBe('done');
      // 0 text calls (reused outline + all 4 story pages), and only 3 image calls (pages 2, 3, 4 — reused cover & page 1)
      expect(textRequests).toHaveLength(0);
      expect(imageRequests).toHaveLength(3);
      expect(library.get(bookId)!.pages).toHaveLength(4);
    });
  });
});

describe('S5 thumbnails/downscaling & S6 negative_prompt', () => {
  it('creates ~480px cover thumbnail and downscales PDF images when nativeImage is available', () => {
    const resizeCalls: { width?: number; height?: number }[] = [];
    const mockCodec: NativeImageModule = {
      createFromBuffer: () => ({
        isEmpty: () => false,
        getSize: () => ({ width: 2000, height: 2800 }),
        resize: (opts) => {
          resizeCalls.push(opts);
          return {
            isEmpty: () => false,
            toJPEG: () => Buffer.from('small-jpeg'),
          };
        },
        toJPEG: () => Buffer.from('jpeg'),
      }),
    };

    const thumb = createCoverThumbnail(Buffer.alloc(5000, 1), 480, 82, mockCodec);
    expect(thumb?.toString()).toBe('small-jpeg');
    expect(resizeCalls[0]).toEqual({ width: 480 });

    const pdfImg = downscaleImageForPdf(Buffer.alloc(5000, 1), 1400, 84, mockCodec);
    expect(pdfImg.toString()).toBe('small-jpeg');
    expect(resizeCalls[1]).toEqual({ height: 1400 });
  });

  it('sends negative_prompt to DashScope image endpoints', async () => {
    let sentBody: Record<string, unknown> | null = null;
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url.includes('multimodal-generation')) {
        sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ output: { choices: [{ message: { content: [{ image: 'https://cdn.example.com/p.png' }] } }] } }),
          { status: 200 },
        );
      }
      return new Response(Buffer.from('img'), { status: 200 });
    }) as typeof fetch;

    await generateImage(
      { apiKey: 'sk-test', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', imageApiKey: '', imageBaseUrl: '', timeoutMs: 5000 },
      'wan2.7-image',
      'a sunny garden',
    );
    expect((sentBody as { parameters?: { negative_prompt?: string } } | null)?.parameters?.negative_prompt).toBe(
      DEFAULT_NEGATIVE_PROMPT,
    );
  });
});

describe('M7 privacy minimisation', () => {
  it('omits child real name and exact age from prompts unless opted in', () => {
    const req = {
      profileId: 'p1',
      title: 'Star Garden',
      idea: 'planting glowing seeds',
      format: 'chapter' as const,
      genre: 'science' as const,
      language: 'en' as const,
      pageCount: 4,
      age: 7,
    };
    const defaultMsgs = outlineMessages(req, 'SecretRealName', { skills: '', steering: [] });
    expect(defaultMsgs[1].content).not.toContain('SecretRealName');
    expect(defaultMsgs[1].content).not.toContain('7-year-old');
    expect(defaultMsgs[1].content).toContain('a young reader');
    expect(defaultMsgs[1].content).toContain('middle readers');

    const optedInMsgs = outlineMessages(req, 'SecretRealName', {
      skills: '',
      steering: [],
      includeChildDetailsInPrompts: true,
    });
    expect(optedInMsgs[1].content).toContain('SecretRealName');
    expect(optedInMsgs[1].content).toContain('7-year-old');

    const book = {
      ...req,
      id: 'b1',
      author: 'SecretRealName',
      favorite: false,
      status: 'generating' as const,
      createdAt: '',
      updatedAt: '',
      outline: 'A garden grows.',
      bible: { setting: 'garden', style: '2D', palette: [], characters: [] },
      cover: { file: null, prompt: '', source: 'none' as const, model: null },
      pages: [],
      modelsUsed: {},
      warnings: [],
    };
    const storyDefault = storyMessages(book, [{ title: 'P1', beat: 'Seeds' }], 1, { skills: '', steering: [] }, '');
    expect(storyDefault[1].content).not.toContain('SecretRealName');
    expect(storyDefault[1].content).not.toContain('Reader age: 7');
  });
});

describe('Section 6: localDateKey, bidi/Windows PDF filename, HTML escaping', () => {
  it('formats local calendar date without UTC drift', () => {
    const lateNight = new Date(2026, 4, 15, 23, 55, 0);
    expect(localDateKey(lateNight)).toBe('2026-05-15');
  });

  it('sanitizes Windows-illegal chars, bidi controls, and reserved device names in PDF filenames', () => {
    expect(sanitizePdfFilename('CON')).toBe('Bushi Book.pdf');
    expect(sanitizePdfFilename('  <Gemini> مغامرة: NUL?  ')).toBe('Gemini مغامرة NUL.pdf');
    expect(sanitizePdfFilename('Story\u202E\u200F...  ')).toBe('Story.pdf');
  });

  it('HTML-escapes all user and AI text in PDF template and sets dir="auto"', () => {
    const html = buildPdfHtml({
      id: 'b1',
      profileId: 'p1',
      title: '<script>alert(1)</script> Gemini مغامرة',
      idea: '',
      author: 'Layla "L" & Co',
      format: 'chapter',
      genre: 'adventure',
      language: 'ar',
      age: 8,
      pageCount: 1,
      favorite: false,
      status: 'complete',
      createdAt: '',
      updatedAt: '',
      outline: '',
      bible: { setting: '', style: '', palette: [], characters: [] },
      cover: { file: 'assets/cover.jpg', prompt: '', source: 'ai', model: null },
      pages: [
        {
          index: 1,
          title: '<img onerror=x>',
          text: 'مرحبا Gemini <b>bold</b>',
          panels: [],
          layout: 'chapter-opener',
          image: { file: 'assets/page-01.jpg', prompt: '', source: 'ai', model: null },
        },
      ],
      modelsUsed: {},
      warnings: [],
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img onerror');
    expect(html).not.toContain('<b>bold</b>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('dir="auto"');
  });
});
