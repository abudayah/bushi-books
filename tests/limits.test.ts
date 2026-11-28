import { describe, expect, it } from 'vitest';
import {
  ageStyle,
  clampAge,
  clampPages,
  formatLabel,
  formatShort,
  HARD_MAX_PAGES,
  localizeDigits,
  MIN_PAGES,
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
});