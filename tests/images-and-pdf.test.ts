import { describe, expect, it } from 'vitest';
import {
  compressImage,
  dashscopeRoot,
  dashscopeSize,
  fallbackOpenAiSize,
  hasCustomImageEndpoint,
  imageApiKey,
  imageBaseUrl,
  pixelSize,
  sizeForAspect,
  transportOrder,
} from '../src/main/ai/imageClient';
import { placeholderSvg } from '../src/main/ai/placeholder';
import { extractJson } from '../src/main/ai/http';
import { buildPdfHtml } from '../src/main/pdf/template';
import { normalizeBook } from '../src/main/store/libraryStore';
import type { ApiConfig, Book } from '../src/shared/types';

function api(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    apiKey: 'sk-main',
    baseUrl: 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1',
    imageApiKey: '',
    imageBaseUrl: '',
    timeoutMs: 180000,
    ...overrides,
  };
}

describe('image size and storage weight', () => {
  it('translates DashScope size tiers and aspect pixel strings for OpenAI and DashScope endpoints', () => {
    expect(pixelSize('1K')).toBe('1024x1024');
    expect(pixelSize('2K')).toBe('2048x2048');
    expect(pixelSize('1024x1024')).toBe('1024x1024');
    expect(pixelSize('960*1280')).toBe('960x1280');
    expect(dashscopeSize('960x1280')).toBe('960*1280');
    expect(dashscopeSize('1280*960')).toBe('1280*960');
    expect(dashscopeSize('1K')).toBe('1K');
    expect(sizeForAspect('3:4', 'dashscope')).toBe('960*1280');
    expect(sizeForAspect('3:2', 'openai')).toBe('1344x896');
    expect(fallbackOpenAiSize('960x1280')).toBe('1024x1792');
    expect(fallbackOpenAiSize('1024x1792')).toBe('1024x1024');
    expect(fallbackOpenAiSize('1344x896')).toBe('1792x1024');
    expect(fallbackOpenAiSize('1024x1024')).toBe('1024x1024');
  });

  it('keeps the original bytes when no Electron image codec is available (Vitest/Node)', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const image = { buffer: png, ext: 'png' as const, model: 'wan2.7-image', transport: 'dashscope-multimodal' as const };
    expect(compressImage(image)).toBe(image);
  });

  it('never re-encodes a JPEG that is already compressed', () => {
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const image = { buffer: jpg, ext: 'jpg' as const, model: 'wan2.7-image', transport: 'openai' as const };
    expect(compressImage(image)).toBe(image);
  });
});

describe('Alibaba image endpoint resolution', () => {
  it('derives the native origin from the compatible-mode base URL', () => {
    expect(dashscopeRoot(api().baseUrl)).toBe('https://token-plan.ap-southeast-1.maas.aliyuncs.com');
    expect(dashscopeRoot('https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1')).toBe('https://token-plan.cn-beijing.maas.aliyuncs.com');
    expect(dashscopeRoot('https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe('https://dashscope.aliyuncs.com');
    expect(dashscopeRoot('https://dashscope-intl.aliyuncs.com/compatible-mode/v1/')).toBe('https://dashscope-intl.aliyuncs.com');
  });

  it('reuses the main key and base URL when no image override is set', () => {
    expect(imageApiKey(api())).toBe('sk-main');
    expect(imageBaseUrl(api())).toBe(api().baseUrl);
  });

  it('honours a separate image key and endpoint', () => {
    const custom = api({ imageApiKey: 'sk-image', imageBaseUrl: 'https://images.example.com/v1/' });
    expect(imageApiKey(custom)).toBe('sk-image');
    expect(imageBaseUrl(custom)).toBe('https://images.example.com/v1');
  });

  it('tries the synchronous multimodal endpoint first for every spec image model', () => {
    for (const model of ['wan2.7-image-pro', 'wan2.7-image', 'qwen-image-3.0-pro']) {
      expect(transportOrder(api(), model)[0]).toBe('dashscope-multimodal');
    }
  });

  it('only prefers OpenAI /images/generations for a custom non-Alibaba endpoint', () => {
    expect(hasCustomImageEndpoint(api())).toBe(false);
    const custom = api({ imageBaseUrl: 'https://images.example.com/v1' });
    expect(hasCustomImageEndpoint(custom)).toBe(true);
    expect(transportOrder(custom, 'wan2.7-image-pro')[0]).toBe('openai');
    expect(hasCustomImageEndpoint(api({ imageBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' }))).toBe(false);
  });
});

describe('offline placeholder art', () => {
  it('is always clearly labelled so it can never pass for AI art', () => {
    const svg = placeholderSvg({ seed: 'b1:cover', title: 'My Book', label: 'Placeholder art — image API unavailable', isCover: true });
    expect(svg).toContain('Placeholder art');
    expect(svg).toContain('<svg');
    expect(svg).toContain('width="1024"');
  });

  it('escapes XML in the title', () => {
    const svg = placeholderSvg({ seed: 's', title: '<script>&"', label: 'x' });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('is deterministic for the same seed', () => {
    const a = placeholderSvg({ seed: 'same', title: 'T', label: 'L' });
    const b = placeholderSvg({ seed: 'same', title: 'T', label: 'L' });
    expect(a).toBe(b);
  });
});

describe('model JSON extraction', () => {
  it('parses plain JSON', () => {
    expect(extractJson<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
  });

  it('strips code fences', () => {
    expect(extractJson<{ a: number }>('```json\n{"a":2}\n```')).toEqual({ a: 2 });
  });

  it('finds the object inside surrounding prose', () => {
    expect(extractJson<{ a: number }>('Sure! Here you go: {"a":3} Hope that helps.')).toEqual({ a: 3 });
  });

  it('handles braces inside strings', () => {
    expect(extractJson<{ a: string }>('{"a":"a } b { c"}')).toEqual({ a: 'a } b { c' });
  });

  it('throws when there is no JSON at all', () => {
    expect(() => extractJson('no json here')).toThrow();
  });
});

function book(overrides: Partial<Book> = {}): Book {
  const base = normalizeBook({
    id: 'b1',
    title: 'The Sleepy Moon',
    author: 'Layla',
    language: 'en',
    pageCount: 4,
    pages: [{ index: 1, title: 'One', text: 'Hello', panels: [], image: { file: 'assets/page-01.png', source: 'ai' } }],
    cover: { file: 'assets/cover.png', source: 'ai' },
  })!;
  return { ...base, ...overrides };
}

describe('PDF template', () => {
  it('renders LTR for English and RTL for Arabic with <bdi> isolation and Arabic pluralization', () => {
    expect(buildPdfHtml(book())).toContain('dir="ltr"');
    const arabic = buildPdfHtml(book({ language: 'ar', pageCount: 10 }));
    expect(arabic).toContain('dir="rtl"');
    expect(arabic).toContain('lang="ar"');
    expect(arabic).toContain('بقلم <bdi>Layla</bdi>');
    expect(arabic).toContain('10 صفحات');
    expect(buildPdfHtml(book({ language: 'ar', pageCount: 12 }))).toContain('12 صفحة');
  });

  it('includes the author wrapped in <bdi> on the title page', () => {
    const html = buildPdfHtml(book());
    expect(html).toContain('Written by <bdi>Layla</bdi>');
  });

  it('uses zero-crop object-fit contain on covers and story art and supports all 5 layouts', () => {
    const multi = book({
      pageCount: 5,
      pages: [
        { index: 1, title: 'Ch 1', text: 'Opening scene.', panels: [], layout: 'chapter-opener', image: { file: 'assets/page-01.jpg', prompt: '', source: 'ai', model: 'wan2.7-image' } },
        { index: 2, title: 'Left', text: 'Split left scene.', panels: [], layout: 'split-left', image: { file: 'assets/page-02.jpg', prompt: '', source: 'ai', model: 'wan2.7-image' } },
        { index: 3, title: 'Right', text: 'Split right scene.', panels: [], layout: 'split-right', image: { file: 'assets/page-03.jpg', prompt: '', source: 'ai', model: 'wan2.7-image' } },
        { index: 4, title: 'Banner', text: 'Panoramic vista.', panels: [], layout: 'top-banner', image: { file: 'assets/page-04.jpg', prompt: '', source: 'ai', model: 'wan2.7-image' } },
        {
          index: 5,
          title: 'Comic',
          text: 'Action beat.',
          panels: [
            { speaker: 'Sinbad', text: 'Hoist the sail!', caption: 'At dawn the sea roared.', sfx: 'WHOOSH!' },
            { speaker: 'Rami', text: 'Hold tight!', caption: '' },
          ],
          layout: 'comic-strip',
          image: { file: 'assets/page-05.jpg', prompt: '', source: 'ai', model: 'wan2.7-image' },
        },
      ],
    });
    const html = buildPdfHtml(multi);
    expect(html).toContain('object-fit: contain;');
    expect(html).not.toContain('object-fit: cover');
    expect(html).toContain('layout-chapter-opener');
    expect(html).toContain('layout-split-left');
    expect(html).toContain('layout-split-right');
    expect(html).toContain('layout-top-banner');
    expect(html).toContain('layout-comic-strip');
    expect(html).toContain('WHOOSH!');
    expect(html).toContain('speaker-pill');
    expect(html).toContain('panel-num');
  });

  it('embeds local assets through the bushi protocol and prints page numbers', () => {
    const html = buildPdfHtml(book());
    expect(html).toContain('bushi://app/library/b1/assets/cover.png');
    expect(html).toContain('bushi://app/library/b1/assets/page-01.png');
    expect(html).toContain('class="folio"');
    expect(html).toContain('@page { size: A4; margin: 0; }');
  });

  it('flags placeholder art in the printed book', () => {
    const flagged = buildPdfHtml(
      book({ cover: { file: 'assets/cover.svg', prompt: '', source: 'placeholder', model: null } }),
    );
    expect(flagged).toContain('Placeholder art — not AI generated');
  });

  it('escapes story text so a title cannot inject markup', () => {
    const html = buildPdfHtml(book({ title: '<img src=x onerror=alert(1)>' }));
    expect(html).not.toContain('<img src=x onerror');
    expect(html).toContain('&lt;img src=x');
  });
});