import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidEmail, normalizeEmail } from '../src/shared/email';
import { DEFAULT_THEME, normalizeColorMode, normalizeTheme, resolveColorMode, THEME_DEFINITIONS } from '../src/shared/themes';
import { APP_THEMES, COLOR_MODES } from '../src/shared/types';
import { ConfigStore } from '../src/main/store/configStore';
import { ProfileStore } from '../src/main/store/profileStore';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'bushi-theme-'));
}

describe('monochrome default and per-profile themes', () => {
  it('registers Black & White first and keeps the five accent themes', () => {
    expect(APP_THEMES[0]).toBe('monochrome');
    expect(DEFAULT_THEME).toBe('monochrome');
    expect(THEME_DEFINITIONS.map((t) => t.id)).toEqual([...APP_THEMES]);
    expect(THEME_DEFINITIONS).toHaveLength(6);
  });

  it('defaults fresh installs and new profiles to monochrome but preserves saved choices', () => {
    const dir = tempDir();
    try {
      const config = new ConfigStore(dir);
      expect(config.load().theme).toBe('monochrome');
      expect(config.load().colorMode).toBe('system');

      const profiles = new ProfileStore(dir);
      const created = profiles.create({ name: 'Layla', age: 7, avatar: '🦊' });
      expect(created.theme).toBe('monochrome');

      const ocean = profiles.create({ name: 'Omar', age: 9, avatar: '🐼', theme: 'ocean' });
      expect(ocean.theme).toBe('ocean');
      profiles.update({ id: ocean.id, theme: 'forest' });
      expect(profiles.get(ocean.id)?.theme).toBe('forest');

      // Legacy profile records without a theme keep working and fall back at render time.
      writeFileSync(
        join(dir, 'profiles.json'),
        JSON.stringify({ schemaVersion: 1, profiles: [{ id: 'kid_old', name: 'Old', age: 6, avatar: '🦉', createdAt: '2026-01-01T00:00:00.000Z' }] }),
        'utf8',
      );
      const legacy = new ProfileStore(dir).get('kid_old');
      expect(legacy?.theme).toBeUndefined();

      // An existing installation's saved accent theme is never overwritten by the new default.
      writeFileSync(join(dir, 'config.json'), JSON.stringify({ schemaVersion: 2, version: 2, theme: 'sunset', uiLanguage: 'ar' }), 'utf8');
      expect(new ConfigStore(dir).load().theme).toBe('sunset');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('normalizes unknown themes and colour modes safely', () => {
    expect(normalizeTheme('neon')).toBe('monochrome');
    expect(normalizeTheme('lavender')).toBe('lavender');
    expect(normalizeColorMode('sepia')).toBe('system');
    expect(COLOR_MODES).toEqual(['system', 'light', 'dark']);
  });

  it('resolves system colour mode from the OS preference and honours manual overrides', () => {
    expect(resolveColorMode('system', true)).toBe('dark');
    expect(resolveColorMode('system', false)).toBe('light');
    expect(resolveColorMode('light', true)).toBe('light');
    expect(resolveColorMode('dark', false)).toBe('dark');
  });
});

describe('activation contact email', () => {
  it('trims and lowercases before validating', () => {
    expect(normalizeEmail('  Owner@Example.COM ')).toBe('owner@example.com');
    expect(isValidEmail('  Owner@Example.COM ')).toBe(true);
    expect(isValidEmail('owner@example.com')).toBe(true);
    expect(isValidEmail('owner+updates@sub.example.co')).toBe(true);
  });

  it('rejects missing, malformed and oversized addresses', () => {
    for (const bad of ['', '   ', 'owner', 'owner@', '@example.com', 'owner@example', 'owner example@x.com', 'a@b.c', `${'a'.repeat(250)}@example.com`]) {
      expect(isValidEmail(bad), bad).toBe(false);
    }
    expect(isValidEmail(null)).toBe(false);
  });
});

describe('bookshelf, settings and reader UI contract', () => {
  const renderer = fileURLToPath(new URL('../src/renderer', import.meta.url));
  const read = (file: string) => readFileSync(join(renderer, file), 'utf8');

  it('puts the collection filters on the welcome header row and uses a denser grid', () => {
    const library = read('screens/LibraryScreen.tsx');
    const headerRow = library.slice(library.indexOf('flex flex-wrap items-end justify-between'), library.indexOf('{showSearch ?'));
    expect(headerRow).toContain('COLLECTIONS.map');
    expect(headerRow).toContain('home.favoritesOnly');
    expect(library).toContain('xl:grid-cols-6');
    expect(library).toContain('lg:grid-cols-5');
    expect(library).toContain('md:grid-cols-4');
  });

  it('shows title and age on the artwork and reveals genre, details and actions on hover/focus', () => {
    const library = read('screens/LibraryScreen.tsx');
    const cover = read('components/BookCover.tsx');
    expect(cover).toContain('book-cover-title');
    expect(cover).toContain('book-cover-age');
    expect(cover).toContain('object-cover');
    expect(cover).toContain('book-card-more');
    expect(cover).toContain('aria-expanded={detailsOpen}');
    expect(library).toContain('book-card-genre');
    expect(library).toContain('book-card-fav');
    expect(library).toContain('book-card-delete');
    expect(library).toContain('book-card-details');
    expect(library).toContain('event.stopPropagation()');
    expect(library).not.toContain("t('library.read')");
    expect(library).not.toContain("t('library.pdf')");
    const css = read('styles.css');
    expect(css).toContain('.book-card:hover .book-card-details');
    expect(css).toContain('.book-card:focus-within .book-card-details');
    expect(css).toContain('.book-cover-title');
    expect(css).toContain('-webkit-line-clamp: 3');
    // No permanent metadata stack below the cover anymore.
    expect(library).not.toContain('mt-4 px-1 text-center');
  });

  it('offers a global colour-mode cycle in the navbar and no reader-only night toggle', () => {
    const app = read('App.tsx');
    expect(app).toContain("colorMode === 'system' ? 'light' : colorMode === 'light' ? 'dark' : 'system'");
    expect(app).toContain('app.colorModeTooltip');
    for (const file of ['screens/ReaderScreen.tsx', 'screens/FullScreenReader.tsx']) {
      const source = read(file);
      expect(source, file).not.toContain('reader.themeToggleTooltip');
      expect(source, file).not.toContain('ReaderTheme');
      expect(source, file).not.toContain('cozy');
    }
    expect(read('components/BookSheet.tsx')).not.toContain('paper-cozy');
  });

  it('defines dark tokens for every accent theme including monochrome', () => {
    const css = read('styles.css');
    for (const theme of APP_THEMES) {
      expect(css, theme).toContain(`:root[data-color-mode='dark'][data-theme='${theme}']`);
    }
    expect(css).toContain(":root[data-theme='monochrome']");
    expect(css).toContain('--on-primary');
    expect(css).toContain('--scrim');
  });

  it('keeps language above theme in Appearance and drops the local-folder section', () => {
    const appearance = read('screens/settings/AppearanceTab.tsx');
    expect(appearance.indexOf('appearance.langHeading')).toBeLessThan(appearance.indexOf('appearance.themeHeading'));
    expect(appearance).toContain('effectiveTheme');
    const limits = read('screens/settings/LimitsTab.tsx');
    expect(limits).not.toContain('limits.localTitle');
    expect(limits).not.toContain('app:openUserData');
  });

  it('lets a reader pick a theme at creation and edit time', () => {
    const form = read('components/ProfileForm.tsx');
    expect(form).toContain('profile.themeLabel');
    expect(form).toContain('DEFAULT_THEME');
    expect(form).toContain('onSubmit({ name: trimmedName, age, avatar, theme })');
    const switcher = read('components/ProfileSwitcher.tsx');
    expect(switcher).toContain('theme: activeProfile.theme ?? DEFAULT_THEME');
  });

  it('collects a contact email on the activation form with helper text', () => {
    const activation = read('screens/ActivationScreen.tsx');
    expect(activation).toContain('activation-email');
    expect(activation).toContain('activation.emailHint');
    expect(activation).toContain('isValidEmail');
    expect(activation).toContain('email: trimmedEmail');
  });
});