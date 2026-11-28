import { describe, expect, it } from 'vitest';
import { coverPrompt, pagePrompt } from '../src/main/ai/prompts';
import { ageStyle } from '../src/shared/limits';
import { normalizeBook } from '../src/main/store/libraryStore';
import type { Book } from '../src/shared/types';

function book(overrides: Partial<Book> = {}): Book {
  const base = normalizeBook({
    id: 'b1',
    title: 'The Sleepy Moon',
    author: 'Layla',
    language: 'en',
    pageCount: 4,
    outline: 'A small fox helps the moon find its way back to bed.',
    pages: [{ index: 1, title: 'One', text: 'Hello', panels: [], image: { file: null, source: 'none' } }],
  })!;
  return { ...base, ...overrides };
}

describe('cover illustration prompt', () => {
  it('forbids every kind of lettering so the app can overlay its own title', () => {
    const prompt = coverPrompt(book()).toLowerCase();
    for (const banned of ['no text', 'no title', 'no letters', 'no words', 'no numbers', 'no watermark', 'no signature']) {
      expect(prompt).toContain(banned);
    }
    expect(prompt).toContain('any language or script');
  });

  it('asks for clean breathing room at the top and the bottom for the HTML/PDF overlay', () => {
    const prompt = coverPrompt(book()).toLowerCase();
    expect(prompt).toContain('top');
    expect(prompt).toContain('bottom');
    expect(prompt).toContain('breathing room');
  });

  it('keeps page illustrations wordless too', () => {
    const prompt = pagePrompt(book(), book().pages[0]).toLowerCase();
    expect(prompt).toContain('no text');
    expect(prompt).toContain('no letters');
  });
});

describe('per-page word budget fits a real book page', () => {
  const upper = (age: number) => Number(ageStyle(age).wordsPerPage.split('-')[1]);

  it('keeps ages 7-12 concise enough to render without inner scrollbars', () => {
    expect(upper(7)).toBeLessThanOrEqual(65);
    expect(upper(9)).toBeLessThanOrEqual(65);
    expect(upper(11)).toBeLessThanOrEqual(80);
    expect(upper(12)).toBeLessThanOrEqual(80);
  });

  it('still scales up with age', () => {
    expect(upper(11)).toBeGreaterThan(upper(7));
    expect(upper(7)).toBeGreaterThan(Number(ageStyle(5).wordsPerPage.split('-')[1]));
  });
});