import { clampAge, clampPages, HARD_MAX_PAGES } from '../../shared/limits';
import { MCP_SERVERS, MODEL_CATALOG, SMART_ROUTING, STEERING_COMMANDS } from '../../shared/catalog';
import { planRoutes, runWithFallback } from '../../shared/routing';
import type {
  Book,
  BookImage,
  BookPage,
  GenerateRequest,
  GenerationPhase,
  GenerationProgress,
  Panel,
  StyleBible,
} from '../../shared/types';
import type { StartGenerationResult } from '../../shared/ipc';
import { newId } from '../store/json';
import type { ConfigStore } from '../store/configStore';
import type { LibraryStore } from '../store/libraryStore';
import type { ProfileStore } from '../store/profileStore';
import type { StateStore } from '../store/stateStore';
import { skillsPromptBlock } from '../skills';
import type { Skill } from '../../shared/types';
import { generateImage } from './imageClient';
import { gatherMcpContext } from './mcp';
import { placeholderSvg } from './placeholder';
import {
  batchSize,
  coverPrompt,
  outlineMessages,
  pagePrompt,
  storyMessages,
  type OutlineResponse,
  type PromptContext,
  type StoryResponse,
} from './prompts';
import { chatJson } from './textClient';

class CancelledError extends Error {
  constructor() {
    super('Generation cancelled.');
    this.name = 'CancelledError';
  }
}

interface Job {
  id: string;
  bookId: string;
  controller: AbortController;
  cancelled: boolean;
}

export interface GeneratorDeps {
  config: ConfigStore;
  skills: () => Skill[];
  library: LibraryStore;
  profiles: ProfileStore;
  state: StateStore;
  emit: (progress: GenerationProgress) => void;
}

const DEFAULT_PALETTE = ['#A855F7', '#F5C451', '#F472B6', '#34D399', '#60A5FA'];

function normalizeBible(input: OutlineResponse['bible']): StyleBible {
  return {
    setting: input?.setting?.trim() || 'a warm, welcoming place full of small wonders',
    style:
      input?.style?.trim() ||
      'warm storybook illustration, soft shading, clean friendly shapes, gentle glow',
    palette:
      Array.isArray(input?.palette) && input!.palette.length > 0
        ? input!.palette.filter((c): c is string => typeof c === 'string').slice(0, 6)
        : DEFAULT_PALETTE,
    characters: (input?.characters ?? [])
      .filter((c) => typeof c?.name === 'string' && c.name.trim())
      .slice(0, 5)
      .map((c) => ({ name: c.name!.trim(), description: c.description?.trim() ?? '' })),
  };
}

function normalizePanels(input: StoryResponse['pages']): Panel[] {
  const panels = input?.[0]?.panels;
  if (!Array.isArray(panels)) return [];
  return panels
    .filter((p) => (p?.text ?? '').trim() || (p?.caption ?? '').trim())
    .slice(0, 6)
    .map((p) => ({
      speaker: p.speaker?.trim() ?? '',
      text: p.text?.trim() ?? '',
      caption: p.caption?.trim() ?? '',
    }));
}

export class BookGenerator {
  private readonly jobs = new Map<string, Job>();

  constructor(private readonly deps: GeneratorDeps) {}

  activeJobFor(bookId: string): string | null {
    for (const job of this.jobs.values()) if (job.bookId === bookId) return job.id;
    return null;
  }

  start(request: GenerateRequest): StartGenerationResult {
    const profile = this.deps.profiles.get(request.profileId);
    if (!profile) throw new Error('Pick a reader profile first.');
    const title = request.title.trim().slice(0, 90);
    if (!title) throw new Error('Your book needs a title.');

    const config = this.deps.config.load();
    const pageCount = clampPages(request.pageCount, Math.min(config.limits.maxPages, HARD_MAX_PAGES));
    this.deps.state.consumeBook(config.limits.dailyBookLimit);

    const now = new Date().toISOString();
    const book: Book = {
      id: newId('book'),
      profileId: profile.id,
      title,
      idea: request.idea.trim().slice(0, 400),
      author: profile.name,
      format: request.format === 'graphic' ? 'graphic' : 'chapter',
      genre: request.genre,
      language: request.language === 'ar' ? 'ar' : 'en',
      age: clampAge(request.age),
      pageCount,
      favorite: false,
      status: 'generating',
      createdAt: now,
      updatedAt: now,
      outline: '',
      bible: { setting: '', style: '', palette: DEFAULT_PALETTE, characters: [] },
      cover: { file: null, prompt: '', source: 'none', model: null },
      pages: [],
      modelsUsed: {},
      warnings: [],
    };
    this.deps.library.save(book);

    const job: Job = { id: newId('job'), bookId: book.id, controller: new AbortController(), cancelled: false };
    this.jobs.set(job.id, job);
    this.emit(job, 'queued', 'Warming up the magic ink…', 1, null, book);

    void this.run(job, book).finally(() => this.jobs.delete(job.id));
    return { jobId: job.id, bookId: book.id };
  }

  cancel(jobId: string): boolean {
    const job = this.jobs.get(jobId);
    if (!job) return false;
    job.cancelled = true;
    job.controller.abort();
    return true;
  }

  private emit(
    job: Job,
    phase: GenerationPhase,
    message: string,
    percent: number,
    pageIndex: number | null,
    book: Book | null,
    error: string | null = null,
  ): void {
    this.deps.emit({
      jobId: job.id,
      bookId: job.bookId,
      phase,
      message,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      pageIndex,
      totalPages: book?.pageCount ?? 0,
      book,
      error,
    });
  }

  private guard(job: Job): void {
    if (job.cancelled) throw new CancelledError();
  }

  private async run(job: Job, initial: Book): Promise<void> {
    let book = initial;
    const config = this.deps.config.load();
    const routes = planRoutes(MODEL_CATALOG, SMART_ROUTING);
    const signal = job.controller.signal;

    try {
      if (!config.api.apiKey) {
        throw new Error('No Alibaba API key is set yet. Ask Dad to add it in Settings → API & Endpoints.');
      }
      const context: PromptContext = {
        skills: skillsPromptBlock(this.deps.skills()),
        steering: STEERING_COMMANDS,
      };

      const enabledMcp = MCP_SERVERS.filter((s) => s.enabled);
      if (enabledMcp.length > 0) {
        this.emit(job, 'outline', 'Consulting Dad’s reference servers…', 2, null, book);
        const gathered = await gatherMcpContext(enabledMcp, `${book.title} ${book.idea}`);
        context.mcpContext = gathered.context;
        if (gathered.warnings.length > 0) {
          book = this.persist({ ...book, warnings: [...book.warnings, ...gathered.warnings] });
        }
      }
      this.guard(job);

      // 1. Outline + Character & Style Bible
      this.emit(job, 'outline', 'Dreaming up the story and its characters…', 4, null, book);
      const outline = await runWithFallback(
        routes.outline,
        (model) => chatJson<OutlineResponse>(config.api, model, outlineMessages(this.toRequest(book), book.author, context), { signal, temperature: 0.9 }),
        (model) => this.emit(job, 'outline', `${model} was unavailable — trying the next model…`, 6, null, book),
      );
      this.guard(job);

      const beats = this.normalizeBeats(outline.value.pages, book.pageCount);
      book = this.persist({
        ...book,
        outline: outline.value.outline?.trim() || book.idea || book.title,
        bible: normalizeBible(outline.value.bible),
        modelsUsed: { ...book.modelsUsed, outline: outline.model },
        warnings: [...book.warnings, ...outline.failures],
      });
      this.emit(job, 'outline', 'Story bible ready!', 10, null, book);

      // 2. Story text, saved page by page
      const size = batchSize(book.age);
      let written = 0;
      for (let start = 0; start < book.pageCount; start += size) {
        this.guard(job);
        const slice = beats.slice(start, start + size);
        const previousTail = book.pages.length > 0 ? book.pages[book.pages.length - 1].text.slice(-240) : '';
        const percent = 10 + (written / book.pageCount) * 40;
        this.emit(job, 'story', `Writing pages ${start + 1}–${start + slice.length}…`, percent, null, book);

        const story = await runWithFallback(
          routes.story,
          (model) =>
            chatJson<StoryResponse>(
              config.api,
              model,
              storyMessages(book, slice, start + 1, context, previousTail),
              { signal, temperature: 0.85, maxTokens: 6000 },
            ),
          (model) => this.emit(job, 'story', `${model} was unavailable — trying the next model…`, percent, null, book),
        );
        this.guard(job);

        const returned = story.value.pages ?? [];
        for (let i = 0; i < slice.length; i += 1) {
          const raw = returned[i];
          const page: BookPage = {
            index: start + i + 1,
            title: raw?.title?.trim() || slice[i].title,
            text: raw?.text?.trim() || slice[i].beat,
            panels: book.format === 'graphic' ? normalizePanels([raw ?? {}]) : [],
            image: {
              file: null,
              prompt: raw?.illustration?.trim() || slice[i].beat,
              source: 'none',
              model: null,
            },
          };
          book = this.persist({
            ...book,
            pages: [...book.pages, page],
            modelsUsed: { ...book.modelsUsed, story: story.model },
          });
          written += 1;
          this.emit(
            job,
            'story',
            `Page ${page.index} written`,
            10 + (written / book.pageCount) * 40,
            page.index,
            book,
          );
        }
        if (returned.length < slice.length) {
          book = this.persist({
            ...book,
            warnings: [...book.warnings, `Page ${start + 1}–${start + slice.length}: the model returned fewer pages; filled from the outline.`],
          });
        }
      }

      // 3. Cover
      this.guard(job);
      this.emit(job, 'cover', 'Painting the cover…', 52, null, book);
      book = await this.paintCover(job, book, routes.cover);
      this.emit(job, 'cover', 'Cover ready!', 60, null, book);

      // 4. Page illustrations, saved incrementally
      for (let i = 0; i < book.pages.length; i += 1) {
        this.guard(job);
        const page = book.pages[i];
        this.emit(job, 'page', `Illustrating page ${page.index}…`, 60 + (i / book.pageCount) * 38, page.index, book);
        const image = await this.paint(job, book, pagePrompt(book, page), `page-${String(page.index).padStart(2, '0')}`, routes.page, '1K');
        const pages = [...book.pages];
        pages[i] = { ...page, image };
        book = this.persist({ ...book, pages, modelsUsed: { ...book.modelsUsed, page: image.model ?? book.modelsUsed.page } });
        this.emit(job, 'page', `Page ${page.index} illustrated`, 60 + ((i + 1) / book.pageCount) * 38, page.index, book);
      }

      book = this.persist({ ...book, status: 'complete' });
      this.emit(job, 'done', 'Your book is ready!', 100, null, book);
    } catch (error) {
      if (error instanceof CancelledError || job.cancelled) {
        book = this.persist({ ...book, status: 'cancelled' });
        this.emit(job, 'cancelled', 'Stopped — everything made so far is saved.', 100, null, book);
        return;
      }
      const detail = error instanceof Error ? error.message : String(error);
      const friendly = detail.startsWith('All models failed')
        ? 'Bushi couldn’t reach the story models. Dad can check the API key and connection in Settings.'
        : detail;
      book = this.persist({ ...book, status: 'failed', warnings: [...book.warnings, detail] });
      this.emit(job, 'error', friendly, 100, null, book, friendly);
    }
  }

  private toRequest(book: Book): GenerateRequest {
    return {
      profileId: book.profileId,
      title: book.title,
      idea: book.idea,
      format: book.format,
      genre: book.genre,
      language: book.language,
      pageCount: book.pageCount,
      age: book.age,
    };
  }

  private normalizeBeats(pages: OutlineResponse['pages'], pageCount: number): { title: string; beat: string }[] {
    const source = Array.isArray(pages) ? pages : [];
    const out: { title: string; beat: string }[] = [];
    for (let i = 0; i < pageCount; i += 1) {
      const raw = source[i];
      out.push({
        title: raw?.title?.trim() || `Page ${i + 1}`,
        beat: raw?.beat?.trim() || raw?.title?.trim() || 'the story continues with a small, kind surprise',
      });
    }
    return out;
  }

  private persist(book: Book): Book {
    return this.deps.library.save(book);
  }

  private async paintCover(job: Job, book: Book, models: string[]): Promise<Book> {
    const prompt = coverPrompt(book);
    const image = await this.paint(job, book, prompt, 'cover', models, '2K');
    return this.persist({
      ...book,
      cover: { ...image, prompt },
      modelsUsed: { ...book.modelsUsed, cover: image.model ?? book.modelsUsed.cover },
    });
  }

  /** Never throws for image failures: falls back to a clearly-labelled colourful placeholder. */
  private async paint(
    job: Job,
    book: Book,
    prompt: string,
    baseName: string,
    models: string[],
    size: string,
  ): Promise<BookImage> {
    const config = this.deps.config.load();
    try {
      const result = await runWithFallback(
        models,
        (model) => generateImage(config.api, model, prompt, { signal: job.controller.signal, size }),
        () => undefined,
      );
      this.guard(job);
      const file = this.deps.library.writeAsset(book.id, `${baseName}.${result.value.ext}`, result.value.buffer);
      return { file, prompt, source: 'ai', model: result.value.model, note: result.value.transport };
    } catch (error) {
      if (error instanceof CancelledError || job.cancelled) throw new CancelledError();
      const reason = error instanceof Error ? error.message : String(error);
      const svg = placeholderSvg({
        seed: `${book.id}:${baseName}`,
        title: book.title,
        label: 'Placeholder art — image API unavailable',
        palette: book.bible.palette,
        isCover: baseName === 'cover',
      });
      const file = this.deps.library.writeAsset(book.id, `${baseName}.svg`, Buffer.from(svg, 'utf8'));
      return { file, prompt, source: 'placeholder', model: null, note: reason };
    }
  }

  async regenerate(bookId: string, pageIndex: number | null): Promise<Book> {
    const book = this.deps.library.get(bookId);
    if (!book) throw new Error('That book is not in the library.');
    const routes = planRoutes(MODEL_CATALOG, SMART_ROUTING);
    const job: Job = { id: newId('regen'), bookId, controller: new AbortController(), cancelled: false };

    if (pageIndex === null) {
      return this.paintCover(job, book, routes.cover);
    }
    const index = book.pages.findIndex((p) => p.index === pageIndex);
    if (index < 0) throw new Error('That page does not exist.');
    const page = book.pages[index];
    const image = await this.paint(job, book, pagePrompt(book, page), `page-${String(page.index).padStart(2, '0')}`, routes.page, '1K');
    const pages = [...book.pages];
    pages[index] = { ...page, image };
    return this.persist({ ...book, pages });
  }
}