import { join } from 'node:path';
import type { BookGenerationUsage, DailyUsage, ProviderUsageBreakdown, StoryProvider } from '../../shared/types';
import { readJson, writeJson } from './json';

const MAX_USAGE_HISTORY = 20;
export const STATE_SCHEMA_VERSION = 1;

interface State {
  schemaVersion: number;
  activeProfileId: string | null;
  usage: { day: string; count: number };
  recentUsage: BookGenerationUsage[];
}

export function localDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function today(): string {
  return localDateKey();
}

function normalizeProviderBreakdown(raw: unknown): ProviderUsageBreakdown | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<ProviderUsageBreakdown>;
  const inputTokens = Math.max(0, Math.floor(Number(item.inputTokens) || 0));
  const outputTokens = Math.max(0, Math.floor(Number(item.outputTokens) || 0));
  const cachedTokens = Math.max(0, Math.floor(Number(item.cachedTokens) || 0));
  const thinkingTokens =
    item.thinkingTokens !== undefined ? Math.max(0, Math.floor(Number(item.thinkingTokens) || 0)) : undefined;
  const imageCount = Math.max(0, Math.floor(Number(item.imageCount) || 0));
  if (inputTokens === 0 && outputTokens === 0 && cachedTokens === 0 && !thinkingTokens && imageCount === 0) {
    return null;
  }
  return {
    inputTokens,
    outputTokens,
    cachedTokens,
    ...(thinkingTokens ? { thinkingTokens } : {}),
    imageCount,
  };
}

function normalizeUsageEntry(raw: unknown): BookGenerationUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Partial<BookGenerationUsage>;
  if (typeof entry.bookId !== 'string' || !entry.bookId) return null;
  let byProvider: Partial<Record<StoryProvider, ProviderUsageBreakdown>> | undefined;
  if (entry.byProvider && typeof entry.byProvider === 'object') {
    const next: Partial<Record<StoryProvider, ProviderUsageBreakdown>> = {};
    for (const key of ['gemini', 'alibaba'] as const) {
      const normalized = normalizeProviderBreakdown((entry.byProvider as Record<string, unknown>)[key]);
      if (normalized) next[key] = normalized;
    }
    if (Object.keys(next).length > 0) byProvider = next;
  }
  return {
    bookId: entry.bookId,
    bookTitle: typeof entry.bookTitle === 'string' ? entry.bookTitle : 'Untitled',
    provider: entry.provider === 'gemini' ? 'gemini' : 'alibaba',
    inputTokens: Math.max(0, Math.floor(Number(entry.inputTokens) || 0)),
    outputTokens: Math.max(0, Math.floor(Number(entry.outputTokens) || 0)),
    cachedTokens: Math.max(0, Math.floor(Number(entry.cachedTokens) || 0)),
    ...(entry.thinkingTokens !== undefined
      ? { thinkingTokens: Math.max(0, Math.floor(Number(entry.thinkingTokens) || 0)) }
      : {}),
    imageCount: Math.max(0, Math.floor(Number(entry.imageCount) || 0)),
    modelsUsed: entry.modelsUsed && typeof entry.modelsUsed === 'object' ? entry.modelsUsed : {},
    completedAt: typeof entry.completedAt === 'string' ? entry.completedAt : new Date().toISOString(),
    status:
      entry.status === 'complete' || entry.status === 'cancelled' || entry.status === 'failed'
        ? entry.status
        : 'complete',
    ...(byProvider ? { byProvider } : {}),
  };
}

export class StateStore {
  private cache: State | null = null;

  constructor(private readonly root: string) {}

  get file(): string {
    return join(this.root, 'state.json');
  }

  private load(): State {
    if (this.cache) return this.cache;
    const stored = readJson<Partial<State> | null>(this.file, null);
    const hadCurrentSchema = stored?.schemaVersion === STATE_SCHEMA_VERSION;
    const recentUsage = Array.isArray(stored?.recentUsage)
      ? stored.recentUsage.map(normalizeUsageEntry).filter((entry): entry is BookGenerationUsage => entry !== null).slice(0, MAX_USAGE_HISTORY)
      : [];
    this.cache = {
      schemaVersion: STATE_SCHEMA_VERSION,
      activeProfileId: typeof stored?.activeProfileId === 'string' ? stored.activeProfileId : null,
      usage:
        stored?.usage && typeof stored.usage.day === 'string'
          ? { day: stored.usage.day, count: Math.max(0, Math.floor(Number(stored.usage.count) || 0)) }
          : { day: today(), count: 0 },
      recentUsage,
    };
    if (stored !== null && !hadCurrentSchema) {
      writeJson(this.file, this.cache);
    }
    return this.cache;
  }

  private persist(state: State): void {
    this.cache = { ...state, schemaVersion: STATE_SCHEMA_VERSION };
    writeJson(this.file, this.cache);
  }

  activeProfileId(): string | null {
    return this.load().activeProfileId;
  }

  setActiveProfile(id: string | null): void {
    this.persist({ ...this.load(), activeProfileId: id });
  }

  usage(limit: number | null): DailyUsage {
    const state = this.load();
    const day = today();
    const count = state.usage.day === day ? state.usage.count : 0;
    return {
      day,
      count,
      limit,
      remaining: limit === null ? null : Math.max(0, limit - count),
    };
  }

  /** Throws when Dad's optional daily limit is reached. */
  consumeBook(limit: number | null): DailyUsage {
    const usage = this.usage(limit);
    if (limit !== null && usage.count >= limit) {
      throw new Error(`Today's book limit (${limit}) is reached. Dad can raise it in Settings.`);
    }
    this.persist({ ...this.load(), usage: { day: usage.day, count: usage.count + 1 } });
    return this.usage(limit);
  }

  recentGenerationUsage(): BookGenerationUsage[] {
    return [...this.load().recentUsage];
  }

  recordGenerationUsage(entry: BookGenerationUsage): BookGenerationUsage[] {
    const state = this.load();
    const normalized = normalizeUsageEntry(entry);
    if (!normalized) return this.recentGenerationUsage();
    const next = [normalized, ...state.recentUsage.filter((item) => item.bookId !== normalized.bookId)].slice(
      0,
      MAX_USAGE_HISTORY,
    );
    this.persist({ ...state, recentUsage: next });
    return [...next];
  }
}