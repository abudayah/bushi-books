import { createRequire } from 'node:module';
import {
  formatCharacterDescriptionForBible,
  normalizeCharacters,
  normalizeComicPanelCount,
  normalizeIllustrationFrequency,
  normalizePageLayout,
  normalizePlot,
  normalizeSetting,
  resolveBookFormat,
  resolveComicPanelCount,
  resolveIllustrationFrequency,
  resolvePageLayout,
  shouldIllustratePage,
} from '../../shared/creative';
import {
  aspectForLayout,
  clampAge,
  clampPages,
  defaultPageLayout,
  HARD_MAX_PAGES,
  isPageLayout,
  sizeForAspect,
} from '../../shared/limits';
import { MCP_SERVERS, MODEL_CATALOG, SMART_ROUTING, STEERING_COMMANDS } from '../../shared/catalog';
import { planRoutesForProvider, resolveStoryProvider, runWithFallback } from '../../shared/routing';
import { scrubSecrets } from '../../shared/scrub';
import type {
  Book,
  BookFormat,
  BookImage,
  BookPage,
  DebugLogEntry,
  GenerateRequest,
  GenerationPhase,
  GenerationProgress,
  ImageAspect,
  PageLayout,
  Panel,
  StoryCharacter,
  StoryProvider,
  StyleBible,
  TokenUsage,
} from '../../shared/types';
import type { StartGenerationResult } from '../../shared/ipc';
import { newId } from '../store/json';
import type { ConfigStore } from '../store/configStore';
import type { DiagnosticsStore } from '../store/diagnosticsStore';
import type { LibraryStore } from '../store/libraryStore';
import type { ProfileStore } from '../store/profileStore';
import type { StateStore } from '../store/stateStore';
import { selectCustomSkills, selectSkills, skillsPromptBlock, customSkillsPromptBlock } from '../skills';
import type { CustomSkill, Skill, VerifiedReferenceEntry } from '../../shared/types';
import { MAX_ACTIVE_CUSTOM_SKILLS, TASHKEEL_LEVELS, type TashkeelLevel } from '../../shared/types';
import { generateImage } from './imageClient';
import { createCoverThumbnail } from './imageCodec';
import { gatherMcpContext } from './mcp';
import { placeholderSvg } from './placeholder';
import {
  batchSize,
  compactVisualAnchor,
  coverPrompt,
  isValidOutlineResponse,
  isValidStoryResponse,
  outlineMessages,
  pagePrompt,
  storyMessages,
  type OutlineResponse,
  type PlannedBeat,
  type PromptContext,
  type StoryResponse,
} from './prompts';
import {
  checkSafetyBlocklist,
  FRIENDLY_SAFETY_IDEA_ERROR,
  FRIENDLY_SAFETY_STORY_ERROR,
  isModerationError,
  rewriteSafeImagePrompt,
  verifySafetyWithModel,
} from './safety';
import { chatJson } from './textClient';
import type { CloudGenerateBridge } from './textClient';
import { CloudQuotaError, CloudRevokedError } from '../cloud/cloudClient';
import { isElectronOnline } from '../platform';

function isCloudTerminalError(error: unknown): error is CloudQuotaError | CloudRevokedError {
  return error instanceof CloudQuotaError || error instanceof CloudRevokedError;
}

function formatCloudError(error: unknown): Error {
  if (error instanceof CloudQuotaError) {
    const quota = error.quota;
    const counts = quota
      ? `You have used ${quota.books.used} of ${quota.books.limit} books today.`
      : 'The daily cloud book limit has been reached.';
    const detail = error.message ? ` ${error.message}` : '';
    return new Error(`${counts}${detail}`.trim(), { cause: error });
  }
  if (error instanceof CloudRevokedError) {
    return new Error(
      'Cloud access for this device was revoked. Ask Dad or your teacher to activate Bushi Books again with a new code.',
      { cause: error },
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}

class CancelledError extends Error {
  constructor() {
    super('Generation cancelled.');
    this.name = 'CancelledError';
  }
}

interface ProviderUsage extends TokenUsage {
  thinkingTokens: number;
  imageCount: number;
}

interface JobUsage extends ProviderUsage {
  byProvider: Record<StoryProvider, ProviderUsage>;
}

interface Job {
  id: string;
  bookId: string;
  startedAt: number;
  generateTitle: boolean;
  /** Illustration retry: the server applies the regeneration entitlement instead of first-pass generation. */
  regenerate?: boolean;
  controller: AbortController;
  cancelled: boolean;
  activeModel: string | null;
  debug: DebugLogEntry[];
  usage: JobUsage;
  /** Cloud quota/revocation errors survive runWithFallback wrapping so the child sees the real reason. */
  terminalError: Error | null;
  last: {
    phase: GenerationPhase;
    message: string;
    percent: number;
    pageIndex: number | null;
    book: Book | null;
    error: string | null;
  } | null;
}

function emptyProviderUsage(): ProviderUsage {
  return { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, imageCount: 0 };
}

function emptyUsage(): JobUsage {
  return {
    ...emptyProviderUsage(),
    byProvider: {
      gemini: emptyProviderUsage(),
      alibaba: emptyProviderUsage(),
    },
  };
}

function providerForModel(model: string | null | undefined, fallback: StoryProvider): StoryProvider {
  if (!model) return fallback;
  return model.trim().toLowerCase().startsWith('gemini') ? 'gemini' : 'alibaba';
}

function addTokenUsage(target: JobUsage, delta: TokenUsage, provider: StoryProvider = 'alibaba'): void {
  const input = Math.max(0, Math.floor(delta.inputTokens || 0));
  const output = Math.max(0, Math.floor(delta.outputTokens || 0));
  const cached = Math.max(0, Math.floor(delta.cachedTokens || 0));
  const thinking = Math.max(0, Math.floor(delta.thinkingTokens || 0));
  target.inputTokens += input;
  target.outputTokens += output;
  target.cachedTokens += cached;
  target.thinkingTokens += thinking;
  const bucket = target.byProvider[provider];
  bucket.inputTokens += input;
  bucket.outputTokens += output;
  bucket.cachedTokens += cached;
  bucket.thinkingTokens += thinking;
}

function formatUsageSummary(usage: TokenUsage & { imageCount?: number }): string {
  const parts = [`in=${usage.inputTokens}`, `out=${usage.outputTokens}`];
  if (usage.cachedTokens > 0) parts.push(`cached=${usage.cachedTokens}`);
  if ((usage.thinkingTokens ?? 0) > 0) parts.push(`thinking=${usage.thinkingTokens}`);
  if (usage.imageCount !== undefined) parts.push(`images=${usage.imageCount}`);
  return parts.join(', ');
}

export interface PowerSaveBlockerAdapter {
  start(type: 'prevent-app-suspension' | 'prevent-display-sleep'): number;
  stop(id: number): void;
}

function loadPowerSaveBlocker(): PowerSaveBlockerAdapter | null {
  if (!process.versions.electron) return null;
  try {
    const require = createRequire(process.execPath);
    const loaded = require('electron') as { powerSaveBlocker?: PowerSaveBlockerAdapter };
    if (typeof loaded.powerSaveBlocker?.start === 'function') return loaded.powerSaveBlocker;
  } catch {
    /* ignore in non-Electron environments */
  }
  return null;
}

export interface GeneratorDeps {
  config: ConfigStore;
  skills: () => Skill[];
  /** Teacher/parent-authored skills saved in userData; appended after built-ins, max 3 per book. */
  customSkills?: () => CustomSkill[];
  /** Approved Dua/Hadith entries mirrored from the managed cloud config. */
  verifiedReferences?: () => VerifiedReferenceEntry[];
  library: LibraryStore;
  profiles: ProfileStore;
  state: StateStore;
  diagnostics: DiagnosticsStore;
  emit: (progress: GenerationProgress) => void;
  powerSaveBlocker?: PowerSaveBlockerAdapter | null;
  isOnline?: () => boolean;
  /** Enables the M4 fast-model second-pass safety check (defaults to true). */
  safetyCheck?: boolean;
  /** Cloud proxy for managed installations; when activated it replaces local provider keys. */
  cloud?: CloudGenerateBridge | null;
}

const DEFAULT_PALETTE = ['#A855F7', '#F5C451', '#F472B6', '#34D399', '#60A5FA'];
const IMAGE_CONCURRENCY = 2;

function friendlyGenerationError(detail: string, storyProvider: StoryProvider): string {
  if (isModerationError(new Error(detail))) {
    return 'Bushi wants to keep every story warm and child-friendly. Please try adjusting your idea and generating again.';
  }
  if (!detail.startsWith('All models failed')) return detail;
  const networkOnly = /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|socket hang up|network|ETIMEDOUT/i.test(detail)
    && !/HTTP [45]\d\d|api key|quota|rate limit/i.test(detail);
  if (networkOnly) {
    return 'The internet connection dropped while Bushi was writing. Bushi needs the internet to make new books — your old books still open. Press Retry when you are back online.';
  }
  if (storyProvider === 'gemini') {
    if (/api key was rejected/i.test(detail)) {
      return 'Your Google Gemini API key was rejected. Dad can check or test it in Settings → API & Endpoints.';
    }
    if (/quota|rate limit/i.test(detail)) {
      return 'Google Gemini reached its quota or rate limit. Wait a moment or ask Dad to check Google AI Studio quota in Settings.';
    }
    return 'Bushi couldn’t reach Google Gemini right now. Dad can test the Gemini key and connection in Settings.';
  }
  return 'Bushi couldn’t reach the story models. Dad can check the API key and connection in Settings.';
}

function normalizeBible(input: OutlineResponse['bible'], childCharacters?: StoryCharacter[]): StyleBible {
  const aiChars = (input?.characters ?? [])
    .filter((c) => typeof c?.name === 'string' && c.name.trim())
    .slice(0, 5)
    .map((c) => {
      const visualAnchor = compactVisualAnchor(c.visualAnchor?.trim() ?? '');
      const description = c.description?.trim() || visualAnchor;
      return {
        name: c.name!.trim(),
        description,
        ...(visualAnchor ? { visualAnchor } : {}),
      };
    });

  // Ensure every child-defined character is present with its appearance details and visualAnchor preserved.
  const merged = [...aiChars];
  for (const child of childCharacters ?? []) {
    const key = child.name.trim().toLowerCase();
    if (!key) continue;
    const existingIndex = merged.findIndex((c) => c.name.trim().toLowerCase() === key);
    const childDesc = formatCharacterDescriptionForBible(child);
    if (existingIndex >= 0) {
      const existing = merged[existingIndex];
      const hasAppearance =
        !child.appearance.trim() ||
        existing.description.toLowerCase().includes(child.appearance.trim().toLowerCase().slice(0, 20));
      merged[existingIndex] = {
        name: child.name.trim(),
        description: existing.description
          ? (hasAppearance ? existing.description : `${childDesc}; ${existing.description}`)
          : childDesc,
        ...(existing.visualAnchor ? { visualAnchor: existing.visualAnchor } : {}),
      };
    } else {
      merged.unshift({ name: child.name.trim(), description: childDesc });
    }
  }
  return {
    setting: input?.setting?.trim() || 'a warm, welcoming place full of small wonders',
    style:
      input?.style?.trim() ||
      'warm storybook illustration, soft shading, clean friendly shapes, gentle glow',
    palette:
      Array.isArray(input?.palette) && input!.palette.length > 0
        ? input!.palette.filter((c): c is string => typeof c === 'string').slice(0, 6)
        : DEFAULT_PALETTE,
    characters: merged.slice(0, 6),
  };
}

function normalizePanels(input: StoryResponse['pages'], maxPanels = 3): Panel[] {
  const panels = input?.[0]?.panels;
  if (!Array.isArray(panels)) return [];
  return panels
    .filter((p) => (p?.text ?? '').trim() || (p?.caption ?? '').trim())
    .slice(0, Math.max(1, Math.min(4, maxPanels)))
    .map((p) => {
      const sfx = p.sfx?.trim() ?? '';
      return {
        speaker: p.speaker?.trim() ?? '',
        text: p.text?.trim() ?? '',
        caption: p.caption?.trim() ?? '',
        ...(sfx ? { sfx } : {}),
      };
    });
}

export class BookGenerator {
  private readonly jobs = new Map<string, Job>();
  private readonly regeneratingBooks = new Set<string>();
  private powerSaveId: number | null = null;

  constructor(private readonly deps: GeneratorDeps) {}

  hasActiveJobs(): boolean {
    return this.jobs.size > 0;
  }

  activeJobFor(bookId: string): string | null {
    for (const job of this.jobs.values()) if (job.bookId === bookId) return job.id;
    return null;
  }

  private acquirePowerSave(): void {
    if (this.powerSaveId !== null) return;
    const blocker = this.deps.powerSaveBlocker ?? loadPowerSaveBlocker();
    if (!blocker) return;
    try {
      this.powerSaveId = blocker.start('prevent-app-suspension');
    } catch {
      this.powerSaveId = null;
    }
  }

  private releasePowerSaveIfIdle(): void {
    if (this.jobs.size > 0 || this.powerSaveId === null) return;
    const blocker = this.deps.powerSaveBlocker ?? loadPowerSaveBlocker();
    try {
      blocker?.stop(this.powerSaveId);
    } catch {
      /* ignore */
    }
    this.powerSaveId = null;
  }

  start(request: GenerateRequest): StartGenerationResult {
    const profile = this.deps.profiles.get(request.profileId);
    if (!profile) throw new Error('Pick a reader profile first.');
    const title = request.title.trim().slice(0, 90);

    const config = this.deps.config.load();
    const pageCount = clampPages(request.pageCount, Math.min(config.limits.maxPages, HARD_MAX_PAGES));
    this.deps.state.consumeBook(config.limits.dailyBookLimit);

    const now = new Date().toISOString();
    const age = clampAge(request.age);
    const characters = normalizeCharacters(request.characters);
    const setting = normalizeSetting(request.setting);
    const customSetting =
      setting === 'custom' && typeof request.customSetting === 'string' && request.customSetting.trim()
        ? request.customSetting.trim().slice(0, 200)
        : undefined;
    const plot = normalizePlot(request.plot);
    const requestedLayout = normalizePageLayout(request.pageLayout);
    const resolvedLayout = requestedLayout
      ? resolvePageLayout(requestedLayout, request.format, age, request.genre)
      : undefined;
    const format = resolveBookFormat(requestedLayout, request.format, age, request.genre);
    const requestedFrequency = normalizeIllustrationFrequency(request.illustrationFrequency);
    const resolvedFrequency = requestedFrequency
      ? resolveIllustrationFrequency(
          requestedFrequency,
          resolvedLayout ?? (format === 'graphic' ? 'comic-book' : 'text-and-picture'),
        )
      : undefined;
    const comicPanelCount =
      format === 'graphic'
        ? resolveComicPanelCount(normalizeComicPanelCount(request.comicPanelCount), age)
        : undefined;
    const tashkeelLevel = TASHKEEL_LEVELS.includes(request.tashkeelLevel as TashkeelLevel)
      ? (request.tashkeelLevel as TashkeelLevel)
      : undefined;
    const customSkillIds = [
      ...new Set((request.customSkillIds ?? []).filter((id): id is string => typeof id === 'string' && id.trim().length > 0)),
    ].slice(0, MAX_ACTIVE_CUSTOM_SKILLS);

    const book: Book = {
      id: newId('book'),
      profileId: profile.id,
      title: title || 'A story for you',
      idea: request.idea.trim().slice(0, 400),
      author: profile.name,
      format,
      genre: request.genre,
      language: request.language === 'ar' ? 'ar' : 'en',
      age,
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
      ...(characters.length > 0 ? { characters } : {}),
      ...(setting ? { setting } : {}),
      ...(customSetting ? { customSetting } : {}),
      ...(plot ? { plot } : {}),
      ...(resolvedFrequency ? { illustrationFrequency: resolvedFrequency } : {}),
      ...(resolvedLayout ? { pageLayout: resolvedLayout } : {}),
      ...(comicPanelCount ? { comicPanelCount } : {}),
      ...(request.isClassroom === true ? { isClassroom: true } : {}),
      ...(request.includeAdhkar === true ? { includeAdhkar: true } : {}),
      ...(request.includeHadith === true ? { includeHadith: true } : {}),
      ...(tashkeelLevel ? { tashkeelLevel } : {}),
      ...(customSkillIds.length > 0 ? { customSkillIds } : {}),
    };
    this.deps.library.save(book);

    const job: Job = {
      id: newId('job'),
      bookId: book.id,
      startedAt: Date.now(),
      generateTitle: !title,
      controller: new AbortController(),
      cancelled: false,
      activeModel: null,
      debug: [],
      usage: emptyUsage(),
      terminalError: null,
      last: null,
    };
    this.jobs.set(job.id, job);
    this.acquirePowerSave();
    this.emit(job, 'queued', 'Warming up the magic ink…', 1, null, book);

    void this.run(job, book).finally(() => {
      this.jobs.delete(job.id);
      this.releasePowerSaveIfIdle();
    });
    return { jobId: job.id, bookId: book.id };
  }

  /** Re-runs a failed or stopped book from its saved inputs, reusing the outline it already paid for. */
  retry(bookId: string): StartGenerationResult {
    const book = this.deps.library.get(bookId);
    if (!book) throw new Error('That book is not in the library.');
    if (book.bundled) throw new Error('Starter books are already complete.');
    if (book.status === 'complete') throw new Error('That book is already finished.');
    for (const job of this.jobs.values()) {
      if (job.bookId === bookId) throw new Error('That book is already being written.');
    }

    const resumed = this.persist({ ...book, status: 'generating' });
    const job: Job = {
      id: newId('job'),
      bookId: resumed.id,
      startedAt: Date.now(),
      generateTitle: false,
      controller: new AbortController(),
      cancelled: false,
      activeModel: null,
      debug: [],
      usage: emptyUsage(),
      terminalError: null,
      last: null,
    };
    this.jobs.set(job.id, job);
    this.acquirePowerSave();
    this.emit(job, 'queued', 'Picking up where we left off…', 1, null, resumed);

    void this.run(job, resumed, { resume: true }).finally(() => {
      this.jobs.delete(job.id);
      this.releasePowerSaveIfIdle();
    });
    return { jobId: job.id, bookId: resumed.id };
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
    job.last = { phase, message, percent, pageIndex, book, error };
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
      activeModel: job.activeModel,
      debugLog: [...job.debug],
      usage: { ...job.usage },
    });
  }

  /** Appends a telemetry entry and pushes it live on the last progress state. */
  private debug(job: Job, entry: Omit<DebugLogEntry, 'id' | 'at'>): void {
    const record: DebugLogEntry = {
      ...entry,
      detail: entry.detail ? this.scrub(entry.detail).slice(0, 600) : undefined,
      id: newId('dbg'),
      at: new Date().toISOString(),
    };
    job.debug.push(record);
    const diagnostics = this.deps.diagnostics;
    const source = `generate:${record.phase}`;
    const meta = {
      ...(record.durationMs !== undefined ? { durationMs: record.durationMs } : {}),
      model: record.model,
    };
    if (record.status === 'error') {
      diagnostics.recordError(
        source,
        new Error(record.detail ? `${record.title} — ${record.detail}` : record.title),
        meta,
      );
    } else if (record.status === 'fallback') {
      diagnostics.recordWarning(source, record.title, record.detail, meta);
    } else {
      diagnostics.recordDebug({
        source,
        message: record.title,
        ...(record.detail ? { detail: record.detail } : {}),
        model: record.model,
        ...(record.durationMs !== undefined ? { durationMs: record.durationMs } : {}),
        ...(record.usage ? { usage: record.usage } : {}),
        ...(record.imageCount !== undefined ? { imageCount: record.imageCount } : {}),
      });
    }
    if (job.last) {
      const { phase, message, percent, pageIndex, book, error } = job.last;
      this.emit(job, phase, message, percent, pageIndex, book, error);
    }
  }

  /** Debug output must never carry API keys or Authorization headers. */
  private scrub(text: string): string {
    return scrubSecrets(text, this.deps.config.load().api);
  }

  private fallbackEntry(
    job: Job,
    phase: GenerationPhase,
    models: string[],
    model: string,
    error: unknown,
  ): void {
    const next = models[models.indexOf(model) + 1] ?? null;
    const reason = error instanceof Error ? error.message : String(error);
    this.debug(job, {
      phase,
      model,
      status: 'fallback',
      title: `${model} failed — ${next ? `trying ${next} next` : 'no model left in the route'}`,
      detail: reason,
    });
  }

  private guard(job: Job): void {
    if (job.cancelled) throw new CancelledError();
  }

  private async run(job: Job, initial: Book, options?: { resume?: boolean }): Promise<void> {
    let book = initial;
    const config = this.deps.config.load();
    const cloud = this.deps.cloud ?? null;
    const cloudActive = cloud?.isActivated() === true;
    const storyProvider = resolveStoryProvider(config.api);
    const routes = planRoutesForProvider(
      storyProvider,
      { format: book.format, age: book.age, pageCount: book.pageCount },
      MODEL_CATALOG,
      SMART_ROUTING,
      config.api.geminiStoryModel,
    );
    const signal = job.controller.signal;

    try {
      const online = this.deps.isOnline ? this.deps.isOnline() : isElectronOnline();
      if (!online) {
        throw new Error('Bushi needs the internet to make new books. Your old books still open.');
      }
      if (!cloudActive) {
        if (storyProvider === 'gemini') {
          if (!config.api.geminiApiKey) {
            throw new Error(
              'No Google Gemini API key is set yet. Ask Dad to add it in Settings → API & Endpoints, or switch Storyteller back to Alibaba.',
            );
          }
        } else if (!config.api.apiKey) {
          throw new Error('No Alibaba API key is set yet. Ask Dad to add it in Settings → API & Endpoints.');
        }
      }
      const allSkills = this.deps.skills();
      const customSkills = this.deps.customSkills?.() ?? [];
      const skillSelection = {
        task: 'outline' as const,
        language: book.language,
        format: book.format,
        age: book.age,
        customSkills,
        customSkillIds: book.customSkillIds,
      };
      const activeSkills = selectSkills(allSkills, skillSelection);
      const activeCustomSkills = selectCustomSkills(customSkills, book.customSkillIds, skillSelection);
      const context: PromptContext = {
        skills: skillsPromptBlock(allSkills, skillSelection),
        steering: STEERING_COMMANDS,
        includeChildDetailsInPrompts: config.api.includeChildDetailsInPrompts === true,
        verifiedReferences: this.deps.verifiedReferences?.() ?? [],
      };
      // Only the trailing custom section differs for story calls, so the built-in prefix stays cacheable.
      const storySkills = skillsPromptBlock(allSkills, { ...skillSelection, task: 'story' });
      const activeSteering = STEERING_COMMANDS.filter((s) => s.enabled && s.text.trim());
      this.debug(job, {
        phase: 'outline',
        model: null,
        status: 'ok',
        title: 'Skills & steering commands loaded',
        detail: `${activeSkills.length} active skill(s): ${activeSkills.map((s) => s.name).join(', ') || 'none'}\n${activeCustomSkills.length} custom skill(s): ${activeCustomSkills.map((s) => s.title).join('; ') || 'none'}\n${activeSteering.length} steering command(s): ${activeSteering.map((s) => s.title).join('; ') || 'none'}`,
      });

      const enabledMcp = MCP_SERVERS.filter((s) => s.enabled);
      if (enabledMcp.length > 0) {
        this.emit(job, 'outline', 'Consulting Dad’s reference servers…', 2, null, book);
        const mcpStart = Date.now();
        const gathered = await gatherMcpContext(enabledMcp, `${book.title} ${book.idea}`);
        context.mcpContext = gathered.context;
        this.debug(job, {
          phase: 'outline',
          model: null,
          status: gathered.warnings.length > 0 ? 'fallback' : 'ok',
          durationMs: Date.now() - mcpStart,
          title: 'MCP reference context gathered',
          detail: `servers: ${enabledMcp.map((s) => s.name).join(', ')}; ${gathered.context.length} chars of context; ${gathered.warnings.length} warning(s)`,
        });
        if (gathered.warnings.length > 0) {
          book = this.persist({ ...book, warnings: [...book.warnings, ...gathered.warnings] });
        }
      }
      const storyContext: PromptContext = { ...context, skills: storySkills };
      this.guard(job);

      // 0. M4 Safety check on the child's idea/title before outline generation
      const ideaInput = [job.generateTitle ? '' : book.title, book.idea, book.customSetting ?? ''].filter(Boolean).join('\n');
      if (ideaInput.trim()) {
        const ideaSafety = await this.runSafetyGate(job, 'idea', ideaInput, routes.outline[0] ?? null, storyProvider, config);
        if (!ideaSafety.safe) {
          throw new Error(FRIENDLY_SAFETY_IDEA_ERROR);
        }
      }
      this.guard(job);

      // 1. Outline + Character & Style Bible (reused on retry so the outline is never paid for twice)
      const routeContext = { format: book.format, age: book.age, pageCount: book.pageCount };
      const savedBeats = options?.resume && book.outline && book.beats?.length ? book.beats : null;
      let beats: PlannedBeat[];
      if (savedBeats) {
        beats = savedBeats;
        this.debug(job, {
          phase: 'outline',
          model: book.modelsUsed.outline ?? null,
          status: 'ok',
          title: 'Reusing the saved outline',
          detail: `${beats.length} planned page(s) kept from the earlier attempt — no outline request needed.`,
        });
      } else {
        this.emit(job, 'outline', 'Dreaming up the story and its characters…', 4, null, book);
        const outline = await runWithFallback(
          cloud?.isActivated() ? routes.outline.slice(0, 1) : routes.outline,
          async (model) => {
            job.activeModel = model;
            const started = Date.now();
            let callUsage: TokenUsage | undefined;
            this.debug(job, { phase: 'outline', model, status: 'start', title: 'Outline & Style Bible request' });
            try {
              const value = await chatJson<OutlineResponse>(
                config.api,
                model,
                outlineMessages(this.toRequest(book), book.author, context, job.generateTitle),
                {
                  signal,
                  temperature: 0.9,
                  thinkingTask: 'outline',
                  routeContext,
                  validate: isValidOutlineResponse,
                  cloud,
                  cloudTask: 'outline',
                  bookId: book.id,
                  onUsage: (usage) => {
                    callUsage = usage;
                    addTokenUsage(job.usage, usage, providerForModel(model, storyProvider));
                  },
                },
              );
              const bible = normalizeBible(value.bible, book.characters);
              this.debug(job, {
                phase: 'outline',
                model,
                status: 'ok',
                durationMs: Date.now() - started,
                title: 'Outline & Style Bible ready',
                detail: [
                  `characters: ${bible.characters.map((c) => c.name).join(', ') || 'none'}`,
                  `setting: ${bible.setting.slice(0, 140)}`,
                  `palette: ${bible.palette.join(', ')}`,
                  callUsage ? `tokens: ${formatUsageSummary(callUsage)}` : '',
                ]
                  .filter(Boolean)
                  .join('\n'),
                usage: callUsage,
              });
              return value;
            } catch (error) {
              if (isCloudTerminalError(error)) job.terminalError = error;
              this.debug(job, {
                phase: 'outline',
                model,
                status: 'error',
                durationMs: Date.now() - started,
                title: 'Outline request failed',
                detail: error instanceof Error ? error.message : String(error),
              });
              throw error;
            }
          },
          (model, error) => {
            this.fallbackEntry(job, 'outline', routes.outline, model, error);
            this.emit(job, 'outline', `${model} was unavailable — trying the next model…`, 6, null, book);
          },
        );
        this.guard(job);

        beats = this.normalizeBeats(outline.value.pages, book.pageCount, book.format);
        const fallbackTitle = book.language === 'ar' ? 'قصة جميلة' : 'A story for you';
        book = this.persist({
          ...book,
          title: job.generateTitle
            ? (outline.value.title?.trim().slice(0, 90) || book.idea.trim().split(/[.!?؟\n]/)[0].trim().slice(0, 90) || fallbackTitle)
            : book.title,
          outline: outline.value.outline?.trim() || book.idea || book.title,
          bible: normalizeBible(outline.value.bible, book.characters),
          beats,
          modelsUsed: { ...book.modelsUsed, outline: outline.model },
          warnings: [...book.warnings, ...outline.failures.map((failure) => this.scrub(failure))],
        });
      }
      this.emit(job, 'outline', 'Story bible ready!', 10, null, book);

      // 2. Story text, saved page by page (resumes only missing pages on retry)
      const size = batchSize(book.age);
      let written = book.pages.length;
      for (let start = 0; start < book.pageCount; start += size) {
        this.guard(job);
        const slice = beats.slice(start, start + size);
        const existingIndices = new Set(book.pages.filter((p) => p.text.trim().length > 0).map((p) => p.index));
        const allPresent =
          options?.resume === true && slice.every((_, idx) => existingIndices.has(start + idx + 1));
        if (allPresent) {
          this.debug(job, {
            phase: 'story',
            model: book.modelsUsed.story ?? null,
            status: 'ok',
            title: `Reusing saved story pages ${start + 1}–${start + slice.length}`,
          });
          continue;
        }
        const sortedExisting = [...book.pages].sort((a, b) => a.index - b.index);
        const prevPage = sortedExisting.filter((p) => p.index <= start).pop();
        const previousTail = prevPage ? prevPage.text.slice(-240) : '';
        const percent = 10 + (written / book.pageCount) * 40;
        this.emit(job, 'story', `Writing pages ${start + 1}–${start + slice.length}…`, percent, null, book);

        const story = await runWithFallback(
          cloud?.isActivated() ? routes.story.slice(0, 1) : routes.story,
          async (model) => {
            job.activeModel = model;
            const started = Date.now();
            let callUsage: TokenUsage | undefined;
            this.debug(job, {
              phase: 'story',
              model,
              status: 'start',
              title: `Story request — pages ${start + 1}–${start + slice.length}`,
            });
            try {
              const value = await chatJson<StoryResponse>(
                config.api,
                model,
                storyMessages(book, slice, start + 1, storyContext, previousTail),
                {
                  signal,
                  temperature: 0.85,
                  maxTokens: 6000,
                  thinkingTask: 'story',
                  routeContext,
                  validate: isValidStoryResponse,
                  cloud,
                  cloudTask: 'story',
                  bookId: book.id,
                  onUsage: (usage) => {
                    callUsage = usage;
                    addTokenUsage(job.usage, usage, providerForModel(model, storyProvider));
                  },
                },
              );
              const returnedPages = value.pages ?? [];
              const panelCount = returnedPages.reduce((n, p) => n + (p.panels?.length ?? 0), 0);
              this.debug(job, {
                phase: 'story',
                model,
                status: 'ok',
                durationMs: Date.now() - started,
                title: `Story batch ready — pages ${start + 1}–${start + slice.length}`,
                detail: [
                  `${returnedPages.length} page(s), ${panelCount} panel(s)`,
                  `snippet: ${(returnedPages[0]?.text ?? '').slice(0, 140)}`,
                  callUsage ? `tokens: ${formatUsageSummary(callUsage)}` : '',
                ]
                  .filter(Boolean)
                  .join('\n'),
                usage: callUsage,
              });
              return value;
            } catch (error) {
              if (isCloudTerminalError(error)) job.terminalError = error;
              this.debug(job, {
                phase: 'story',
                model,
                status: 'error',
                durationMs: Date.now() - started,
                title: `Story request failed — pages ${start + 1}–${start + slice.length}`,
                detail: error instanceof Error ? error.message : String(error),
              });
              throw error;
            }
          },
          (model, error) => {
            this.fallbackEntry(job, 'story', routes.story, model, error);
            this.emit(job, 'story', `${model} was unavailable — trying the next model…`, percent, null, book);
          },
        );
        this.guard(job);

        const returned = story.value.pages ?? [];
        for (let i = 0; i < slice.length; i += 1) {
          this.guard(job);
          const pageIndex = start + i + 1;
          if (options?.resume && existingIndices.has(pageIndex)) continue;
          const raw = returned[i];
          const layout = slice[i].layout ?? defaultPageLayout(book, { index: pageIndex, panels: [] });
          const page: BookPage = {
            index: pageIndex,
            title: raw?.title?.trim() || slice[i].title,
            text: raw?.text?.trim() || slice[i].beat,
            panels: book.format === 'graphic' ? normalizePanels([raw ?? {}], book.comicPanelCount ?? 3) : [],
            layout,
            image: {
              file: null,
              prompt: raw?.illustration?.trim() || slice[i].beat,
              source: 'none',
              model: null,
              aspect: aspectForLayout(layout),
            },
          };
          const mergedPages = [...book.pages.filter((p) => p.index !== pageIndex), page].sort((a, b) => a.index - b.index);
          book = this.persist({
            ...book,
            pages: mergedPages,
            modelsUsed: { ...book.modelsUsed, story: story.model },
          });
          written = book.pages.length;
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

      // 2b. M4 second-pass safety check on the finished story before illustrating
      this.guard(job);
      const storyCorpus = [
        book.title,
        ...book.pages.map((p) => `${p.title}\n${p.text}\n${p.panels.map((pn) => `${pn.caption} ${pn.text}`).join(' ')}`),
      ].join('\n\n');
      const storySafety = await this.runSafetyGate(job, 'story', storyCorpus, routes.outline[0] ?? null, storyProvider, config);
      if (!storySafety.safe) {
        throw new Error(FRIENDLY_SAFETY_STORY_ERROR);
      }

      // 3. Cover (reused on resume if already AI-generated on disk)
      this.guard(job);
      if (options?.resume && book.cover.source === 'ai' && this.deps.library.assetExists(book.id, book.cover.file)) {
        this.debug(job, {
          phase: 'cover',
          model: book.cover.model,
          status: 'ok',
          title: 'Reusing saved cover illustration',
        });
        this.emit(job, 'cover', 'Cover ready!', 60, null, book);
      } else {
        this.emit(job, 'cover', 'Painting the cover…', 52, null, book);
        book = await this.paintCover(job, book, routes.cover, routes.outline[0] ?? null, storyProvider);
        this.emit(job, 'cover', 'Cover ready!', 60, null, book);
      }

      // 4. Page illustrations, saved incrementally (honouring illustrationFrequency, 2-way parallel)
      const resolvedLayout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
      const resolvedFrequency = resolveIllustrationFrequency(book.illustrationFrequency, resolvedLayout);
      const illustratedIndices = book.pages
        .filter((page) => shouldIllustratePage(page.index, book.pageCount, resolvedFrequency))
        .map((page) => page.index);
      const illustratedSet = new Set(illustratedIndices);
      const totalToPaint = Math.max(1, illustratedIndices.length);
      let completedIllustrations = 0;

      const pagesToPaint: number[] = [];
      for (let i = 0; i < book.pages.length; i += 1) {
        this.guard(job);
        const page = book.pages[i];
        if (!illustratedSet.has(page.index)) {
          if (page.image.source !== 'none' || page.image.file !== null || page.image.note !== 'text-only') {
            const pages = [...book.pages];
            pages[i] = {
              ...page,
              image: { file: null, prompt: '', source: 'none', model: null, note: 'text-only' },
            };
            book = this.persist({ ...book, pages });
          }
          this.debug(job, {
            phase: 'page',
            model: null,
            status: 'ok',
            title: `Page ${page.index} text-only (skipped by illustration frequency: ${resolvedFrequency})`,
          });
          continue;
        }
        if (options?.resume && page.image.source === 'ai' && this.deps.library.assetExists(book.id, page.image.file)) {
          completedIllustrations += 1;
          this.debug(job, {
            phase: 'page',
            model: page.image.model,
            status: 'ok',
            title: `Reusing saved illustration for page ${page.index}`,
          });
          continue;
        }
        pagesToPaint.push(i);
      }

      let cursor = 0;
      const paintNext = async (): Promise<void> => {
        for (;;) {
          this.guard(job);
          const pos = cursor;
          cursor += 1;
          if (pos >= pagesToPaint.length) return;
          const idx = pagesToPaint[pos];
          const page = book.pages[idx];
          const layout = defaultPageLayout(book, page);
          const aspect = aspectForLayout(layout);
          const size = sizeForAspect(aspect, 'dashscope');
          this.emit(
            job,
            'page',
            `Illustrating page ${page.index}…`,
            60 + (completedIllustrations / totalToPaint) * 38,
            page.index,
            book,
          );
          const image = await this.paint(
            job,
            book,
            pagePrompt(book, page),
            `page-${String(page.index).padStart(2, '0')}`,
            routes.page,
            size,
            aspect,
            routes.outline[0] ?? null,
            storyProvider,
          );
          this.guard(job);
          const pages = [...book.pages];
          pages[idx] = { ...page, layout, image };
          book = this.persist({
            ...book,
            pages,
            modelsUsed: { ...book.modelsUsed, page: image.model ?? book.modelsUsed.page },
          });
          completedIllustrations += 1;
          this.emit(
            job,
            'page',
            `Page ${page.index} illustrated`,
            60 + (completedIllustrations / totalToPaint) * 38,
            page.index,
            book,
          );
        }
      };

      const workers = Math.min(IMAGE_CONCURRENCY, Math.max(1, pagesToPaint.length));
      await Promise.all(Array.from({ length: workers }, () => paintNext()));
      this.guard(job);

      book = this.persist({ ...book, status: 'complete' });
      this.recordUsage(job, book, storyProvider);
      this.debug(job, {
        phase: 'done',
        model: null,
        status: 'ok',
        durationMs: Date.now() - job.startedAt,
        title: 'Book complete',
        detail: `${book.pages.length} page(s) written and illustrated\nmodels: ${Object.entries(book.modelsUsed)
          .map(([task, model]) => `${task}=${model}`)
          .join(', ')}\nusage: ${formatUsageSummary(job.usage)}`,
        usage: {
          inputTokens: job.usage.inputTokens,
          outputTokens: job.usage.outputTokens,
          cachedTokens: job.usage.cachedTokens,
          thinkingTokens: job.usage.thinkingTokens,
        },
        imageCount: job.usage.imageCount,
      });
      job.activeModel = null;
      this.emit(job, 'done', 'Your book is ready!', 100, null, book);
    } catch (error) {
      if (error instanceof CancelledError || job.cancelled) {
        book = this.persist({ ...book, status: 'cancelled' });
        if (job.usage.inputTokens > 0 || job.usage.outputTokens > 0 || job.usage.imageCount > 0) {
          this.recordUsage(job, book, storyProvider);
        }
        job.activeModel = null;
        this.spendSummary(job, book, 'cancelled', 'Stopped — spend so far');
        this.emit(job, 'cancelled', 'Stopped — everything made so far is saved.', 100, null, book);
        return;
      }
      const detail = this.scrub(error instanceof Error ? error.message : String(error));
      const terminal = job.terminalError ?? (isCloudTerminalError(error) ? error : null);
      const friendly = terminal ? formatCloudError(terminal).message : friendlyGenerationError(detail, storyProvider);
      book = this.persist({ ...book, status: 'failed', warnings: [...book.warnings, detail] });
      if (job.usage.inputTokens > 0 || job.usage.outputTokens > 0 || job.usage.imageCount > 0) {
        this.recordUsage(job, book, storyProvider);
      }
      this.debug(job, { phase: 'error', model: job.activeModel, status: 'error', title: 'Generation failed', detail });
      this.spendSummary(job, book, 'error', 'Failed — spend so far');
      job.activeModel = null;
      this.emit(job, 'error', friendly, 100, null, book, friendly);
    }
  }

  private recordUsage(job: Job, book: Book, provider: StoryProvider): void {
    const byProvider: Partial<Record<StoryProvider, { inputTokens: number; outputTokens: number; cachedTokens: number; thinkingTokens?: number; imageCount: number }>> = {};
    for (const key of ['gemini', 'alibaba'] as const) {
      const bucket = job.usage.byProvider[key];
      if (bucket.inputTokens > 0 || bucket.outputTokens > 0 || bucket.cachedTokens > 0 || bucket.thinkingTokens > 0 || bucket.imageCount > 0) {
        byProvider[key] = {
          inputTokens: bucket.inputTokens,
          outputTokens: bucket.outputTokens,
          cachedTokens: bucket.cachedTokens,
          ...(bucket.thinkingTokens > 0 ? { thinkingTokens: bucket.thinkingTokens } : {}),
          imageCount: bucket.imageCount,
        };
      }
    }
    this.deps.state.recordGenerationUsage({
      bookId: book.id,
      bookTitle: book.title,
      provider,
      inputTokens: job.usage.inputTokens,
      outputTokens: job.usage.outputTokens,
      cachedTokens: job.usage.cachedTokens,
      ...(job.usage.thinkingTokens > 0 ? { thinkingTokens: job.usage.thinkingTokens } : {}),
      imageCount: job.usage.imageCount,
      modelsUsed: { ...book.modelsUsed },
      completedAt: new Date().toISOString(),
      status: book.status,
      ...(Object.keys(byProvider).length > 0 ? { byProvider } : {}),
    });
  }

  /** A failed or stopped attempt still spent tokens; keep that visible in the export. */
  private spendSummary(job: Job, book: Book, phase: GenerationPhase, title: string): void {
    if (!job.usage.inputTokens && !job.usage.outputTokens && !job.usage.imageCount) return;
    this.debug(job, {
      phase,
      model: null,
      status: 'ok',
      durationMs: Date.now() - job.startedAt,
      title,
      detail: `${book.pages.length} of ${book.pageCount} page(s) kept\nusage: ${formatUsageSummary(job.usage)}`,
      usage: {
        inputTokens: job.usage.inputTokens,
        outputTokens: job.usage.outputTokens,
        cachedTokens: job.usage.cachedTokens,
        thinkingTokens: job.usage.thinkingTokens,
      },
      imageCount: job.usage.imageCount,
    });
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
      characters: book.characters,
      setting: book.setting,
      customSetting: book.customSetting,
      plot: book.plot,
      illustrationFrequency: book.illustrationFrequency,
      pageLayout: book.pageLayout,
      comicPanelCount: book.comicPanelCount,
      isClassroom: book.isClassroom,
      includeAdhkar: book.includeAdhkar,
      includeHadith: book.includeHadith,
      tashkeelLevel: book.tashkeelLevel,
      customSkillIds: book.customSkillIds,
    };
  }

  private normalizeBeats(pages: OutlineResponse['pages'], pageCount: number, format: BookFormat): PlannedBeat[] {
    const source = Array.isArray(pages) ? pages : [];
    const out: PlannedBeat[] = [];
    for (let i = 0; i < pageCount; i += 1) {
      const raw = source[i];
      const index = i + 1;
      const fallbackLayout = defaultPageLayout({ format }, { index, panels: [] });
      let layout: PageLayout = isPageLayout(raw?.layout) ? raw.layout : fallbackLayout;
      if (format === 'chapter' && layout === 'comic-strip') {
        layout = fallbackLayout;
      }
      if (format === 'chapter' && index === 1 && !isPageLayout(raw?.layout)) {
        layout = 'chapter-opener';
      }
      // Prevent monotonous 3-in-a-row runs in chapter books
      if (format === 'chapter' && out.length >= 2 && out[i - 1].layout === layout && out[i - 2].layout === layout) {
        const alternatives: PageLayout[] = ['split-left', 'top-banner', 'split-right'];
        layout = alternatives.find((alt) => alt !== layout) ?? fallbackLayout;
      }
      out.push({
        title: raw?.title?.trim() || `Page ${index}`,
        beat: raw?.beat?.trim() || raw?.title?.trim() || 'the story continues with a small, kind surprise',
        layout,
      });
    }
    return out;
  }

  private persist(book: Book): Book {
    return this.deps.library.save(book);
  }

  private async runSafetyGate(
    job: Job,
    kind: 'idea' | 'story' | 'imagePrompt',
    text: string,
    safetyModel: string | null,
    provider: StoryProvider,
    config: ReturnType<ConfigStore['load']>,
  ): Promise<{ safe: boolean; issues: string[] }> {
    const blocklist = checkSafetyBlocklist(text, kind);
    if (!blocklist.safe) {
      this.debug(job, {
        phase: kind === 'idea' ? 'outline' : kind === 'story' ? 'story' : 'page',
        model: null,
        status: 'error',
        title: `Safety blocklist flagged ${kind}`,
        detail: blocklist.issues.join('; '),
      });
      return blocklist;
    }
    if (!safetyModel || this.deps.safetyCheck === false) return blocklist;
    try {
      const verdict = await verifySafetyWithModel(config.api, safetyModel, provider, kind, text, {
        signal: job.controller.signal,
        onUsage: (usage) => addTokenUsage(job.usage, usage, providerForModel(safetyModel, provider)),
        cloud: this.deps.cloud ?? null,
        bookId: job.bookId,
      });
      if (!verdict.safe) {
        this.debug(job, {
          phase: kind === 'idea' ? 'outline' : kind === 'story' ? 'story' : 'page',
          model: safetyModel,
          status: 'fallback',
          title: `Safety check flagged ${kind}`,
          detail: verdict.issues.join('; '),
        });
      }
      return verdict;
    } catch (error) {
      if (job.controller.signal.aborted || error instanceof CancelledError) throw error;
      if (isCloudTerminalError(error)) throw error;
      this.debug(job, {
        phase: kind === 'idea' ? 'outline' : kind === 'story' ? 'story' : 'page',
        model: safetyModel,
        status: 'fallback',
        title: `Safety check skipped (${kind}) — using deterministic rules`,
        detail: error instanceof Error ? error.message : String(error),
      });
      return blocklist;
    }
  }

  private async paintCover(
    job: Job,
    book: Book,
    models: string[],
    safetyModel: string | null = null,
    storyProvider: StoryProvider = 'alibaba',
  ): Promise<Book> {
    const prompt = coverPrompt(
      book,
      customSkillsPromptBlock(this.deps.customSkills?.() ?? [], book.customSkillIds, {
        task: 'cover',
        language: book.language,
        age: book.age,
      }),
    );
    const aspect: ImageAspect = '3:4';
    const image = await this.paint(
      job,
      book,
      prompt,
      'cover',
      models,
      sizeForAspect(aspect, 'dashscope'),
      aspect,
      safetyModel,
      storyProvider,
    );
    this.guard(job);
    return this.persist({
      ...book,
      cover: { ...image, prompt: image.prompt || prompt, aspect },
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
    aspect: ImageAspect = '1:1',
    safetyModel: string | null = null,
    storyProvider: StoryProvider = 'alibaba',
  ): Promise<BookImage> {
    const config = this.deps.config.load();
    const phase: GenerationPhase = baseName === 'cover' ? 'cover' : 'page';
    const label = baseName === 'cover' ? 'Cover image' : `Page image ${baseName.replace('page-', '')}`;
    let activePrompt = prompt;

    try {
      const promptCheck = await this.runSafetyGate(job, 'imagePrompt', activePrompt, safetyModel, storyProvider, config);
      if (!promptCheck.safe) {
        activePrompt = await rewriteSafeImagePrompt(
          config.api,
          safetyModel,
          storyProvider,
          activePrompt,
          promptCheck.issues,
          {
            signal: job.controller.signal,
            onUsage: (usage) => addTokenUsage(job.usage, usage, providerForModel(safetyModel, storyProvider)),
            cloud: this.deps.cloud ?? null,
            bookId: job.bookId,
          },
        );
      }

      const attemptPaint = async (promptToDraw: string) =>
        runWithFallback(
          this.deps.cloud?.isActivated() ? models.slice(0, 1) : models,
          async (model) => {
            job.activeModel = model;
            const started = Date.now();
            this.debug(job, {
              phase,
              model,
              status: 'start',
              title: `${label} request`,
              detail: `size: ${size} (${aspect})\nprompt: ${promptToDraw.slice(0, 200)}`,
            });
            try {
              const value = await generateImage(config.api, model, promptToDraw, {
                signal: job.controller.signal,
                size,
                aspect,
                cloud: this.deps.cloud ?? null,
                cloudTask: baseName === 'cover' ? 'cover' : 'page_image',
                bookId: book.id,
                ...(job.regenerate ? { regenerate: true } : {}),
              });
              this.debug(job, {
                phase,
                model,
                transport: value.transport,
                status: 'ok',
                durationMs: Date.now() - started,
                title: `${label} ready`,
                detail: `transport: ${value.transport}; saved ${value.buffer.length} bytes (${Math.round(value.buffer.length / 1024)} KB) as .${value.ext}`,
                imageCount: 1,
              });
              return value;
            } catch (error) {
              if (isCloudTerminalError(error)) job.terminalError = error;
              this.debug(job, {
                phase,
                model,
                status: 'error',
                durationMs: Date.now() - started,
                title: `${label} request failed`,
                detail: error instanceof Error ? error.message : String(error),
              });
              throw error;
            }
          },
          (model, error) => this.fallbackEntry(job, phase, models, model, error),
        );

      let result;
      try {
        result = await attemptPaint(activePrompt);
      } catch (firstError) {
        if (firstError instanceof CancelledError || job.cancelled || !isModerationError(firstError)) {
          throw firstError;
        }
        this.debug(job, {
          phase,
          model: null,
          status: 'fallback',
          title: `${label} moderation rejection — auto-rewriting prompt`,
        });
        activePrompt = await rewriteSafeImagePrompt(
          config.api,
          safetyModel,
          storyProvider,
          activePrompt,
          ['Provider moderation rejected the previous prompt'],
          {
            signal: job.controller.signal,
            onUsage: (usage) => addTokenUsage(job.usage, usage, providerForModel(safetyModel, storyProvider)),
            cloud: this.deps.cloud ?? null,
            bookId: job.bookId,
          },
        );
        result = await attemptPaint(activePrompt);
      }

      this.guard(job);
      const file = this.deps.library.writeAsset(book.id, `${baseName}.${result.value.ext}`, result.value.buffer);
      let thumbFile: string | undefined;
      if (baseName === 'cover' && typeof createCoverThumbnail === 'function') {
        const thumb = createCoverThumbnail(result.value.buffer);
        if (thumb) {
          thumbFile = this.deps.library.writeAsset(book.id, 'cover-thumb.jpg', thumb);
        }
      }
      job.usage.imageCount += 1;
      job.usage.byProvider.alibaba.imageCount += 1;
      return {
        file,
        ...(thumbFile ? { thumbFile } : {}),
        prompt: activePrompt,
        source: 'ai',
        model: result.value.model,
        note: result.value.transport,
        aspect,
      };
    } catch (error) {
      if (error instanceof CancelledError || job.cancelled) throw new CancelledError();
      if (isCloudTerminalError(error) || job.terminalError) throw error;
      const rawReason = this.scrub(error instanceof Error ? error.message : String(error));
      const reason = isModerationError(error)
        ? 'Bushi adjusted the picture to keep it safe and friendly.'
        : rawReason;
      this.debug(job, {
        phase,
        model: null,
        status: 'error',
        title: `${label} fell back to a placeholder`,
        detail: rawReason,
      });
      const svg = placeholderSvg({
        seed: `${book.id}:${baseName}`,
        title: book.title,
        label: 'Placeholder art — image API unavailable',
        palette: book.bible.palette,
        isCover: baseName === 'cover',
      });
      const file = this.deps.library.writeAsset(book.id, `${baseName}.svg`, Buffer.from(svg, 'utf8'));
      return { file, prompt: activePrompt, source: 'placeholder', model: null, note: reason, aspect: '1:1' };
    }
  }

  async regenerate(bookId: string, pageIndex: number | null, reason?: string): Promise<Book> {
    if (this.activeJobFor(bookId)) {
      throw new Error('Please wait until this book finishes writing before regenerating.');
    }
    if (this.regeneratingBooks.has(bookId)) {
      throw new Error('Already regenerating an illustration for this book.');
    }
    const book = this.deps.library.get(bookId);
    if (!book) throw new Error('That book is not in the library.');

    this.regeneratingBooks.add(bookId);
    let job: Job | null = null;
    try {
      const config = this.deps.config.load();
      const storyProvider = resolveStoryProvider(config.api);
      const routes = planRoutesForProvider(
        storyProvider,
        { format: book.format, age: book.age, pageCount: book.pageCount },
        MODEL_CATALOG,
        SMART_ROUTING,
        config.api.geminiStoryModel,
      );
      const safetyModel = routes.outline[0] ?? null;

      if (reason && reason.trim()) {
        this.deps.diagnostics.recordWarning('library:regenerate', `Flagged illustration (${pageIndex === null ? 'cover' : `page ${pageIndex}`})`, reason.trim().slice(0, 300));
      }

      job = {
        id: newId('regen'),
        bookId,
        startedAt: Date.now(),
        generateTitle: false,
        regenerate: true,
        controller: new AbortController(),
        cancelled: false,
        activeModel: null,
        debug: [],
        usage: emptyUsage(),
        terminalError: null,
        last: null,
      };

      if (pageIndex === null) {
        const painted = await this.paintCover(job, book, routes.cover, safetyModel, storyProvider);
        this.recordUsage(job, painted, storyProvider);
        return painted;
      }
      const index = book.pages.findIndex((p) => p.index === pageIndex);
      if (index < 0) throw new Error('That page does not exist.');
      const page = book.pages[index];
      const layout = defaultPageLayout(book, page);
      const aspect = aspectForLayout(layout);
      const size = sizeForAspect(aspect, 'dashscope');
      const image = await this.paint(
        job,
        book,
        pagePrompt(book, page),
        `page-${String(page.index).padStart(2, '0')}`,
        routes.page,
        size,
        aspect,
        safetyModel,
        storyProvider,
      );
      const freshBook = this.deps.library.get(bookId) ?? book;
      const pages = [...freshBook.pages];
      pages[index] = { ...page, layout, image };
      const saved = this.persist({ ...freshBook, pages });
      this.recordUsage(job, saved, storyProvider);
      return saved;
    } catch (error) {
      const terminal = job?.terminalError ?? (isCloudTerminalError(error) ? error : null);
      if (terminal) throw formatCloudError(terminal);
      throw error;
    } finally {
      this.regeneratingBooks.delete(bookId);
    }
  }
}