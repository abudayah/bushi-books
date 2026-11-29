import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dictionaries, getDirection, isRtlLanguage, translate, type TranslationKey } from '../src/renderer/i18n/core';
import { THEME_DEFINITIONS } from '../src/shared/themes';
import { APP_THEMES } from '../src/shared/types';

function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
}

describe('EN/AR localization completeness and RTL helpers', () => {
  it('has 100% key parity between en and ar dictionaries with non-empty translations', () => {
    const enKeys = Object.keys(dictionaries.en).sort();
    const arKeys = Object.keys(dictionaries.ar).sort();
    expect(arKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(150);

    for (const key of enKeys as TranslationKey[]) {
      expect(dictionaries.en[key].trim().length, `empty en key: ${key}`).toBeGreaterThan(0);
      expect(dictionaries.ar[key].trim().length, `empty ar key: ${key}`).toBeGreaterThan(0);
    }
  });

  it('preserves identical interpolation placeholders across en and ar', () => {
    for (const key of Object.keys(dictionaries.en) as TranslationKey[]) {
      const enParams = extractPlaceholders(dictionaries.en[key]);
      const arParams = extractPlaceholders(dictionaries.ar[key]);
      expect(arParams, `placeholder mismatch on ${key}`).toEqual(enParams);
    }
  });

  it('translates and interpolates parameters cleanly in English and Arabic', () => {
    expect(translate('en', 'library.byAuthor', { author: 'Layla' })).toBe('By Layla');
    expect(translate('ar', 'library.byAuthor', { author: 'ليلى' })).toBe('بقلم ليلى');
    expect(translate('en', 'wizard.chars.count', { count: 2, max: 4 })).toBe('2 / 4 characters');
    expect(translate('ar', 'wizard.chars.count', { count: 2, max: 4 })).toBe('2 / 4 شخصيات');
    // Gemini Storyteller, voice privacy, and token usage telemetry labels
    expect(translate('en', 'api.providerHeading')).toContain('Storyteller');
    expect(translate('ar', 'api.providerHeading')).toMatch(/[\u0600-\u06FF]/);
    expect(translate('en', 'api.geminiKeyLabel')).toContain('Gemini');
    expect(translate('ar', 'api.geminiKeyLabel')).toContain('Gemini');
    expect(translate('en', 'voice.privacyHintGemini')).toContain('Google Gemini');
    expect(translate('ar', 'voice.privacyHintGemini')).toContain('Google Gemini');
    expect(translate('en', 'runtime.usageHeading')).toContain('token');
    expect(translate('ar', 'runtime.usageHeading')).toMatch(/[\u0600-\u06FF]/);
    expect(translate('en', 'usage.cached', { count: '900' })).toBe('Cached: 900');
    expect(translate('ar', 'usage.cached', { count: '900' })).toBe('مخبأ: 900');
  });

  it('returns accurate RTL direction helpers', () => {
    expect(isRtlLanguage('en')).toBe(false);
    expect(isRtlLanguage('ar')).toBe(true);
    expect(getDirection('en')).toBe('ltr');
    expect(getDirection('ar')).toBe('rtl');
  });
});

describe('app themes and softened Classic shadows', () => {
  const stylesPath = fileURLToPath(new URL('../src/renderer/styles.css', import.meta.url));
  const css = readFileSync(stylesPath, 'utf8');

  it('defines all 5 themes with 5 valid hex preview swatches each', () => {
    expect(THEME_DEFINITIONS.map((t) => t.id)).toEqual([...APP_THEMES]);
    for (const theme of THEME_DEFINITIONS) {
      expect(theme.swatches).toHaveLength(5);
      for (const hex of theme.swatches) {
        expect(hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
      }
    }
  });

  it('declares CSS custom property blocks for all 5 themes in styles.css', () => {
    for (const themeId of APP_THEMES) {
      expect(css).toContain(`:root[data-theme='${themeId}']`);
    }
    for (const token of [
      '--color-canvas:',
      '--color-surface:',
      '--color-subtle:',
      '--color-cream:',
      '--color-ink:',
      '--color-ink-muted:',
      '--color-purple:',
      '--color-gold:',
      '--shadow-ink:',
    ]) {
      expect(css).toContain(token);
    }
  });

  it('softens Classic theme shadows instead of using heavy opaque dark ink shadows', () => {
    const classicShadowMatch = css.match(/--shadow-ink:\s*rgba\(\s*45,\s*27,\s*78,\s*([0-9.]+)\s*\)/);
    expect(classicShadowMatch).not.toBeNull();
    const opacity = Number(classicShadowMatch![1]);
    expect(opacity).toBeGreaterThan(0.1);
    expect(opacity).toBeLessThanOrEqual(0.3);
    // Ensure .btn and .card use var(--shadow-ink) rather than opaque #2d1b4e shadows
    expect(css).toContain('box-shadow: 0 3px 0 var(--shadow-ink);');
    expect(css).toContain('box-shadow: 0 5px 0 var(--shadow-ink);');
  });
});
