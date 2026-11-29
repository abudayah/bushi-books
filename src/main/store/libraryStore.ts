import { cpSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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
import { GENRES, type Book, type BookImage, type BookPage, type BookSummary, type Genre, type PlannedBeat } from '../../shared/types';
import { ensureDir, readJson, safeSegment, writeJson } from './json';

const ASSET_PATTERN = /^assets\/[A-Za-z0-9._-]+$/;
const TTS_CACHE_PATTERN = /^tts-cache\/[A-Za-z0-9._-]+$/;

function normalizeImage(input: unknown): BookImage {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<BookImage>;
  const source = raw.source === 'ai' || raw.source === 'placeholder' ? raw.source : 'none';
  return {
    file: typeof raw.file === 'string' && ASSET_PATTERN.test(raw.file) ? raw.file : null,
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    source,
    model: typeof raw.model === 'string' ? raw.model : null,
    note: typeof raw.note === 'string' ? raw.note : undefined,
    aspect: isImageAspect(raw.aspect) ? raw.aspect : undefined,
  };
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
  return {
    index,
    title: typeof raw.title === 'string' ? raw.title : '',
    text: typeof raw.text === 'string' ? raw.text : '',
    panels,
    image: normalizeImage(raw.image),
    layout: isPageLayout(raw.layout) ? raw.layout : undefined,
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
  const characters = normalizeCharacters(raw.characters);
  const setting = normalizeSetting(raw.setting);
  const customSetting = typeof raw.customSetting === 'string' && raw.customSetting.trim() ? raw.customSetting.trim().slice(0, 200) : undefined;
  const plot = normalizePlot(raw.plot);
  const illustrationFrequency = normalizeIllustrationFrequency(raw.illustrationFrequency);
  const pageLayout = normalizePageLayout(raw.pageLayout);
  const comicPanelCount = normalizeComicPanelCount(raw.comicPanelCount);
  return {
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
    ...(characters.length > 0 ? { characters } : {}),
    ...(setting ? { setting } : {}),
    ...(customSetting ? { customSetting } : {}),
    ...(plot ? { plot } : {}),
    ...(illustrationFrequency ? { illustrationFrequency } : {}),
    ...(pageLayout ? { pageLayout } : {}),
    ...(comicPanelCount ? { comicPanelCount } : {}),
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
    coverSource: book.cover.source,
  };
}

export class LibraryStore {
  constructor(private readonly root: string) {}

  get dir(): string {
    return join(this.root, 'library');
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
    const next: Book = { ...book, updatedAt: new Date().toISOString() };
    writeJson(this.bookFile(book.id), next);
    return next;
  }

  remove(id: string): void {
    const book = this.get(id);
    if (book?.bundled) throw new Error('Starter books are part of Bushi Books and cannot be deleted.');
    const dir = this.bookDir(id);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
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

  /** Writes an image into library/<id>/assets and returns the stored relative path. */
  writeAsset(bookId: string, fileName: string, data: Buffer): string {
    const relative = `assets/${safeSegment(fileName)}`;
    const target = this.assetPath(bookId, relative);
    ensureDir(join(this.bookDir(bookId), 'assets'));
    writeFileSync(target, data);
    return relative;
  }

  /** Writes a cached TTS audio file into library/<id>/tts-cache and returns the stored relative path. */
  writeTtsCache(bookId: string, fileName: string, data: Buffer): string {
    const relative = `tts-cache/${safeSegment(fileName)}`;
    const target = this.assetPath(bookId, relative);
    ensureDir(join(this.bookDir(bookId), 'tts-cache'));
    writeFileSync(target, data);
    return relative;
  }
}