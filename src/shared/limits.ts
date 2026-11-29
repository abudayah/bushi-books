import {
  IMAGE_ASPECTS,
  PAGE_LAYOUTS,
  type Book,
  type BookFormat,
  type BookLanguage,
  type BookPage,
  type Genre,
  type ImageAspect,
  type PageLayout,
} from './types';

export const HARD_MAX_PAGES = 25;
export const MIN_PAGES = 4;
export const MIN_AGE = 1;
export const MAX_AGE = 12;
export const DEFAULT_PIN = '1308';

export function clampAge(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 7;
  return Math.min(MAX_AGE, Math.max(MIN_AGE, n));
}

/** Page count is hard-capped at 25 regardless of what Dad's settings or the UI ask for. */
export function clampPages(value: unknown, configuredMax: number = HARD_MAX_PAGES): number {
  const ceiling = Math.min(HARD_MAX_PAGES, Math.max(MIN_PAGES, Math.floor(Number(configuredMax) || HARD_MAX_PAGES)));
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return Math.min(8, ceiling);
  return Math.min(ceiling, Math.max(MIN_PAGES, n));
}

export interface AgeStyle {
  band: 'toddler' | 'early' | 'middle' | 'older';
  wordsPerPage: string;
  sentencesPerPage: string;
  vocabulary: string;
  tashkeel: boolean;
  panelsPerPage: string;
}

export function ageStyle(age: number): AgeStyle {
  const a = clampAge(age);
  if (a <= 3) {
    return {
      band: 'toddler',
      wordsPerPage: '10-25',
      sentencesPerPage: '1-2',
      vocabulary: 'tiny everyday words, lots of repetition and sound words',
      tashkeel: false,
      panelsPerPage: '1-2',
    };
  }
  if (a <= 6) {
    return {
      band: 'early',
      wordsPerPage: '30-55',
      sentencesPerPage: '2-4',
      vocabulary: 'simple concrete words, short sentences, lively cause-and-effect, gentle page-turn hooks',
      tashkeel: false,
      panelsPerPage: '2',
    };
  }
  if (a <= 9) {
    return {
      band: 'middle',
      wordsPerPage: '65-95',
      sentencesPerPage: '4-6',
      vocabulary: 'vivid everyday language, concrete sensory detail, expressive dialogue and playful banter',
      tashkeel: false,
      panelsPerPage: '2-3',
    };
  }
  return {
    band: 'older',
    wordsPerPage: '95-135',
    sentencesPerPage: '5-8',
    vocabulary: 'rich middle-grade narrative prose, concrete senses, distinct voices, genuine suspense and clever turns',
    tashkeel: false,
    panelsPerPage: '2-3',
  };
}

export function isPageLayout(value: unknown): value is PageLayout {
  return typeof value === 'string' && (PAGE_LAYOUTS as readonly string[]).includes(value);
}

export function isImageAspect(value: unknown): value is ImageAspect {
  return typeof value === 'string' && (IMAGE_ASPECTS as readonly string[]).includes(value);
}

/** Resolves a page's layout from its stored choice, or derives a balanced varied default for legacy books. */
export function defaultPageLayout(
  book: Pick<Book, 'format'>,
  page: Pick<BookPage, 'index' | 'panels' | 'layout'>,
): PageLayout {
  if (isPageLayout(page.layout)) return page.layout;
  if (book.format === 'graphic' || page.panels.length > 0) return 'comic-strip';
  if (page.index === 1 || page.index % 5 === 1) return 'chapter-opener';
  const cycle: PageLayout[] = ['split-left', 'top-banner', 'split-right'];
  return cycle[Math.max(0, page.index - 2) % cycle.length];
}

export function aspectForLayout(layout: PageLayout): ImageAspect {
  switch (layout) {
    case 'split-left':
    case 'split-right':
      return '3:4';
    case 'top-banner':
      return '3:2';
    case 'chapter-opener':
    case 'comic-strip':
      return '4:3';
  }
}

/** Sequential 1-based chapter number across a book's chapter-opener pages (1, 2, 3…). */
export function chapterNumberForPage(
  book: { format: BookFormat; pages: Pick<BookPage, 'index' | 'panels' | 'layout'>[] },
  page: Pick<BookPage, 'index' | 'panels' | 'layout'>,
): number {
  let count = 0;
  for (const p of book.pages) {
    if (defaultPageLayout(book, p) === 'chapter-opener') count += 1;
    if (p.index === page.index) return Math.max(1, count);
  }
  return 1;
}

export const ASPECT_DIMENSIONS: Record<ImageAspect, { width: number; height: number }> = {
  '3:4': { width: 960, height: 1280 },
  '4:3': { width: 1280, height: 960 },
  '3:2': { width: 1344, height: 896 },
  '1:1': { width: 1024, height: 1024 },
};

/** Exact Bailian / OpenAI pixel dimensions (multiples of 16, total pixels in [768^2, 2048^2]). */
export function sizeForAspect(aspect: ImageAspect, format: 'dashscope' | 'openai' = 'dashscope'): string {
  const { width, height } = ASPECT_DIMENSIONS[aspect];
  return format === 'openai' ? `${width}x${height}` : `${width}*${height}`;
}

/** Arabic counted-noun rules: 1 = صفحة واحدة, 2 = صفحتان, 3..10 = N صفحات, 11+ = N صفحة. */
export function formatPageCount(count: number, language: BookLanguage = 'en'): string {
  const n = Math.max(0, Math.round(count));
  if (language === 'ar') {
    if (n === 1) return 'صفحة واحدة';
    if (n === 2) return 'صفحتان';
    if (n >= 3 && n <= 10) return `${n} صفحات`;
    return `${n} صفحة`;
  }
  return n === 1 ? '1 page' : `${n} pages`;
}

export function formatLabel(format: BookFormat, language: BookLanguage = 'en'): string {
  if (language === 'ar') return format === 'graphic' ? 'رواية مصورة' : 'كتاب فصول';
  return format === 'graphic' ? 'Graphic Novel' : 'Chapter Book';
}

/** Compact form for the cover footer strip. */
export function formatShort(format: BookFormat, language: BookLanguage = 'en'): string {
  if (language === 'ar') return format === 'graphic' ? 'مصوّرة' : 'فصول';
  return format === 'graphic' ? 'Graphic' : 'Chapter';
}

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

export function localizeDigits(value: number | string, language: BookLanguage = 'en'): string {
  const text = String(value);
  if (language !== 'ar') return text;
  return text.replace(/[0-9]/g, (digit) => ARABIC_DIGITS[Number(digit)]);
}

export function genreSeed(genre: Genre): string {
  const seeds: Record<Genre, string> = {
    adventure: 'a brave journey with a map, a puzzle and a safe return home',
    bedtime: 'a calm wind-down story that ends softly with sleep and gratitude',
    animals: 'gentle animal friends who help each other and learn kindness',
    fantasy: 'a wonder-filled world of glowing gardens, friendly creatures and gentle magic',
    science: 'curious questions, simple real science and a hands-on discovery',
    kindness: 'family, honesty, sharing and saying sorry when we make a mistake',
    history: 'the golden age of Muslim scholars: libraries, astronomy, medicine and invention',
  };
  return seeds[genre];
}