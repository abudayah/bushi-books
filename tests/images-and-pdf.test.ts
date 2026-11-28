import { describe, expect, it } from 'vitest';
import {
  compressImage,
  dashscopeRoot,
  hasCustomImageEndpoint,
  imageApiKey,
  imageBaseUrl,
  pixelSize,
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
  it('translates DashScope size tiers into pixels for OpenAI-compatible endpoints', () => {
    expect(pixelSize('1K')).toBe('1024x1024');
    expect(pixelSize('2K')).toBe('2048x2048');
    expect(pixelSize('1024x1024')).toBe('1024x1024');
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
  it('renders LTR for English and RTL for Arabic', () => {
    expect(buildPdfHtml(book())).toContain('dir="ltr"');
    const arabic = buildPdfHtml(book({ language: 'ar' }));
    expect(arabic).toContain('dir="rtl"');
    expect(arabic).toContain('lang="ar"');
    expect(arabic).toContain('بقلم Layla');
  });

  it('includes the author on the cover and title page', () => {
    const html = buildPdfHtml(book());
    expect(html).toContain('Written by Layla');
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