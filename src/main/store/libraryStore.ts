import { cpSync, existsSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import {
  normalizeCharacters,
  normalizeComicPanelCount,
  normalizeIllustrationFrequency,
  normalizePageLayout,
  normalizePlot,
  normalizeSetting,
} from '../../shared/creative';
import { clampAge, clampPages, isImageAspect, isPageLayout } from '../../shared/limits';
import {
  GENRES,
  MAX_ACTIVE_CUSTOM_SKILLS,
  TASHKEEL_LEVELS,
  type AgeTier,
  type Book,
  type BookImage,
  type BookPage,
  type BookSummary,
  type BookThemeConfig,
  type BookThemePresetId,
  type Genre,
  type PlannedBeat,
  type SceneVisual,
  type TashkeelLevel,
} from '../../shared/types';
import { ensureDir, friendlyDiskError, readJson, safeSegment, writeJson } from './json';

export const BOOK_SCHEMA_VERSION = 1;
const TRASH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const ASSET_PATTERN = /^assets\/[A-Za-z0-9._-]+$/;
const TTS_CACHE_PATTERN = /^tts-cache\/[A-Za-z0-9._-]+$/;

function normalizeImage(input: unknown): BookImage {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<BookImage>;
  const source = raw.source === 'ai' || raw.source === 'placeholder' ? raw.source : 'none';
  const thumbFile = typeof raw.thumbFile === 'string' && ASSET_PATTERN.test(raw.thumbFile) ? raw.thumbFile : undefined;
  return {
    file: typeof raw.file === 'string' && ASSET_PATTERN.test(raw.file) ? raw.file : null,
    ...(thumbFile ? { thumbFile } : {}),
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    source,
    model: typeof raw.model === 'string' ? raw.model : null,
    note: typeof raw.note === 'string' ? raw.note : undefined,
    aspect: isImageAspect(raw.aspect) ? raw.aspect : undefined,
  };
}

const BOOK_THEME_PRESET_IDS: readonly BookThemePresetId[] = [
  'sunlit-meadow',
  'midnight-lantern',
  'pop-art',
  'paper-and-ink',
  'oceanic',
];
const AGE_TIERS: readonly AgeTier[] = ['1-4', '5-8', '9+'];
const VISUAL_INTENSITIES = ['quiet', 'normal', 'dramatic'] as const;
const REUSE_FOCUSES = ['left', 'center', 'right', 'zoom-in'] as const;
const TYPOGRAPHIC_EMPHASES = ['sound-effect', 'whisper', 'pull-quote', 'chapter-break'] as const;
const AMBIENT_MOODS = ['quiet', 'dramatic', 'warm'] as const;
const AMBIENT_MOTIFS = ['stars', 'leaves', 'waves', 'clouds', 'dots'] as const;

function normalizeBookTheme(input: unknown): BookThemeConfig | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const raw = input as Partial<BookThemeConfig>;
  if (!BOOK_THEME_PRESET_IDS.includes(raw.presetId as BookThemePresetId)) return undefined;
  const ageTier: AgeTier = AGE_TIERS.includes(raw.ageTier as AgeTier) ? (raw.ageTier as AgeTier) : '5-8';
  const artStylePrompt = typeof raw.artStylePrompt === 'string' ? raw.artStylePrompt.trim() : '';
  return {
    presetId: raw.presetId as BookThemePresetId,
    ageTier,
    artStylePrompt,
  };
}

function normalizeVisual(input: unknown): SceneVisual | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const raw = input as Record<string, unknown>;
  switch (raw.kind) {
    case 'generated-full':
      return {
        kind: 'generated-full',
        prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
        ...(isImageAspect(raw.aspectRatio) ? { aspectRatio: raw.aspectRatio } : {}),
      };
    case 'generated-spot':
      return {
        kind: 'generated-spot',
        prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
      };
    case 'reuse-scene': {
      const sourcePageIndex = Number(raw.sourcePageIndex);
      if (!Number.isInteger(sourcePageIndex) || sourcePageIndex < 0) return undefined;
      const focus = REUSE_FOCUSES.includes(raw.focus as (typeof REUSE_FOCUSES)[number])
        ? (raw.focus as (typeof REUSE_FOCUSES)[number])
        : 'center';
      return { kind: 'reuse-scene', sourcePageIndex, focus };
    }
    case 'typographic': {
      const emphasis = TYPOGRAPHIC_EMPHASES.includes(raw.emphasis as (typeof TYPOGRAPHIC_EMPHASES)[number])
        ? (raw.emphasis as (typeof TYPOGRAPHIC_EMPHASES)[number])
        : 'pull-quote';
      const highlightText = typeof raw.highlightText === 'string' && raw.highlightText.trim()
        ? raw.highlightText.trim()
        : undefined;
      return {
        kind: 'typographic',
        emphasis,
        ...(highlightText ? { highlightText } : {}),
      };
    }
    case 'ambient': {
      const mood = AMBIENT_MOODS.includes(raw.mood as (typeof AMBIENT_MOODS)[number])
        ? (raw.mood as (typeof AMBIENT_MOODS)[number])
        : 'quiet';
      const motif = AMBIENT_MOTIFS.includes(raw.motif as (typeof AMBIENT_MOTIFS)[number])
        ? (raw.motif as (typeof AMBIENT_MOTIFS)[number])
        : undefined;
      return {
        kind: 'ambient',
        mood,
        ...(motif ? { motif } : {}),
      };
    }
    default:
      return undefined;
  }
}

function normalizePage(input: unknown, index: number): BookPage {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<BookPage>;
  const panels = Array.isArray(raw.panels)
    ? raw.panels.map((p) => {
        const sfx = typeof p?.sfx === 'string' ? p.sfx.trim() : '';
        return {
          speaker: typeof p?.speaker === 'string' ? p.speaker : '',
          text: typeof p?.text === 'string' ? p.text : '',
          caption: typeof p?.caption === 'string' ? p.caption : '',
          ...(sfx ? { sfx } : {}),
        };
      })
    : [];
  const visual = normalizeVisual(raw.visual);
  const visualIntensity = VISUAL_INTENSITIES.includes(raw.visualIntensity as (typeof VISUAL_INTENSITIES)[number])
    ? (raw.visualIntensity as (typeof VISUAL_INTENSITIES)[number])
    : undefined;
  return {
    index,
    title: typeof raw.title === 'string' ? raw.title : '',
    text: typeof raw.text === 'string' ? raw.text : '',
    panels,
    image: normalizeImage(raw.image),
    layout: isPageLayout(raw.layout) ? raw.layout : undefined,
    ...(visual ? { visual } : {}),
    ...(visualIntensity ? { visualIntensity } : {}),
  };
}

function normalizeBeats(input: unknown): PlannedBeat[] | undefined {
  if (!Array.isArray(input) || input.length === 0) return undefined;
  const beats: PlannedBeat[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return undefined;
    const beat = raw as Partial<PlannedBeat>;
    if (typeof beat.title !== 'string' || typeof beat.beat !== 'string') return undefined;
    beats.push({
      title: beat.title,
      beat: beat.beat,
      ...(isPageLayout(beat.layout) ? { layout: beat.layout } : {}),
    });
  }
  return beats;
}

export function normalizeBook(input: unknown): Book | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<Book>;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.title !== 'string') return null;
  const pageCount = clampPages(raw.pageCount ?? raw.pages?.length ?? 4);
  const pages = Array.isArray(raw.pages) ? raw.pages.map((p, i) => normalizePage(p, i + 1)) : [];
  const genre: Genre = GENRES.includes(raw.genre as Genre) ? (raw.genre as Genre) : 'adventure';
  const bible = raw.bible;
  const bookTheme = normalizeBookTheme(raw.bookTheme);
  const characters = normalizeCharacters(raw.characters);
  const setting = normalizeSetting(raw.setting);
  const customSetting = typeof raw.customSetting === 'string' && raw.customSetting.trim() ? raw.customSetting.trim().slice(0, 200) : undefined;
  const plot = normalizePlot(raw.plot);
  const illustrationFrequency = normalizeIllustrationFrequency(raw.illustrationFrequency);
  const pageLayout = normalizePageLayout(raw.pageLayout);
  const comicPanelCount = normalizeComicPanelCount(raw.comicPanelCount);
  const tashkeelLevel = TASHKEEL_LEVELS.includes(raw.tashkeelLevel as TashkeelLevel)
    ? (raw.tashkeelLevel as TashkeelLevel)
    : undefined;
  const customSkillIds = Array.isArray(raw.customSkillIds)
    ? [...new Set(raw.customSkillIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))].slice(
        0,
        MAX_ACTIVE_CUSTOM_SKILLS,
      )
    : [];
  return {
    schemaVersion: BOOK_SCHEMA_VERSION,
    id: raw.id,
    profileId: typeof raw.profileId === 'string' ? raw.profileId : '',
    title: raw.title,
    idea: typeof raw.idea === 'string' ? raw.idea : '',
    author: typeof raw.author === 'string' ? raw.author : 'Bushi',
    format: raw.format === 'graphic' ? 'graphic' : 'chapter',
    genre,
    language: raw.language === 'ar' ? 'ar' : 'en',
    age: clampAge(raw.age),
    pageCount,
    favorite: raw.favorite === true,
    bundled: raw.bundled === true,
    status:
      raw.status === 'complete' || raw.status === 'cancelled' || raw.status === 'failed'
        ? raw.status
        : 'generating',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    outline: typeof raw.outline === 'string' ? raw.outline : '',
    ...(normalizeBeats(raw.beats) ? { beats: normalizeBeats(raw.beats) } : {}),
    bible: {
      setting: typeof bible?.setting === 'string' ? bible.setting : '',
      palette: Array.isArray(bible?.palette) ? bible.palette.filter((c): c is string => typeof c === 'string') : [],
      style: typeof bible?.style === 'string' ? bible.style : '',
      characters: Array.isArray(bible?.characters)
        ? bible.characters.map((c) => {
            const visualAnchor = typeof c?.visualAnchor === 'string' ? c.visualAnchor.trim() : '';
            return {
              name: typeof c?.name === 'string' ? c.name : '',
              description: typeof c?.description === 'string' ? c.description : '',
              ...(visualAnchor ? { visualAnchor } : {}),
            };
          })
        : [],
    },
    cover: normalizeImage(raw.cover),
    pages,
    modelsUsed: raw.modelsUsed && typeof raw.modelsUsed === 'object' ? raw.modelsUsed : {},
    warnings: Array.isArray(raw.warnings) ? raw.warnings.filter((w): w is string => typeof w === 'string') : [],
    ...(bookTheme ? { bookTheme } : {}),
    ...(characters.length > 0 ? { characters } : {}),
    ...(setting ? { setting } : {}),
    ...(customSetting ? { customSetting } : {}),
    ...(plot ? { plot } : {}),
    ...(illustrationFrequency ? { illustrationFrequency } : {}),
    ...(pageLayout ? { pageLayout } : {}),
    ...(comicPanelCount ? { comicPanelCount } : {}),
    ...(raw.isClassroom === true ? { isClassroom: true } : {}),
    ...(raw.includeAdhkar === true ? { includeAdhkar: true } : {}),
    ...(raw.includeHadith === true ? { includeHadith: true } : {}),
    ...(tashkeelLevel ? { tashkeelLevel } : {}),
    ...(customSkillIds.length > 0 ? { customSkillIds } : {}),
  };
}

export function toSummary(book: Book): BookSummary {
  return {
    id: book.id,
    profileId: book.profileId,
    title: book.title,
    author: book.author,
    format: book.format,
    genre: book.genre,
    language: book.language,
    age: book.age,
    pageCount: book.pageCount,
    readyPages: book.pages.filter((p) => p.image.file !== null).length,
    favorite: book.favorite,
    bundled: book.bundled === true,
    status: book.status,
    createdAt: book.createdAt,
    updatedAt: book.updatedAt,
    coverFile: book.cover.file,
    ...(book.cover.thumbFile ? { coverThumbFile: book.cover.thumbFile } : {}),
    coverSource: book.cover.source,
  };
}

export class LibraryStore {
  constructor(private readonly root: string) {}

  get dir(): string {
    return join(this.root, 'library');
  }

  get trashDir(): string {
    return join(this.root, '.trash');
  }

  bookDir(id: string): string {
    return join(this.dir, safeSegment(id));
  }

  bookFile(id: string): string {
    return join(this.bookDir(id), 'book.json');
  }

  /** Resolves a library asset or TTS cache path, refusing anything that escapes userData/library. */
  assetPath(bookId: string, relativeFile: string): string {
    if (!ASSET_PATTERN.test(relativeFile) && !TTS_CACHE_PATTERN.test(relativeFile)) {
      throw new Error('Invalid asset path.');
    }
    const base = resolve(this.bookDir(bookId));
    const target = resolve(base, relativeFile);
    if (!target.startsWith(base + sep)) throw new Error('Invalid asset path.');
    return target;
  }

  list(): Book[] {
    ensureDir(this.dir);
    const books: Book[] = [];
    for (const entry of readdirSync(this.dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = join(this.dir, entry.name, 'book.json');
      if (!existsSync(file)) continue;
      const book = normalizeBook(readJson<unknown>(file, null));
      if (book) books.push(book);
    }
    return books.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  summaries(filter: { profileId?: string | null; search?: string } = {}): BookSummary[] {
    const search = (filter.search ?? '').trim().toLowerCase();
    return this.list()
      .filter((b) => !filter.profileId || b.bundled || b.profileId === filter.profileId)
      .filter((b) => !search || `${b.title} ${b.author} ${b.idea}`.toLowerCase().includes(search))
      .map(toSummary);
  }

  get(id: string): Book | null {
    const file = this.bookFile(id);
    if (!existsSync(file)) return null;
    return normalizeBook(readJson<unknown>(file, null));
  }

  save(book: Book): Book {
    const next: Book = { ...book, schemaVersion: BOOK_SCHEMA_VERSION, updatedAt: new Date().toISOString() };
    writeJson(this.bookFile(book.id), next);
    return next;
  }

  purgeExpiredTrash(now: number = Date.now(), maxAgeMs: number = TRASH_MAX_AGE_MS): number {
    if (!existsSync(this.trashDir)) return 0;
    let purged = 0;
    for (const entry of readdirSync(this.trashDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const entryDir = join(this.trashDir, entry.name);
      const meta = readJson<{ trashedAt?: string } | null>(join(entryDir, '.trash-meta.json'), null);
      let trashedMs = meta?.trashedAt ? Date.parse(meta.trashedAt) : NaN;
      if (!Number.isFinite(trashedMs)) {
        try {
          trashedMs = statSync(entryDir).mtimeMs;
        } catch {
          trashedMs = now;
        }
      }
      if (now - trashedMs >= maxAgeMs) {
        rmSync(entryDir, { recursive: true, force: true });
        purged += 1;
      }
    }
    return purged;
  }

  private moveToTrash(id: string): void {
    const dir = this.bookDir(id);
    if (!existsSync(dir)) return;
    ensureDir(this.trashDir);
    const dest = join(this.trashDir, `${safeSegment(id)}__${Date.now()}`);
    try {
      renameSync(dir, dest);
    } catch {
      cpSync(dir, dest, { recursive: true });
      rmSync(dir, { recursive: true, force: true });
    }
    writeJson(join(dest, '.trash-meta.json'), { id, trashedAt: new Date().toISOString() });
  }

  remove(id: string, opts?: { activeProfileId?: string | null; hasPinToken?: boolean }): void {
    const book = this.get(id);
    if (book?.bundled) throw new Error('Starter books are part of Bushi Books and cannot be deleted.');
    if (book && book.profileId && opts) {
      const isOwner = opts.activeProfileId === book.profileId;
      if (!isOwner && !opts.hasPinToken) {
        throw new Error('Only the book’s owner or a grown-up with the PIN can delete this book.');
      }
    }
    this.moveToTrash(id);
    this.purgeExpiredTrash();
  }

  removeByProfile(profileId: string): number {
    if (!profileId) return 0;
    let removed = 0;
    for (const book of this.list()) {
      if (book.bundled || book.profileId !== profileId) continue;
      this.moveToTrash(book.id);
      removed += 1;
    }
    if (removed > 0) this.purgeExpiredTrash();
    return removed;
  }

  exportBackup(destDir: string): { bookCount: number; path: string } {
    const targetRoot = resolve(destDir);
    const booksDir = join(targetRoot, 'library');
    ensureDir(booksDir);
    const books = this.list().filter((b) => !b.bundled);
    for (const book of books) {
      cpSync(this.bookDir(book.id), join(booksDir, safeSegment(book.id)), { recursive: true });
    }
    writeJson(join(targetRoot, 'backup-manifest.json'), {
      app: 'Bushi Books',
      schemaVersion: BOOK_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      bookCount: books.length,
    });
    return { bookCount: books.length, path: targetRoot };
  }

  importBackup(srcDir: string): { imported: number; skipped: number } {
    const root = resolve(srcDir);
    const candidateLibrary = existsSync(join(root, 'library')) ? join(root, 'library') : root;
    if (!existsSync(candidateLibrary)) {
      throw new Error('That folder does not contain any Bushi Books backup.');
    }
    ensureDir(this.dir);
    let imported = 0;
    let skipped = 0;
    for (const entry of readdirSync(candidateLibrary, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      let segment: string;
      try {
        segment = safeSegment(entry.name);
      } catch {
        skipped += 1;
        continue;
      }
      const srcBookDir = join(candidateLibrary, segment);
      const srcBookFile = join(srcBookDir, 'book.json');
      if (!existsSync(srcBookFile)) {
        skipped += 1;
        continue;
      }
      const parsed = normalizeBook(readJson<unknown>(srcBookFile, null));
      if (!parsed || parsed.bundled) {
        skipped += 1;
        continue;
      }
      const destBookDir = this.bookDir(parsed.id);
      const existing = this.get(parsed.id);
      if (existing && existing.updatedAt >= parsed.updatedAt) {
        skipped += 1;
        continue;
      }
      try {
        cpSync(srcBookDir, destBookDir, { recursive: true });
        writeJson(this.bookFile(parsed.id), parsed);
        imported += 1;
      } catch (error) {
        throw friendlyDiskError(error);
      }
    }
    return { imported, skipped };
  }

  /** Copies any bundled starter books into userData/library if not already present. */
  seedStarterBooks(starterDir: string): void {
    if (!existsSync(starterDir)) return;
    ensureDir(this.dir);
    for (const entry of readdirSync(starterDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const srcDir = join(starterDir, entry.name);
      const srcBookFile = join(srcDir, 'book.json');
      if (!existsSync(srcBookFile)) continue;
      const parsed = normalizeBook(readJson<unknown>(srcBookFile, null));
      if (!parsed) continue;
      const destDir = this.bookDir(parsed.id);
      if (existsSync(join(destDir, 'book.json'))) continue;
      cpSync(srcDir, destDir, { recursive: true });
      writeJson(this.bookFile(parsed.id), { ...parsed, bundled: true });
    }
  }

  setFavorite(id: string, favorite: boolean): Book {
    const book = this.get(id);
    if (!book) throw new Error('That book is not in the library.');
    return this.save({ ...book, favorite });
  }

  /** Returns true when a stored asset file exists on disk inside the book directory. */
  assetExists(bookId: string, relativeFile: string | null | undefined): boolean {
    if (!relativeFile) return false;
    try {
      return existsSync(this.assetPath(bookId, relativeFile));
    } catch {
      return false;
    }
  }

  /** Writes an image into library/<id>/assets and returns the stored relative path. */
  writeAsset(bookId: string, fileName: string, data: Buffer): string {
    const relative = `assets/${safeSegment(fileName)}`;
    const target = this.assetPath(bookId, relative);
    try {
      ensureDir(join(this.bookDir(bookId), 'assets'));
      writeFileSync(target, data);
    } catch (error) {
      throw friendlyDiskError(error);
    }
    return relative;
  }

  /** Writes a cached TTS audio file into library/<id>/tts-cache and returns the stored relative path. */
  writeTtsCache(bookId: string, fileName: string, data: Buffer): string {
    const relative = `tts-cache/${safeSegment(fileName)}`;
    const target = this.assetPath(bookId, relative);
    try {
      ensureDir(join(this.bookDir(bookId), 'tts-cache'));
      writeFileSync(target, data);
    } catch (error) {
      throw friendlyDiskError(error);
    }
    return relative;
  }
}