import { describe, expect, it } from 'vitest';
import { buildPdfHtml } from '../src/main/pdf/template';
import {
  ageToTier,
  BOOK_THEME_PRESETS,
  resolveBookTheme,
  themeMotifSvg,
} from '../src/shared/bookThemes';
import type { Book } from '../src/shared/types';

function bookWithVisual(visual: NonNullable<Book['pages'][number]['visual']>): Book {
  const image = { file: null, thumbFile: null, prompt: '', source: 'none' as const, model: null };
  return {
    id: 'scene-test',
    profileId: 'profile',
    title: 'Scene Test',
    idea: 'A test',
    author: 'Bushi',
    format: 'chapter',
    genre: 'adventure',
    language: 'en',
    age: 7,
    pageCount: 1,
    favorite: false,
    status: 'complete',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    outline: '',
    bible: { setting: '', palette: [], style: '', characters: [] },
    cover: image,
    pages: [{
      index: 1,
      title: 'A Scene',
      text: 'A little story lives here.',
      panels: [],
      image,
      visual,
      visualIntensity: 'normal',
    }],
    modelsUsed: {},
    warnings: [],
  };
}

describe('BookTheme and scene blueprints', () => {
  it('maps ages to the three exact age tiers', () => {
    expect(ageToTier(1)).toBe('1-4');
    expect(ageToTier(4)).toBe('1-4');
    expect(ageToTier(5)).toBe('5-8');
    expect(ageToTier(8)).toBe('5-8');
    expect(ageToTier(9)).toBe('9+');
  });

  it('defines all five deterministic theme presets and CSS tokens', () => {
    expect(Object.keys(BOOK_THEME_PRESETS)).toEqual([
      'sunlit-meadow',
      'midnight-lantern',
      'pop-art',
      'paper-and-ink',
      'oceanic',
    ]);
    for (const theme of Object.values(BOOK_THEME_PRESETS)) {
      expect(theme.cssVars).toMatchObject({
        '--book-bg-canvas': expect.any(String),
        '--book-bg-dramatic': expect.any(String),
        '--book-bg-quiet': expect.any(String),
        '--book-ink': expect.any(String),
        '--book-accent': expect.any(String),
      });
      expect(theme.textureClass).toMatch(/^book-theme-texture-/);
      expect(themeMotifSvg(theme)).toContain('<svg');
    }
    expect(resolveBookTheme(undefined, 7).id).toBe('oceanic');
    expect(resolveBookTheme(undefined, 9).id).toBe('paper-and-ink');
  });

  it('keeps legacy pages on the legacy renderer when visual is absent', () => {
    const book = bookWithVisual({ kind: 'ambient', mood: 'quiet' });
    delete book.pages[0].visual;
    const html = buildPdfHtml(book);
    expect(html).toContain('class="sheet story text-only"');
    expect(html).not.toContain('scene-blueprint');
  });

  it('promotes legacy illustrated pages to the Balanced Storybook blueprint', () => {
    const book = bookWithVisual({ kind: 'ambient', mood: 'quiet' });
    book.pages[0].image = { file: 'page-1.png', thumbFile: null, prompt: 'legacy art', source: 'ai', model: 'legacy' };
    delete book.pages[0].visual;
    const html = buildPdfHtml(book);
    expect(html).toContain('scene-sheet scene-balanced');
    expect(html).toContain('legacy art');
  });

  it('renders the six scene blueprint families without changing the page contract', () => {
    const visuals: NonNullable<Book['pages'][number]['visual']>[] = [
      { kind: 'generated-full', prompt: 'hero', aspectRatio: '3:4' },
      { kind: 'generated-full', prompt: 'hero' },
      { kind: 'reuse-scene', sourcePageIndex: 0, focus: 'center' },
      { kind: 'typographic', emphasis: 'pull-quote', highlightText: 'WOW!' },
      { kind: 'generated-spot', prompt: 'vignette' },
      { kind: 'ambient', mood: 'warm', motif: 'stars' },
    ];
    for (const visual of visuals) {
      const book = bookWithVisual(visual);
      const html = buildPdfHtml(book);
      expect(html).toContain('scene-sheet');
    }
  });

  it('falls back from reuse-scene to Ambient Pause when the source image is absent', () => {
    const book = bookWithVisual({ kind: 'reuse-scene', sourcePageIndex: 0, focus: 'zoom-in' });
    const html = buildPdfHtml(book);
    expect(html).toContain('scene-ambient scene-ambient-quiet');
    expect(html).not.toContain('class="sheet scene-sheet scene-camera-pan');
  });

  it('resolves 1-based reuse-scene sourcePageIndex to the matching page image', () => {
    const book = bookWithVisual({ kind: 'generated-full', prompt: 'hero' });
    book.pageCount = 2;
    book.pages = [
      {
        index: 1,
        title: 'First Page',
        text: 'Start.',
        panels: [],
        image: { file: 'assets/page-01.png', prompt: 'hero', source: 'ai', model: 'gemini' },
        visual: { kind: 'generated-full', prompt: 'hero' },
        visualIntensity: 'dramatic',
      },
      {
        index: 2,
        title: 'Second Page',
        text: 'Zoom in.',
        panels: [],
        image: { file: null, prompt: '', source: 'none', model: null },
        visual: { kind: 'reuse-scene', sourcePageIndex: 1, focus: 'zoom-in' },
        visualIntensity: 'normal',
      },
    ];
    const html = buildPdfHtml(book);
    expect(html).toContain('scene-sheet scene-full-bleed');
    expect(html).toContain('scene-sheet scene-camera-pan');
    expect(html).toContain('assets/page-01.png');
  });
});
