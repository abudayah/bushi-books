import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProfileStore } from '../src/main/store/profileStore';
import { LibraryStore, normalizeBook, toSummary } from '../src/main/store/libraryStore';
import { ConfigStore, defaultConfig, toSafeConfig } from '../src/main/store/configStore';
import { StateStore } from '../src/main/store/stateStore';
import type { Book } from '../src/shared/types';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-test-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function sampleBook(id: string, profileId: string): Book {
  const now = new Date().toISOString();
  return {
    id,
    profileId,
    title: 'The Moon That Forgot to Sleep',
    idea: '',
    author: 'Layla',
    format: 'chapter',
    genre: 'bedtime',
    language: 'en',
    age: 6,
    pageCount: 4,
    favorite: false,
    status: 'complete',
    createdAt: now,
    updatedAt: now,
    outline: 'A gentle bedtime arc.',
    bible: { setting: 'a rooftop', style: 'watercolour', palette: ['#A855F7'], characters: [] },
    cover: { file: null, prompt: '', source: 'none', model: null },
    pages: [],
    modelsUsed: {},
    warnings: [],
  };
}

describe('ProfileStore', () => {
  it('creates, reads, updates and removes profiles', () => {
    const store = new ProfileStore(root);
    const created = store.create({ name: '  Layla  ', age: 6, avatar: '🦊' });
    expect(created.name).toBe('Layla');
    expect(store.list()).toHaveLength(1);

    const updated = store.update({ id: created.id, age: 9 });
    expect(updated.age).toBe(9);
    expect(updated.name).toBe('Layla');

    store.remove(created.id);
    expect(store.list()).toHaveLength(0);
  });

  it('clamps age into 1..12 and requires a name', () => {
    const store = new ProfileStore(root);
    expect(store.create({ name: 'Omar', age: 40, avatar: '' }).age).toBe(12);
    expect(store.create({ name: 'Nour', age: 0, avatar: '🌙' }).age).toBe(1);
    expect(() => store.create({ name: '   ', age: 5, avatar: '🦉' })).toThrow();
  });

  it('persists across store instances', () => {
    new ProfileStore(root).create({ name: 'Yusuf', age: 8, avatar: '🐼' });
    const reopened = new ProfileStore(root);
    expect(reopened.list()[0].name).toBe('Yusuf');
    expect(existsSync(join(root, 'profiles.json'))).toBe(true);
  });

  it('rejects updating a missing profile', () => {
    expect(() => new ProfileStore(root).update({ id: 'nope', age: 5 })).toThrow();
  });
});

describe('LibraryStore', () => {
  it('saves a book and reads it back', () => {
    const library = new LibraryStore(root);
    library.save(sampleBook('book_1', 'kid_1'));
    const loaded = library.get('book_1');
    expect(loaded?.title).toBe('The Moon That Forgot to Sleep');
    expect(existsSync(join(root, 'library', 'book_1', 'book.json'))).toBe(true);
  });

  it('filters by profile and searches titles', () => {
    const library = new LibraryStore(root);
    library.save(sampleBook('b1', 'kid_1'));
    library.save({ ...sampleBook('b2', 'kid_2'), title: 'A Kind Camel' });
    expect(library.summaries({ profileId: 'kid_1' })).toHaveLength(1);
    expect(library.summaries({ search: 'camel' })).toHaveLength(1);
    expect(library.summaries()).toHaveLength(2);
  });

  it('toggles favourite and deletes the whole book folder', () => {
    const library = new LibraryStore(root);
    library.save(sampleBook('b1', 'kid_1'));
    expect(library.setFavorite('b1', true).favorite).toBe(true);
    library.remove('b1');
    expect(library.get('b1')).toBeNull();
    expect(existsSync(join(root, 'library', 'b1'))).toBe(false);
  });

  it('writes assets incrementally into library/<id>/assets', () => {
    const library = new LibraryStore(root);
    library.save(sampleBook('b1', 'kid_1'));
    const relative = library.writeAsset('b1', 'page-01.png', Buffer.from('fake-png'));
    expect(relative).toBe('assets/page-01.png');
    expect(readFileSync(join(root, 'library', 'b1', 'assets', 'page-01.png'), 'utf8')).toBe('fake-png');
  });

  it('refuses asset paths that escape the library', () => {
    const library = new LibraryStore(root);
    expect(() => library.assetPath('b1', '../../etc/passwd')).toThrow();
    expect(() => library.assetPath('b1', 'assets/../../../secret')).toThrow();
    expect(() => library.assetPath('../evil', 'assets/cover.png')).toThrow();
    expect(() => library.writeAsset('b1', '../escape.png', Buffer.from('x'))).toThrow();
  });

  it('summarises ready pages for the bookshelf', () => {
    const book = sampleBook('b1', 'kid_1');
    book.pages = [
      { index: 1, title: 'One', text: 'a', panels: [], image: { file: 'assets/page-01.png', prompt: '', source: 'ai', model: 'wan2.7-image' } },
      { index: 2, title: 'Two', text: 'b', panels: [], image: { file: null, prompt: '', source: 'none', model: null } },
    ];
    expect(toSummary(book).readyPages).toBe(1);
  });

  it('drops corrupt book files instead of crashing', () => {
    const library = new LibraryStore(root);
    library.save(sampleBook('b1', 'kid_1'));
    writeFileSync(join(root, 'library', 'b1', 'book.json'), '{ not json', 'utf8');
    expect(library.list()).toHaveLength(0);
    expect(normalizeBook(null)).toBeNull();
    expect(normalizeBook({ title: 'no id' })).toBeNull();
  });

  it('preserves layout, aspect, sfx and visualAnchor while remaining backward-compatible with legacy books', () => {
    const rich = normalizeBook({
      id: 'b_rich',
      title: 'Rich Book',
      bible: {
        setting: 'harbor',
        style: '2D gouache',
        palette: ['#FFD147'],
        characters: [{ name: 'Jim', description: 'boy', visualAnchor: '12yo boy in navy tunic' }],
      },
      cover: { file: 'assets/cover.jpg', prompt: '', source: 'ai', model: 'wan2.7-image-pro', aspect: '3:4' },
      pages: [
        {
          index: 1,
          title: 'Page 1',
          text: 'Hello',
          layout: 'split-left',
          panels: [{ speaker: 'Jim', text: 'Ahoy!', caption: 'Dawn', sfx: 'SPLASH!' }],
          image: { file: 'assets/page-01.jpg', prompt: '', source: 'ai', model: 'wan2.7-image', aspect: '3:4' },
        },
        {
          index: 2,
          title: 'Legacy',
          text: 'Old page',
          layout: 'invalid-layout',
          panels: [],
          image: { file: 'assets/page-02.jpg', prompt: '', source: 'ai', model: 'wan2.7-image', aspect: '16:9' },
        },
      ],
    })!;
    expect(rich.bible.characters[0].visualAnchor).toBe('12yo boy in navy tunic');
    expect(rich.cover.aspect).toBe('3:4');
    expect(rich.pages[0].layout).toBe('split-left');
    expect(rich.pages[0].image.aspect).toBe('3:4');
    expect(rich.pages[0].panels[0].sfx).toBe('SPLASH!');
    expect(rich.pages[1].layout).toBeUndefined();
    expect(rich.pages[1].image.aspect).toBeUndefined();
  });
});

describe('ConfigStore', () => {
  it('writes a default config with the default PIN and no API key', () => {
    const store = new ConfigStore(root);
    const config = store.load();
    expect(config.api.apiKey).toBe('');
    expect(config.limits.maxPages).toBe(25);
    expect(existsSync(join(root, 'config.json'))).toBe(true);
  });

  it('never exposes the PIN hash or raw keys to the renderer', async () => {
    const { hashPin } = await import('../src/main/security/pin');
    const store = new ConfigStore(root);
    store.save({ ...store.load(), pin: hashPin('4271') });
    store.update({ api: { apiKey: 'sk-secret-value-1234' } });
    const safe = toSafeConfig(store.load());
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain('sk-secret-value-1234');
    expect(serialized).not.toContain(store.load().pin!.hash);
    expect(safe.hasPin).toBe(true);
    expect(safe.api.hasApiKey).toBe(true);
    expect(safe.api.apiKeyHint).toBe('••••1234');
  });

  it('keeps the existing key when a patch omits it', () => {
    const store = new ConfigStore(root);
    store.update({ api: { apiKey: 'sk-keep-me' } });
    store.update({ api: { baseUrl: 'https://example.com/v1' } });
    expect(store.load().api.apiKey).toBe('sk-keep-me');
    expect(store.load().api.baseUrl).toBe('https://example.com/v1');
  });

  it('persists limits and reloads them', () => {
    new ConfigStore(root).update({ limits: { maxPages: 12, dailyBookLimit: 3 } });
    const reloaded = new ConfigStore(root).load();
    expect(reloaded.limits.maxPages).toBe(12);
    expect(reloaded.limits.dailyBookLimit).toBe(3);
  });

  it('falls back to defaults for a corrupt config file', () => {
    writeFileSync(join(root, 'config.json'), 'not json at all', 'utf8');
    expect(new ConfigStore(root).load().limits.maxPages).toBe(defaultConfig().limits.maxPages);
  });
});

describe('StateStore daily limit', () => {
  it('counts books and blocks once the limit is reached', () => {
    const state = new StateStore(root);
    expect(state.usage(2).count).toBe(0);
    state.consumeBook(2);
    state.consumeBook(2);
    expect(state.usage(2).remaining).toBe(0);
    expect(() => state.consumeBook(2)).toThrow(/limit/);
  });

  it('allows unlimited books when no limit is set', () => {
    const state = new StateStore(root);
    for (let i = 0; i < 5; i += 1) state.consumeBook(null);
    expect(state.usage(null).count).toBe(5);
    expect(state.usage(null).remaining).toBeNull();
  });

  it('remembers the active profile', () => {
    new StateStore(root).setActiveProfile('kid_9');
    expect(new StateStore(root).activeProfileId()).toBe('kid_9');
  });
});

describe('LibraryStore starter books', () => {
  it('seeds bundled starter books, shows them for every profile, and blocks deletion', () => {
    const starterDir = join(root, 'starter-src');
    const starterLib = new LibraryStore(starterDir);
    const starterBook = starterLib.save({
      ...sampleBook('starter-1', ''),
      title: 'Treasure Island',
      bundled: true,
    });
    starterLib.writeAsset(starterBook.id, 'cover.jpg', Buffer.from('img'));

    const lib = new LibraryStore(root);
    lib.seedStarterBooks(join(starterDir, 'library'));

    const forAnyKid = lib.summaries({ profileId: 'kid_someone_else' });
    expect(forAnyKid.some((b) => b.id === 'starter-1' && b.bundled === true)).toBe(true);
    expect(() => lib.remove('starter-1')).toThrow(/cannot be deleted/i);
    expect(lib.get('starter-1')).not.toBeNull();
  });
});

describe('Security, durability, migrations, trash, and backup', () => {
  it('recovers from .bak when the primary JSON file is corrupt', async () => {
    const { readJson, writeJson } = await import('../src/main/store/json');
    const file = join(root, 'sample.json');
    writeJson(file, { ok: 1 });
    writeJson(file, { ok: 2 });
    expect(existsSync(`${file}.bak`)).toBe(true);
    writeFileSync(file, '{corrupt', 'utf8');
    expect(readJson(file, { ok: 0 })).toEqual({ ok: 1 });
  });

  it('surfaces a friendly message on ENOSPC errors', async () => {
    const { friendlyDiskError } = await import('../src/main/store/json');
    const err = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    expect(friendlyDiskError(err).message).toMatch(/disk is full/i);
  });

  it('encrypts API keys at rest with safeStorage and migrates plaintext keys', () => {
    const mockAdapter = {
      isEncryptionAvailable: () => true,
      encryptString: (plain: string) => Buffer.from(`enc:${plain}`, 'utf8'),
      decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^enc:/, ''),
    };
    writeFileSync(
      join(root, 'config.json'),
      JSON.stringify({ version: 2, api: { apiKey: 'sk-plain-1234' } }),
      'utf8',
    );
    const store = new ConfigStore(root, mockAdapter);
    const loaded = store.load();
    expect(loaded.api.apiKey).toBe('sk-plain-1234');
    expect(loaded.schemaVersion).toBe(2);
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8')) as { api: { apiKey: string } };
    expect(onDisk.api.apiKey.startsWith('safe:')).toBe(true);
    expect(onDisk.api.apiKey).not.toContain('sk-plain-1234');
  });

  it('migrates legacy array profiles.json to schemaVersion 1', () => {
    writeFileSync(
      join(root, 'profiles.json'),
      JSON.stringify([{ id: 'kid_1', name: 'Zayd', age: 6, avatar: '🦊', createdAt: '2026-01-01T00:00:00Z' }]),
      'utf8',
    );
    const store = new ProfileStore(root);
    expect(store.list()).toHaveLength(1);
    const onDisk = JSON.parse(readFileSync(store.file, 'utf8')) as { schemaVersion: number; profiles: unknown[] };
    expect(onDisk.schemaVersion).toBe(1);
    expect(onDisk.profiles).toHaveLength(1);
  });

  it('soft-deletes books into .trash, enforces owner/PIN check, and purges after 7 days', () => {
    const lib = new LibraryStore(root);
    lib.save(sampleBook('b-owned', 'kid_1'));
    expect(() => lib.remove('b-owned', { activeProfileId: 'kid_2', hasPinToken: false })).toThrow(/owner|PIN/i);
    expect(lib.get('b-owned')).not.toBeNull();

    lib.remove('b-owned', { activeProfileId: 'kid_1', hasPinToken: false });
    expect(lib.get('b-owned')).toBeNull();
    expect(existsSync(lib.trashDir)).toBe(true);

    // Purges entries older than 7 days
    const future = Date.now() + 8 * 24 * 60 * 60 * 1000;
    expect(lib.purgeExpiredTrash(future)).toBe(1);
  });

  it('exports and imports a library backup folder', () => {
    const lib = new LibraryStore(root);
    lib.save(sampleBook('b-backup-1', 'kid_1'));
    const backupDir = join(root, 'my-backup');
    const exported = lib.exportBackup(backupDir);
    expect(exported.bookCount).toBe(1);

    const destLib = new LibraryStore(join(root, 'restored-root'));
    const imported = destLib.importBackup(backupDir);
    expect(imported.imported).toBe(1);
    expect(destLib.get('b-backup-1')?.title).toBe('The Moon That Forgot to Sleep');
  });

  it('preserves bookTheme, page.visual variants, and visualIntensity across save and reload', () => {
    const lib = new LibraryStore(root);
    const rich: Book = {
      ...sampleBook('b-scenes', 'kid_1'),
      pageCount: 5,
      bookTheme: {
        presetId: 'midnight-lantern',
        ageTier: '5-8',
        artStylePrompt: 'warm 2D cartoon gouache illustration',
      },
      pages: [
        {
          index: 1,
          title: 'Opening',
          text: 'The lantern glowed.',
          panels: [],
          image: { file: 'assets/page-01.png', prompt: 'lantern', source: 'ai', model: 'gemini', aspect: '3:4' },
          visual: { kind: 'generated-full', prompt: 'lantern scene', aspectRatio: '3:4' },
          visualIntensity: 'dramatic',
        },
        {
          index: 2,
          title: 'Close Up',
          text: 'She smiled.',
          panels: [],
          image: { file: null, prompt: '', source: 'none', model: null },
          visual: { kind: 'reuse-scene', sourcePageIndex: 1, focus: 'zoom-in' },
          visualIntensity: 'normal',
        },
        {
          index: 3,
          title: 'Sound',
          text: 'A soft knock.',
          panels: [],
          image: { file: null, prompt: '', source: 'none', model: null },
          visual: { kind: 'typographic', emphasis: 'sound-effect', highlightText: 'KNOCK!' },
          visualIntensity: 'dramatic',
        },
        {
          index: 4,
          title: 'Detail',
          text: 'A tiny brass key.',
          panels: [],
          image: { file: 'assets/spot-04.png', prompt: 'brass key', source: 'ai', model: 'gemini', aspect: '1:1' },
          visual: { kind: 'generated-spot', prompt: 'cartoon brass key' },
          visualIntensity: 'normal',
        },
        {
          index: 5,
          title: 'Rest',
          text: 'Good night.',
          panels: [],
          image: { file: null, prompt: '', source: 'none', model: null },
          visual: { kind: 'ambient', mood: 'warm', motif: 'stars' },
          visualIntensity: 'quiet',
        },
      ],
    };

    lib.save(rich);
    const reloaded = lib.get('b-scenes')!;
    expect(reloaded.bookTheme).toEqual(rich.bookTheme);
    expect(reloaded.pages.map((p) => p.visual)).toEqual(rich.pages.map((p) => p.visual));
    expect(reloaded.pages.map((p) => p.visualIntensity)).toEqual(['dramatic', 'normal', 'dramatic', 'normal', 'quiet']);
  });
});