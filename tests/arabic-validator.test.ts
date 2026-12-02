import { describe, expect, it } from 'vitest';
import { measureTashkeelDensity, validateArabicPageText } from '../src/shared/arabicValidator';
import type { VerifiedReferenceEntry } from '../src/shared/types';

const reference: VerifiedReferenceEntry = {
  id: 'dua-guidance-1',
  category: 'dua',
  titleAr: 'دعاء الهداية',
  titleEn: 'Guidance supplication',
  arabic: 'اللَّهُمَّ اهْدِنِي وَارْزُقْنِي',
  english: 'O Allah, guide me and provide for me.',
  source: 'Test fixture',
  tags: [],
  ageBands: ['middle', 'older'],
  enabled: true,
};

describe('measureTashkeelDensity', () => {
  it('counts Arabic base letters and harakat only', () => {
    expect(measureTashkeelDensity('بِسْمِ')).toEqual({
      arabicLetters: 3,
      diacritics: 2,
      ratio: 2 / 3,
    });
  });

  it('returns a zero ratio when there are no Arabic base letters', () => {
    expect(measureTashkeelDensity('hello')).toEqual({ arabicLetters: 0, diacritics: 0, ratio: 0 });
  });
});

describe('validateArabicPageText', () => {
  it('enforces the full tashkeel threshold on Arabic pages with at least four words', () => {
    const result = validateArabicPageText('كتب ولد قصة جميلة', { tashkeelLevel: 'full' });
    expect(result.valid).toBe(false);
    expect(result.issues[0]).toMatch(/Tashkeel density/);
  });

  it('enforces the light threshold but skips short pages under four Arabic words', () => {
    expect(validateArabicPageText('بسم الله الرحمن', { tashkeelLevel: 'light' }).valid).toBe(true);
    expect(validateArabicPageText('كتب ولد قصة جميلة', { tashkeelLevel: 'light' }).valid).toBe(false);
  });

  it('rejects stray Latin words, raw Markdown fences, and leaked scene JSON keys', () => {
    const result = validateArabicPageText('هذه قصة جميلة عن forest وvisualIntensity.', { tashkeelLevel: 'auto' });
    expect(result.issues).toEqual(expect.arrayContaining([
      'Remove stray Latin words from this Arabic page.',
      'Remove leaked JSON keys such as visualIntensity or sceneType from page copy.',
    ]));
    expect(validateArabicPageText('قصة\n\x60\x60\x60json\n{}\n\x60\x60\x60', { tashkeelLevel: 'auto' }).issues)
      .toContain('Remove raw Markdown code fences from this Arabic page.');
  });

  it('accepts an injected reference only when the quoted Arabic base letters and harakat match exactly', () => {
    const exact = validateArabicPageText('تذكّر: اللَّهُمَّ اهْدِنِي وَارْزُقْنِي', {
      tashkeelLevel: 'auto',
      expectedReferences: [reference],
    });
    expect(exact.valid).toBe(true);

    const altered = validateArabicPageText('تذكّر: اللَّهُمُّ اهْدِنِي وَارْزُقْنِي', {
      tashkeelLevel: 'auto',
      expectedReferences: [reference],
    });
    expect(altered.issues).toContain('Quoted reference "dua-guidance-1" must match its verified Arabic wording and harakat exactly.');
  });

  it('does not validate references that were disabled or not quoted', () => {
    expect(validateArabicPageText('قصة قصيرة', {
      tashkeelLevel: 'auto',
      expectedReferences: [{ ...reference, enabled: false }],
    }).valid).toBe(true);
    expect(validateArabicPageText('قصة قصيرة', {
      tashkeelLevel: 'auto',
      expectedReferences: [reference],
    }).valid).toBe(true);
  });
});
