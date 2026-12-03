import { createHash } from 'node:crypto';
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
  normalizeVisualBudget,
} from '../../shared/creative';
import {
  aspectForLayout,
  clampAge,
  clampPages,
  defaultPageLayout,
  HARD_MAX_PAGES,
  sizeForAspect,
} from '../../shared/limits';
import { MCP_SERVERS, MODEL_CATALOG, SMART_ROUTING, STEERING_COMMANDS } from '../../shared/catalog';
import { planRoutesForProvider, resolveStoryProvider, runWithFallback } from '../../shared/routing';
import { scrubSecrets } from '../../shared/scrub';
import { classifyTechnicalError, type UserErrorKey } from '../../shared/errors';
import { validateArabicPageText } from '../../shared/arabicValidator';
import { partitionFirstSpreadIllustrations } from '../../shared/progressiveGeneration';
import type {
  Book,
  BookImage,
  BookPage,
  DebugLogEntry,
  GenerateRequest,
  GenerationPhase,
  GenerationProgress,
  ImageAspect,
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
  isValidStoryResponse,
  pagePrompt,
  storyMessages,
  singlePassStoryMessages,
  validateAndNormalizeSinglePassPlan,
  type SinglePassStoryPlan,
  type OutlineResponse,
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
  firstSpreadReady?: boolean;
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
const CLOUD_MODEL_LABEL = 'bushi-cloud';

function classifyGenerationErrorCode(
  terminal: Error | null,
  detail: string,
  cloudActive: boolean,
): UserErrorKey {
  if (terminal instanceof CloudQuotaError) return 'error.quota';
  if (terminal instanceof CloudRevokedError) return 'error.revoked';
  if (isModerationError(new Error(detail))) return 'error.safety';
  const networkOnly = /fetch failed|failed to fetch|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|socket hang up|network|ETIMEDOUT|offline/i.test(detail)
    && !/HTTP [45]\d\d|api key|quota|rate limit/i.test(detail);
  if (networkOnly) return 'error.network';
  if (/\(504\)|\b504\b|timed?\s*out|took too long/i.test(detail)) return 'error.timeout';
  if (/quota|rate limit|\(429\)|\b429\b/i.test(detail)) return 'error.quota';
  if (cloudActive) return classifyTechnicalError(detail) ?? 'error.server';
  return classifyTechnicalError(detail) ?? 'error.server';
}

function friendlyGenerationError(detail: string, storyProvider: StoryProvider, cloudActive = false): string {
  if (isModerationError(new Error(detail))) {
    return 'Bushi wants to keep every story warm and child-friendly. Please try adjusting your idea and generating again.';
  }
  if (!detail.startsWith('All models failed')) return detail;
  const networkOnly = /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|socket hang up|network|ETIMEDOUT/i.test(detail)
    && !/HTTP [45]\d\d|api key|quota|rate limit/i.test(detail);
  if (networkOnly) {
    return 'The internet connection dropped while Bushi was writing. Bushi needs the internet to make new books — your old books still open. Press Retry when you are back online.';
  }
  if (cloudActive) {
    if (/\(504\)|timed out|timeout/i.test(detail)) {
      return 'Bushi took a little too long this time. Please try again in a moment.';
    }
    return 'Bushi couldn’t finish the story right now. Please try again in a moment.';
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
      ...(requestedFrequency ? { illustrationFrequency: requestedFrequency } : {}),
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
    errorCode: UserErrorKey | null = null,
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
      ...(errorCode ? { errorCode } : {}),
      activeModel: job.activeModel,
      debugLog: [...job.debug],
      usage: { ...job.usage },
      ...(job.firstSpreadReady ? { firstSpreadReady: true } : {}),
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
    const storyModels = cloudActive ? [CLOUD_MODEL_LABEL] : routes.story;
    const safetyModel = cloudActive ? CLOUD_MODEL_LABEL : (routes.outline[0] ?? null);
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
        const ideaSafety = await this.runSafetyGate(job, 'idea', ideaInput, safetyModel, storyProvider, config);
        if (!ideaSafety.safe) {
          throw new Error(FRIENDLY_SAFETY_IDEA_ERROR);
        }
      }
      this.guard(job);

      // 1. Single-pass structured story planner. Fresh books pay for one story call only;
      // retries of legacy/incomplete books keep their saved outline/beats for offline compatibility.
      const routeContext = { format: book.format, age: book.age, pageCount: book.pageCount };
      const savedBeats = options?.resume && book.outline && book.beats?.length ? book.beats : null;
      if (savedBeats) {
        this.debug(job, {
          phase: 'outline',
          model: book.modelsUsed.outline ?? null,
          status: 'ok',
          title: 'Reusing the saved outline',
        });
        const beats = savedBeats;
        const size = batchSize(book.age);
        let written = book.pages.length;
        for (let start = 0; start < book.pageCount; start += size) {
          this.guard(job);
          const slice = beats.slice(start, start + size);
          const existingIndices = new Set(book.pages.filter((p) => p.text.trim().length > 0).map((p) => p.index));
          if (slice.every((_, idx) => existingIndices.has(start + idx + 1))) continue;
          const sortedExisting = [...book.pages].sort((x, y) => x.index - y.index);
          const prevPage = sortedExisting.filter((p) => p.index <= start).pop();
          const previousTail = prevPage ? prevPage.text.slice(-240) : '';
          const story = await runWithFallback(
            storyModels,
            async (model) => chatJson<StoryResponse>(
              config.api, model, storyMessages(book, slice, start + 1, storyContext, previousTail),
              { signal, temperature: 0.85, maxTokens: 6000, thinkingTask: 'story', routeContext, validate: isValidStoryResponse, cloud, cloudTask: 'story', bookId: book.id,
                idempotencyKey: this.idempotencyKey(job, `story:slice-${start}`),
                onUsage: (usage) => addTokenUsage(job.usage, usage, providerForModel(model, storyProvider)) },
            ),
            (model, error) => this.fallbackEntry(job, 'story', storyModels, model, error),
          );
          this.guard(job);
          const returned = story.value.pages ?? [];
          for (let i = 0; i < slice.length; i += 1) {
            const pageIndex = start + i + 1;
            if (existingIndices.has(pageIndex)) continue;
            const raw = returned[i];
            const layout = slice[i].layout ?? defaultPageLayout(book, { index: pageIndex, panels: [] });
            const page: BookPage = {
              index: pageIndex, title: raw?.title?.trim() || slice[i].title, text: raw?.text?.trim() || slice[i].beat,
              panels: book.format === 'graphic' ? normalizePanels([raw ?? {}], book.comicPanelCount ?? 3) : [],
              layout, image: { file: null, prompt: raw?.illustration?.trim() || slice[i].beat, source: 'none', model: null, aspect: aspectForLayout(layout) },
            };
            book = this.persist({ ...book, pages: [...book.pages.filter((p) => p.index !== pageIndex), page].sort((x,y) => x.index-y.index), modelsUsed: { ...book.modelsUsed, story: story.model } });
            written = book.pages.length;
            this.emit(job, 'story', 'Page ' + pageIndex + ' written', 10 + (written / book.pageCount) * 40, pageIndex, book);
          }
        }
      } else {
        this.emit(job, 'story', 'Writing the complete story plan in one pass…', 5, null, book);
        const planResult = await runWithFallback(
          storyModels,
          async (model) => {
            job.activeModel = model;
            const started = Date.now();
            let callUsage: TokenUsage | undefined;
            this.debug(job, { phase: 'story', model, status: 'start', title: 'Single-pass story planner request' });
            try {
              const value = await chatJson<SinglePassStoryPlan>(
                config.api, model,
                singlePassStoryMessages(this.toRequest(book), book.author, storyContext, job.generateTitle),
                {
                  signal, temperature: 0.85, maxTokens: 12000, thinkingTask: 'story', routeContext,
                  validate: (candidate): candidate is SinglePassStoryPlan => {
                    try {
                      validateAndNormalizeSinglePassPlan(candidate, this.toRequest(book));
                      return true;
                    } catch {
                      return false;
                    }
                  },
                  cloud, cloudTask: 'story', bookId: book.id,
                  idempotencyKey: this.idempotencyKey(job, 'story:single'),
                  onUsage: (usage) => { callUsage = usage; addTokenUsage(job.usage, usage, providerForModel(model, storyProvider)); },
                },
              );
              this.debug(job, { phase: 'story', model, status: 'ok', durationMs: Date.now() - started, title: 'Single-pass story plan ready', detail: callUsage ? formatUsageSummary(callUsage) : '', usage: callUsage });
              return value;
            } catch (error) {
              if (isCloudTerminalError(error)) job.terminalError = error;
              this.debug(job, { phase: 'story', model, status: 'error', durationMs: Date.now() - started, title: 'Single-pass story planner failed', detail: error instanceof Error ? error.message : String(error) });
              throw error;
            }
          },
          (model, error) => this.fallbackEntry(job, 'story', storyModels, model, error),
        );
        this.guard(job);
        const plan = validateAndNormalizeSinglePassPlan(planResult.value, this.toRequest(book));
        const styleBible = normalizeBible(plan.styleBible, book.characters);
        const title = job.generateTitle
          ? (plan.title?.trim().slice(0, 90) || (book.language === 'ar' ? 'قصة جميلة' : 'A story for you'))
          : book.title;
        const buildPages = (sourcePages: NonNullable<SinglePassStoryPlan['pages']>): BookPage[] =>
          normalizeVisualBudget(sourcePages, book.age).map((raw, i) => {
            const pageIndex = i + 1;
            const visual = raw.visual ?? { kind: 'ambient', mood: 'warm' };
            const normalizedPanels = book.format === 'graphic' ? normalizePanels([raw], book.comicPanelCount ?? 3) : [];
            const layout = defaultPageLayout(book, { index: pageIndex, panels: normalizedPanels });
            let imagePrompt = '';
            let imageAspect: ImageAspect | undefined;
            if (visual.kind === 'generated-full' || visual.kind === 'generated-spot') {
              imagePrompt = visual.prompt?.trim() || raw.text?.trim() || '';
              imageAspect = visual.aspectRatio ?? aspectForLayout(layout);
            }
            return {
              index: pageIndex,
              title: raw.title?.trim() || 'Page ' + pageIndex,
              text: raw.text?.trim() || '',
              panels: normalizedPanels,
              layout,
              visual: visual as BookPage['visual'],
              visualIntensity: raw.visualIntensity ?? 'normal',
              image: {
                file: null,
                thumbFile: null,
                prompt: imagePrompt,
                source: 'none',
                model: null,
                ...(imageAspect ? { aspect: imageAspect } : {}),
              },
            };
          });
        let plannedPages = plan.pages;

        // A11: make the full text-and-scene plan durable before any optional Arabic repair work.
        // The first visible Book remains generating; its non-generated scenes are already complete.
        const initialPages = buildPages(plannedPages);
        book = this.persist({
          ...book,
          title,
          outline: initialPages.map((page) => page.title).join(' — ').slice(0, 4000),
          bible: styleBible,
          bookTheme: plan.bookTheme,
          pages: initialPages,
          beats: initialPages.map((page) => ({ title: page.title, beat: page.text, layout: page.layout })),
          modelsUsed: { ...book.modelsUsed, story: planResult.model },
        });

        if (book.language === 'ar') {
          const expectedReferences = this.deps.verifiedReferences?.() ?? [];
          const validationTashkeelLevel =
            book.tashkeelLevel === 'auto' && book.age <= 8
              ? 'full'
              : book.tashkeelLevel ?? (book.age <= 8 ? 'full' : 'auto');
          const validatePage = (text: string) => validateArabicPageText(text, {
            tashkeelLevel: validationTashkeelLevel,
            expectedReferences,
          });
          const failures = initialPages.flatMap((page, index) => {
            const result = validatePage(page.text);
            return result.valid ? [] : [{ index: index + 1, text: page.text, issues: result.issues }];
          });
          if (failures.length > 0) {
            let repairedOk = false;
            try {
              job.activeModel = planResult.model;
              const failedIndexes = new Set(failures.map((failure) => failure.index));
              const repair = await chatJson<{ pages: Array<{ index: number; text: string }> }>(
                config.api,
                planResult.model,
                [
                  {
                    role: 'system',
                    content: 'Repair only the supplied Arabic story pages. Preserve their meaning, titles, and child-friendly voice. Return only JSON shaped as {"pages":[{"index":1,"text":"..."}]}. Do not return pages that were not supplied.',
                  },
                  { role: 'user', content: JSON.stringify({ pages: failures }) },
                ],
                {
                  signal,
                  temperature: 0.2,
                  maxTokens: Math.max(1200, failures.length * 900),
                  thinkingTask: 'story',
                  routeContext,
                  repairRetry: false,
                  validate: (candidate): candidate is { pages: Array<{ index: number; text: string }> } => {
                    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
                    const pages = (candidate as { pages?: unknown }).pages;
                    if (!Array.isArray(pages) || pages.length !== failures.length) return false;
                    const seen = new Set<number>();
                    return pages.every((page) => {
                      if (!page || typeof page !== 'object' || Array.isArray(page)) return false;
                      const item = page as { index?: unknown; text?: unknown };
                      if (!Number.isInteger(item.index) || typeof item.text !== 'string' || !item.text.trim()) return false;
                      const index = item.index as number;
                      if (!failedIndexes.has(index) || seen.has(index)) return false;
                      seen.add(index);
                      return true;
                    });
                  },
                  cloud,
                  cloudTask: 'story',
                  bookId: book.id,
                  idempotencyKey: this.idempotencyKey(job, `story:repair:${failures.map((failure) => failure.index).join('-')}`),
                  onUsage: (usage) => addTokenUsage(job.usage, usage, providerForModel(planResult.model, storyProvider)),
                },
              );
              const repairedByIndex = new Map(repair.pages.map((page) => [page.index, page.text]));
              const candidatePages = plannedPages.map((page, index) => {
                const repairedText = repairedByIndex.get(index + 1);
                return repairedText === undefined ? page : { ...page, text: repairedText };
              });
              const repairedBookPages = buildPages(candidatePages);
              repairedOk = failures.every((failure) => validatePage(repairedBookPages[failure.index - 1]?.text ?? '').valid);
              if (repairedOk) plannedPages = candidatePages;
              this.debug(job, {
                phase: 'story',
                model: planResult.model,
                status: repairedOk ? 'ok' : 'fallback',
                title: 'Arabic page validation repair',
                detail: repairedOk
                  ? `Repaired and verified ${failures.length} page(s).`
                  : `One targeted repair did not resolve all ${failures.length} failing page(s).`,
              });
            } catch (error) {
              if (job.cancelled) throw new CancelledError();
              if (isCloudTerminalError(error)) {
                job.terminalError = error;
                throw error;
              }
              this.debug(job, {
                phase: 'story',
                model: planResult.model,
                status: 'fallback',
                title: 'Arabic page validation repair failed',
                detail: error instanceof Error ? error.message : String(error),
              });
            }
            this.deps.cloud?.enqueueEvent?.({
              type: 'quality.arabic_repair',
              payload: { bookId: book.id, failedPageCount: failures.length, repairedOk },
            });
            if (!repairedOk) {
              book = this.persist({
                ...book,
                warnings: [...book.warnings, `Arabic text validation needs review on ${failures.length} page(s).`],
              });
            }
          }
        }

        if (plannedPages !== plan.pages) {
          const repairedPages = buildPages(plannedPages);
          book = this.persist({
            ...book,
            pages: repairedPages,
            outline: repairedPages.map((page) => page.title).join(' — ').slice(0, 4000),
            beats: repairedPages.map((page) => ({ title: page.title, beat: page.text, layout: page.layout })),
          });
        }
        this.emit(job, 'story', 'Story plan ready — text and scene structure saved.', 50, null, book);
      }

      // 2b. M4 second-pass safety check on the finished story before illustrating
      this.guard(job);
      const storyCorpus = [
        book.title,
        ...book.pages.map((p) => `${p.title}\n${p.text}\n${p.panels.map((pn) => `${pn.caption} ${pn.text}`).join(' ')}`),
      ].join('\n\n');
      const storySafety = await this.runSafetyGate(job, 'story', storyCorpus, safetyModel, storyProvider, config);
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
        book = await this.paintCover(job, book, routes.cover, safetyModel, storyProvider);
        this.emit(job, 'cover', 'Cover ready!', 60, null, book);
      }

      // 4. Page illustrations. Explicit illustrationFrequency overrides ('cover-only',
      // 'every-2-3-pages', 'every-page') are always honored; otherwise A10 paints only
      // generated-* scene visuals (and legacy books without visual metadata keep their cadence).
      const hasScenePlan = book.pages.some((page) => page.visual !== undefined);
      const explicitFrequency =
        book.illustrationFrequency && book.illustrationFrequency !== 'bushi-decides'
          ? book.illustrationFrequency
          : null;
      const resolvedLayout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
      const resolvedFrequency = resolveIllustrationFrequency(book.illustrationFrequency, resolvedLayout);
      const illustratedIndices = explicitFrequency
        ? book.pages.filter((page) => shouldIllustratePage(page.index, book.pageCount, explicitFrequency)).map((page) => page.index)
        : hasScenePlan
          ? book.pages.filter((page) => page.visual?.kind === 'generated-full' || page.visual?.kind === 'generated-spot').map((page) => page.index)
          : book.pages.filter((page) => shouldIllustratePage(page.index, book.pageCount, resolvedFrequency)).map((page) => page.index);
      const illustratedSet = new Set(illustratedIndices);
      const totalToPaint = Math.max(1, illustratedIndices.length);
      let completedIllustrations = 0;
      const pagesToPaint: number[] = [];
      for (let i = 0; i < book.pages.length; i += 1) {
        this.guard(job);
        const page = book.pages[i];
        if (!illustratedSet.has(page.index)) {
          if ((!hasScenePlan || explicitFrequency) && (page.image.source !== 'none' || page.image.file !== null || page.image.note !== 'text-only')) {
            const pages = [...book.pages];
            pages[i] = { ...page, image: { file: null, prompt: '', source: 'none', model: null, note: 'text-only' } };
            book = this.persist({ ...book, pages });
          }
          continue;
        }
        if (options?.resume && page.image.source === 'ai' && this.deps.library.assetExists(book.id, page.image.file)) {
          completedIllustrations += 1;
          continue;
        }
        pagesToPaint.push(i);
      }
      const { firstSpread, remaining } = partitionFirstSpreadIllustrations(book.pages, pagesToPaint);
      const paintBatch = async (positions: number[]): Promise<void> => {
        let cursor = 0;
        const paintNext = async (): Promise<void> => {
          for (;;) {
            this.guard(job);
            const pos = cursor++;
            if (pos >= positions.length) return;
            const idx = positions[pos];
            const page = book.pages[idx];
            const layout = defaultPageLayout(book, page);
            const isSpot = page.visual?.kind === 'generated-spot';
            const aspect: ImageAspect = isSpot
              ? '1:1'
              : page.visual?.kind === 'generated-full' && page.visual.aspectRatio
                ? page.visual.aspectRatio
                : aspectForLayout(layout);
            const size = sizeForAspect(aspect, 'dashscope');
            this.emit(job, 'page', 'Illustrating page ' + page.index + '…', 60 + (completedIllustrations / totalToPaint) * 38, page.index, book);
            const image = await this.paint(
              job,
              book,
              pagePrompt(book, page),
              (isSpot ? 'spot-' : 'page-') + String(page.index).padStart(2, '0'),
              routes.page,
              size,
              aspect,
              safetyModel,
              storyProvider,
            );
            this.guard(job);
            const pages = [...book.pages];
            pages[idx] = { ...page, layout, image };
            book = this.persist({ ...book, pages, modelsUsed: { ...book.modelsUsed, page: image.model ?? book.modelsUsed.page } });
            completedIllustrations += 1;
            this.emit(job, 'page', 'Page ' + page.index + ' illustrated', 60 + (completedIllustrations / totalToPaint) * 38, page.index, book);
          }
        };
        const workers = Math.min(IMAGE_CONCURRENCY, Math.max(1, positions.length));
        await Promise.all(Array.from({ length: workers }, () => paintNext()));
      };
      await paintBatch(firstSpread);
      this.guard(job);
      job.firstSpreadReady = true;
      this.emit(job, 'page', 'The first spread is ready — start reading now!', 60 + (completedIllustrations / totalToPaint) * 38, null, book);
      await paintBatch(remaining);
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
      const friendly = terminal ? formatCloudError(terminal).message : friendlyGenerationError(detail, storyProvider, cloudActive);
      const errorCode = classifyGenerationErrorCode(terminal, detail, cloudActive);
      book = this.persist({ ...book, status: 'failed', warnings: [...book.warnings, detail] });
      if (job.usage.inputTokens > 0 || job.usage.outputTokens > 0 || job.usage.imageCount > 0) {
        this.recordUsage(job, book, storyProvider);
      }
      this.debug(job, { phase: 'error', model: job.activeModel, status: 'error', title: 'Generation failed', detail });
      this.spendSummary(job, book, 'error', 'Failed — spend so far');
      job.activeModel = null;
      this.emit(job, 'error', friendly, 100, null, book, friendly, errorCode);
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

  private persist(book: Book): Book {
    return this.deps.library.save(book);
  }

  private idempotencyKey(job: Job, step: string): string {
    const attemptTag = job.regenerate ? `regen-${job.id}` : 'initial';
    return `${job.bookId}:${step}:${attemptTag}`;
  }

  private safetyIdempotencyKey(job: Job, kind: 'idea' | 'story' | 'imagePrompt', text: string): string {
    const digest = createHash('sha256').update(text).digest('hex').slice(0, 12);
    return this.idempotencyKey(job, `safety:${kind}:${digest}`);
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
        idempotencyKey: this.safetyIdempotencyKey(job, kind, text),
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
    const coverSkill = skillsPromptBlock(
      this.deps.skills().filter((skill) => skill.id === 'book-cover-designer'),
      {
        task: 'cover',
        language: book.language,
        format: book.format,
        age: book.age,
      },
    );
    const customCoverSkills = customSkillsPromptBlock(this.deps.customSkills?.() ?? [], book.customSkillIds, {
      task: 'cover',
      language: book.language,
      age: book.age,
    });
    const prompt = coverPrompt(book, [coverSkill, customCoverSkills].filter(Boolean).join('\n\n'));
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
            idempotencyKey: this.safetyIdempotencyKey(job, 'imagePrompt', activePrompt),
          },
        );
      }

      const imageModels = this.deps.cloud?.isActivated() ? [CLOUD_MODEL_LABEL] : models;
      const attemptPaint = async (promptToDraw: string, attemptSuffix?: string) =>
        runWithFallback(
          imageModels,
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
                cloudTask: baseName === 'cover' ? 'cover' : baseName.startsWith('spot-') ? 'spot_image' : 'page_image',
                bookId: book.id,
                idempotencyKey: this.idempotencyKey(
                  job,
                  (baseName === 'cover'
                    ? 'cover'
                    : `${baseName.startsWith('spot-') ? 'spot_image' : 'page_image'}:${Number(baseName.replace(/^(?:spot|page)-/, ''))}`) +
                    (attemptSuffix ? `:${attemptSuffix}` : ''),
                ),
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
          (model, error) => this.fallbackEntry(job, phase, imageModels, model, error),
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
            idempotencyKey: this.safetyIdempotencyKey(job, 'imagePrompt', activePrompt),
          },
        );
        result = await attemptPaint(activePrompt, 'rewritten');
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
      const safetyModel = this.deps.cloud?.isActivated() ? CLOUD_MODEL_LABEL : (routes.outline[0] ?? null);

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
      const isSpot = page.visual?.kind === 'generated-spot';
      const aspect: ImageAspect = isSpot
        ? '1:1'
        : page.visual?.kind === 'generated-full' && page.visual.aspectRatio
          ? page.visual.aspectRatio
          : aspectForLayout(layout);
      const size = sizeForAspect(aspect, 'dashscope');
      const image = await this.paint(
        job,
        book,
        pagePrompt(book, page),
        `${isSpot ? 'spot' : 'page'}-${String(page.index).padStart(2, '0')}`,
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