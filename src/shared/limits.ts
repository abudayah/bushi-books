import type { BookFormat, Genre } from './types';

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
      tashkeel: true,
      panelsPerPage: '1-2',
    };
  }
  if (a <= 6) {
    return {
      band: 'early',
      wordsPerPage: '30-60',
      sentencesPerPage: '2-4',
      vocabulary: 'simple concrete words, short sentences, one idea per sentence',
      tashkeel: true,
      panelsPerPage: '2-3',
    };
  }
  if (a <= 9) {
    return {
      band: 'middle',
      wordsPerPage: '70-120',
      sentencesPerPage: '4-7',
      vocabulary: 'clear everyday language with a few new words explained in context',
      tashkeel: false,
      panelsPerPage: '2-4',
    };
  }
  return {
    band: 'older',
    wordsPerPage: '120-190',
    sentencesPerPage: '6-10',
    vocabulary: 'richer descriptive language, mild suspense, varied sentence rhythm',
    tashkeel: false,
    panelsPerPage: '3-5',
  };
}

export function formatLabel(format: BookFormat): string {
  return format === 'graphic' ? 'Graphic Novel' : 'Chapter Book';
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