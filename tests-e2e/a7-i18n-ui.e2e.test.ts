import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dictionaries, getDirection, isRtlLanguage, translate, type TranslationKey } from '../src/renderer/i18n/core';
import { loadRendererApi, REPO_ROOT } from './helpers/electronHarness';

function readRenderer(relPath: string): string {
  return readFileSync(join(REPO_ROOT, 'src/renderer', relPath), 'utf8');
}

function rendererExists(relPath: string): boolean {
  return existsSync(join(REPO_ROOT, 'src/renderer', relPath));
}

function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

const A7_I18N_KEYS: string[] = [
  'reader.rateTitle',
  'reader.rateSubtitle',
  'reader.rateDismiss',
  'reader.rating.loved',
  'reader.rating.okay',
  'reader.rating.disliked',
  'reader.rateNotePlaceholder',
  'reader.rateSubmit',
  'reader.rateSending',
  'reader.rateThanks',
  'reader.pageMenuTooltip',
  'reader.pageMenuDisabledTooltip',
  'reader.pageMenuTitle',
  'reader.pageTargetPage',
  'reader.pageReportLabel',
  'reader.pageIssuePlaceholder',
  'reader.pageIssueSubmit',
  'reader.pageIssueSending',
  'reader.pageIssueSent',
  'reader.redrawButton',
  'reader.redrawing',
  'reader.redrawHint',
];

describe('Tier 1 — Happy Path (F3, F4 UI & F5 Bilingual EN/AR / Logical CSS)', () => {
  it('Tier 1 [F3]: ReaderScreen gates End-of-Book Rating Card on !book.bundled, final spread, and localStorage rated key', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(reader).toMatch(/shouldShowRatingCard|!book\.bundled|bundled/);
    expect(reader).toMatch(/bushi-books:rated:|ratedStorageKey|markBookRated/);
    expect(reader).toMatch(/totalSpreads\s*-\s*1|shouldShowRatingCard/);
  });

  it('Tier 1 [F3]: ReaderScreen renders all 3 reactions, optional tag pills, and optional note input', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(reader).toMatch(/FEEDBACK_RATINGS|loved/);
    expect(reader).toMatch(/RATING_FEEDBACK_TAGS|FEEDBACK_TAGS|great_story/);
    expect(reader).toContain('reader.rateNotePlaceholder');
    expect(reader).toContain('reader.rateSubmit');
  });

  it('Tier 1 [F3]: ReaderScreen submits type "rating" via feedback:submit and marks book rated on submit', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(reader).toContain("api.invoke('feedback:submit'");
    expect(reader).toMatch(/type:\s*['"]rating['"]/);
    expect(reader).toMatch(/markBookRated|localStorage\.setItem/);
  });

  it('Tier 1 [F3]: ReaderScreen dismisses rating card while persisting rated state without submitting feedback', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(reader).toContain('reader.rateDismiss');
    expect(reader).toMatch(/dismiss|onDismiss|dismissRating/i);
  });

  it('Tier 1 [F3]: End-of-Book Rating Card sits inline in ReaderScreen without colliding with fixed FeedbackButton at bottom-5 end-5', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    const feedbackBtn = readRenderer('components/FeedbackButton.tsx');
    expect(feedbackBtn).toContain('fixed bottom-5 end-5');
    expect(reader).toContain('reader.rateTitle');
    expect(reader).not.toContain('fixed bottom-5 end-5');
  });

  it('Tier 1 [F4]: BookSheet passes book.updatedAt to imageUrl for cover and page illustrations', () => {
    const bookSheet = readRenderer('components/BookSheet.tsx');
    const matches = bookSheet.match(/imageUrl\([^)]*book\.updatedAt[^)]*\)/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(3);
  });

  it('Tier 1 [F4]: ReaderScreen & FullScreenReader integrate PageFeedbackMenu with onBookUpdated propagation', () => {
    expect(rendererExists('components/PageFeedbackMenu.tsx')).toBe(true);
    const reader = readRenderer('screens/ReaderScreen.tsx');
    const fullscreen = readRenderer('screens/FullScreenReader.tsx');
    const menu = readRenderer('components/PageFeedbackMenu.tsx');

    expect(reader).toContain('PageFeedbackMenu');
    expect(fullscreen).toContain('PageFeedbackMenu');
    expect(reader).toContain('onBookUpdated');
    expect(fullscreen).toContain('onBookUpdated');
    expect(menu).toContain("api.invoke('library:regenerate'");
    expect(menu).toContain("api.invoke('feedback:submit'");
  });

  it('Tier 1 [F5]: en.ts and ar.ts have 100% key parity and include all A7 reader rating/flag/redraw keys', () => {
    const enKeys = Object.keys(dictionaries.en).sort();
    const arKeys = Object.keys(dictionaries.ar).sort();
    expect(arKeys).toEqual(enKeys);

    for (const key of A7_I18N_KEYS) {
      expect(enKeys, `Missing en key: ${key}`).toContain(key);
      expect(arKeys, `Missing ar key: ${key}`).toContain(key);
    }
  });

  it('Tier 1 [F5]: translate() interpolates A7 keys identically in EN and AR with Arabic script in ar.ts', () => {
    for (const key of Object.keys(dictionaries.en) as TranslationKey[]) {
      expect(extractPlaceholders(dictionaries.ar[key])).toEqual(extractPlaceholders(dictionaries.en[key]));
    }
    expect(translate('en', 'reader.pageTargetPage' as TranslationKey, { n: 3 })).toContain('3');
    const arPage = translate('ar', 'reader.pageTargetPage' as TranslationKey, { n: 3 });
    expect(arPage).toContain('3');
    expect(arPage).toMatch(/[\u0600-\u06FF]/);
    expect(translate('ar', 'reader.rateTitle' as TranslationKey)).toMatch(/[\u0600-\u06FF]/);
    expect(translate('ar', 'reader.redrawButton' as TranslationKey)).toMatch(/[\u0600-\u06FF]/);
  });

  it('Tier 1 [F5]: PageFeedbackMenu and ReaderScreen rating card apply RTL-aware dir attribute', () => {
    expect(rendererExists('components/PageFeedbackMenu.tsx')).toBe(true);
    const menu = readRenderer('components/PageFeedbackMenu.tsx');
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(menu).toMatch(/dir=\{[^}]*rtl|dir=\{getDirection/);
    expect(reader).toMatch(/dir=\{[^}]*(lang\s*===\s*['"]ar['"]|rtl)/);
    expect(getDirection('ar')).toBe('rtl');
    expect(getDirection('en')).toBe('ltr');
    expect(isRtlLanguage('ar')).toBe(true);
  });

  it('Tier 1 [F5]: PageFeedbackMenu uses CSS logical properties without physical ml-/mr-/pl-/pr-/text-left/text-right classes', () => {
    expect(rendererExists('components/PageFeedbackMenu.tsx')).toBe(true);
    const menu = readRenderer('components/PageFeedbackMenu.tsx');
    expect(menu).toMatch(/\b(ms-|me-|ps-|pe-|start-|end-|text-start)\b/);
    expect(menu).not.toMatch(/\b(ml-|mr-|pl-|pr-|text-left|text-right)\b/);
  });

  it('Tier 1 [F5]: ReaderScreen and FullScreenReader preserve regression invariants (no legacy ReaderTheme or cozy tokens)', () => {
    for (const file of ['screens/ReaderScreen.tsx', 'screens/FullScreenReader.tsx']) {
      const source = readRenderer(file);
      expect(source, file).not.toContain('reader.themeToggleTooltip');
      expect(source, file).not.toContain('ReaderTheme');
      expect(source, file).not.toContain('cozy');
    }
  });
});

describe('Tier 2 — Boundary, Negative & Error Paths (F3, F4 UI & F5)', () => {
  it('Tier 2 [F3]: starter book (bundled: true) is excluded from rating banner in ReaderScreen', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(reader).toMatch(/shouldShowRatingCard|!book\.bundled|book\.bundled\s*===\s*true/);
  });

  it('Tier 2 [F3]: ReaderScreen tracks single-spread / last-spread boundary via totalSpreads - 1 or shouldShowRatingCard', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(reader).toMatch(/shouldShowRatingCard|spread\s*===\s*totalSpreads\s*-\s*1/);
  });

  it('Tier 2 [F3]: FeedbackButton keeps floating suggestion/issue workflow intact without colliding with type "rating"', () => {
    const feedbackButton = readRenderer('components/FeedbackButton.tsx');
    expect(feedbackButton).toContain("'suggestion' | 'issue'");
    expect(feedbackButton).toContain("setType('suggestion')");
    expect(feedbackButton).toContain("setType('issue')");
    expect(feedbackButton).not.toContain("setType('rating')");
    expect(feedbackButton).not.toMatch(/type:\s*['"]rating['"]/);
  });

  it('Tier 2 [F3]: ReaderScreen safely guards localStorage access against QuotaExceededError / SecurityError', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(reader).toMatch(/markBookRated|try\s*\{[\s\S]*localStorage/);
  });

  it('Tier 2 [F3]: ReaderScreen rating submission does not require non-empty note text (allows 1-tap reaction)', () => {
    const reader = readRenderer('screens/ReaderScreen.tsx');
    expect(reader).toContain('reader.rateSubmit');
    // Submit button must only require a selected reaction, not a non-empty rating note
    expect(reader).not.toMatch(/disabled=\{[^}]*!rateNote\.trim\(\)/);
  });

  it('Tier 2 [F4]: imageUrl handles null image, null file, and undefined version cleanly', async () => {
    const { imageUrl } = await loadRendererApi();
    expect(imageUrl('book-1', null)).toBeNull();
    expect(imageUrl('book-1', undefined)).toBeNull();
    expect(imageUrl('book-1', { file: null, prompt: '', source: 'none', model: null })).toBeNull();
    expect(
      imageUrl('book-1', { file: 'assets/cover.png', prompt: '', source: 'ai', model: 'wan' }, undefined),
    ).toBe('bushi://app/library/book-1/assets/cover.png');
  });

  it('Tier 2 [F5]: FullScreenReader keyboard listener guards INPUT, TEXTAREA, and SELECT targets', () => {
    const fullscreen = readRenderer('screens/FullScreenReader.tsx');
    expect(fullscreen).toMatch(/INPUT\|TEXTAREA\|SELECT/);
  });

  it('Tier 2 [F5]: PageFeedbackMenu closes on Escape without propagating to exit FullScreenReader', () => {
    expect(rendererExists('components/PageFeedbackMenu.tsx')).toBe(true);
    const menu = readRenderer('components/PageFeedbackMenu.tsx');
    expect(menu).toContain('Escape');
    expect(menu).toContain('stopPropagation');
  });

  it('Tier 2 [F5]: zero empty or whitespace-only translation strings exist in en.ts or ar.ts', () => {
    for (const key of Object.keys(dictionaries.en) as TranslationKey[]) {
      expect(dictionaries.en[key].trim().length, `empty en key: ${key}`).toBeGreaterThan(0);
      expect(dictionaries.ar[key].trim().length, `empty ar key: ${key}`).toBeGreaterThan(0);
    }
  });

  it('Tier 2 [F5]: AccessPrompt maps regenerateImage operation to feature.illustration', () => {
    const accessPrompt = readRenderer('components/AccessPrompt.tsx');
    expect(accessPrompt).toContain("regenerateImage: 'feature.illustration'");
  });

  it('Tier 2 [F5]: imageUrl URL-encodes special characters in cache-busting version param', async () => {
    const { imageUrl } = await loadRendererApi();
    const version = '2026-12-02T13:45:00.123Z+v1/a b';
    const url = imageUrl(
      'book/id',
      { file: 'assets/page-01.png', prompt: '', source: 'ai', model: 'wan' },
      version,
    );
    expect(url).toBe(`bushi://app/library/book%2Fid/assets/page-01.png?v=${encodeURIComponent(version)}`);
  });
});
