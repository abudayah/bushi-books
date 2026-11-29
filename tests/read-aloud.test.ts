import { describe, expect, it } from 'vitest';
import { buildReadAloudQueue, extractPageSpeechText, READ_ALOUD_PREFETCH_PAGES } from '../src/renderer/lib/useReadAloud';
import type { BookPage } from '../src/shared/types';

function page(index: number, text = `Page ${index}`, title = `Title ${index}`): BookPage {
  return {
    index,
    title,
    text,
    panels: [],
    image: { file: null, prompt: '', source: 'none', model: null },
  };
}

describe('Continuous read-aloud queue', () => {
  it('keeps the whole readable story after the selected starting page', () => {
    const pages = [page(1), page(2), page(3), page(4)];

    expect(buildReadAloudQueue(pages, 2).map((item) => item.index)).toEqual([2, 3, 4]);
    expect(buildReadAloudQueue(pages).map((item) => item.index)).toEqual([1, 2, 3, 4]);
  });

  it('skips pages with no readable text without changing page order', () => {
    const pages = [page(1, '', ''), page(2, 'Hello'), page(3, 'World')];

    expect(buildReadAloudQueue(pages).map((item) => item.index)).toEqual([2, 3]);
    expect(extractPageSpeechText(pages[0])).toBe('Title 1');
  });

  it('prefetches exactly two pages ahead of the page being played', () => {
    expect(READ_ALOUD_PREFETCH_PAGES).toBe(2);
  });

  it('falls back to the full queue if the requested starting page is missing', () => {
    const pages = [page(1), page(2), page(3)];

    expect(buildReadAloudQueue(pages, 99).map((item) => item.index)).toEqual([1, 2, 3]);
  });
});
