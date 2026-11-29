import { describe, expect, it } from 'vitest';
import {
  ageStyle,
  aspectForLayout,
  chapterNumberForPage,
  clampAge,
  clampPages,
  defaultPageLayout,
  formatLabel,
  formatPageCount,
  formatShort,
  HARD_MAX_PAGES,
  isImageAspect,
  isPageLayout,
  localizeDigits,
  MIN_PAGES,
  sizeForAspect,
} from '../src/shared/limits';
import { genreLabel } from '../src/shared/types';
import { normalizeBook } from '../src/main/store/libraryStore';
import { normalizeConfig } from '../src/main/store/configStore';

describe('25-page hard cap', () => {
  it('caps any requested page count at 25', () => {
    expect(clampPages(40)).toBe(HARD_MAX_PAGES);
    expect(clampPages(1000)).toBe(HARD_MAX_PAGES);
    expect(clampPages(25)).toBe(25);
  });

  it('caps at 25 even when Dad configures a higher maximum', () => {
    expect(clampPages(30, 99)).toBe(HARD_MAX_PAGES);
    expect(clampPages(26, 26)).toBe(HARD_MAX_PAGES);
  });

  it('honours a lower configured maximum', () => {
    expect(clampPages(20, 10)).toBe(10);
    expect(clampPages(8, 10)).toBe(8);
  });

  it('never goes below the minimum', () => {
    expect(clampPages(0)).toBe(MIN_PAGES);
    expect(clampPages(-5)).toBe(MIN_PAGES);
  });

  it('survives nonsense input', () => {
    expect(clampPages('nonsense')).toBe(8);
    expect(clampPages(undefined)).toBe(8);
  });

  it('clamps Dad’s maxPages setting into 4..25', () => {
    expect(normalizeConfig({ limits: { maxPages: 90, dailyBookLimit: null } }).limits.maxPages).toBe(25);
    expect(normalizeConfig({ limits: { maxPages: 1, dailyBookLimit: null } }).limits.maxPages).toBe(4);
  });

  it('caps page count when loading a book from disk', () => {
    const book = normalizeBook({ id: 'b1', title: 'T', pageCount: 90, pages: [] });
    expect(book?.pageCount).toBe(25);
  });
});

describe('age clamping and style', () => {
  it('clamps ages into 1..12', () => {
    expect(clampAge(0)).toBe(1);
    expect(clampAge(99)).toBe(12);
    expect(clampAge(7)).toBe(7);
    expect(clampAge('abc')).toBe(7);
  });

  it('scales density with age', () => {
    const toddler = ageStyle(2);
    const older = ageStyle(11);
    expect(toddler.band).toBe('toddler');
    expect(older.band).toBe('older');
    expect(toddler.tashkeel).toBe(false);
    expect(older.tashkeel).toBe(false);
    expect(Number(older.wordsPerPage.split('-')[0])).toBeGreaterThan(Number(toddler.wordsPerPage.split('-')[1]));
  });
});

describe('Arabic book chrome', () => {
  it('localizes format labels', () => {
    expect(formatLabel('chapter')).toBe('Chapter Book');
    expect(formatLabel('graphic')).toBe('Graphic Novel');
    expect(formatLabel('chapter', 'ar')).toBe('كتاب فصول');
    expect(formatLabel('graphic', 'ar')).toBe('رواية مصورة');
    expect(formatShort('chapter', 'ar')).toBe('فصول');
    expect(formatShort('chapter')).toBe('Chapter');
  });

  it('localizes genre labels', () => {
    expect(genreLabel('bedtime')).toBe('Bedtime');
    expect(genreLabel('bedtime', 'ar')).toBe('حكايات النوم');
    expect(genreLabel('history', 'ar')).toBe('تاريخ العصر الذهبي');
  });

  it('renders Arabic-Indic digits on Arabic books only', () => {
    expect(localizeDigits(8, 'ar')).toBe('٨');
    expect(localizeDigits(12, 'ar')).toBe('١٢');
    expect(localizeDigits(12)).toBe('12');
  });

  it('applies Arabic counted-noun grammar to page counts', () => {
    expect(formatPageCount(1, 'ar')).toBe('صفحة واحدة');
    expect(formatPageCount(2, 'ar')).toBe('صفحتان');
    expect(formatPageCount(3, 'ar')).toBe('3 صفحات');
    expect(formatPageCount(6, 'ar')).toBe('6 صفحات');
    expect(formatPageCount(10, 'ar')).toBe('10 صفحات');
    expect(formatPageCount(11, 'ar')).toBe('11 صفحة');
    expect(formatPageCount(25, 'ar')).toBe('25 صفحة');
    expect(formatPageCount(1, 'en')).toBe('1 page');
    expect(formatPageCount(10, 'en')).toBe('10 pages');
  });
});

describe('predefined page layouts and aspect ratios', () => {
  it('validates known layouts and aspect strings', () => {
    expect(isPageLayout('chapter-opener')).toBe(true);
    expect(isPageLayout('split-left')).toBe(true);
    expect(isPageLayout('split-right')).toBe(true);
    expect(isPageLayout('top-banner')).toBe(true);
    expect(isPageLayout('comic-strip')).toBe(true);
    expect(isPageLayout('unknown')).toBe(false);
    expect(isImageAspect('3:4')).toBe(true);
    expect(isImageAspect('4:3')).toBe(true);
    expect(isImageAspect('3:2')).toBe(true);
    expect(isImageAspect('1:1')).toBe(true);
    expect(isImageAspect('16:9')).toBe(false);
  });

  it('respects stored layout and falls back to balanced defaults for legacy books', () => {
    expect(defaultPageLayout({ format: 'chapter' }, { index: 3, panels: [], layout: 'top-banner' })).toBe('top-banner');
    expect(defaultPageLayout({ format: 'chapter' }, { index: 1, panels: [] })).toBe('chapter-opener');
    expect(defaultPageLayout({ format: 'chapter' }, { index: 2, panels: [] })).toBe('split-left');
    expect(defaultPageLayout({ format: 'chapter' }, { index: 3, panels: [] })).toBe('top-banner');
    expect(defaultPageLayout({ format: 'chapter' }, { index: 4, panels: [] })).toBe('split-right');
    expect(defaultPageLayout({ format: 'graphic' }, { index: 1, panels: [] })).toBe('comic-strip');
    expect(defaultPageLayout({ format: 'graphic' }, { index: 1, panels: [], layout: 'top-banner' })).toBe('top-banner');
  });

  it('maps each layout to exact Bailian and OpenAI pixel sizes', () => {
    expect(aspectForLayout('split-left')).toBe('3:4');
    expect(aspectForLayout('split-right')).toBe('3:4');
    expect(aspectForLayout('chapter-opener')).toBe('4:3');
    expect(aspectForLayout('comic-strip')).toBe('4:3');
    expect(aspectForLayout('top-banner')).toBe('3:2');

    expect(sizeForAspect('3:4', 'dashscope')).toBe('960*1280');
    expect(sizeForAspect('3:4', 'openai')).toBe('960x1280');
    expect(sizeForAspect('4:3', 'dashscope')).toBe('1280*960');
    expect(sizeForAspect('4:3', 'openai')).toBe('1280x960');
    expect(sizeForAspect('3:2', 'dashscope')).toBe('1344*896');
    expect(sizeForAspect('3:2', 'openai')).toBe('1344x896');
    expect(sizeForAspect('1:1', 'dashscope')).toBe('1024*1024');
    expect(sizeForAspect('1:1', 'openai')).toBe('1024x1024');
  });

  it('numbers chapter-opener pages sequentially (1, 2, 3) regardless of page index', () => {
    const pages = [
      { index: 1, panels: [], layout: 'chapter-opener' as const },
      { index: 2, panels: [], layout: 'split-left' as const },
      { index: 5, panels: [], layout: 'chapter-opener' as const },
      { index: 10, panels: [], layout: 'chapter-opener' as const },
    ];
    const book = { format: 'chapter' as const, pages };
    expect(chapterNumberForPage(book, pages[0])).toBe(1);
    expect(chapterNumberForPage(book, pages[2])).toBe(2);
    expect(chapterNumberForPage(book, pages[3])).toBe(3);
  });
});