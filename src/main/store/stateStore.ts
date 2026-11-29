import { join } from 'node:path';
import type { BookGenerationUsage, DailyUsage } from '../../shared/types';
import { readJson, writeJson } from './json';

const MAX_USAGE_HISTORY = 20;

interface State {
  activeProfileId: string | null;
  usage: { day: string; count: number };
  recentUsage: BookGenerationUsage[];
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeUsageEntry(raw: unknown): BookGenerationUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Partial<BookGenerationUsage>;
  if (typeof entry.bookId !== 'string' || !entry.bookId) return null;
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
    const recentUsage = Array.isArray(stored?.recentUsage)
      ? stored.recentUsage.map(normalizeUsageEntry).filter((entry): entry is BookGenerationUsage => entry !== null).slice(0, MAX_USAGE_HISTORY)
      : [];
    this.cache = {
      activeProfileId: typeof stored?.activeProfileId === 'string' ? stored.activeProfileId : null,
      usage:
        stored?.usage && typeof stored.usage.day === 'string'
          ? { day: stored.usage.day, count: Math.max(0, Math.floor(Number(stored.usage.count) || 0)) }
          : { day: today(), count: 0 },
      recentUsage,
    };
    return this.cache;
  }

  private persist(state: State): void {
    this.cache = state;
    writeJson(this.file, state);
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