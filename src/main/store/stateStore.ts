import { join } from 'node:path';
import type { DailyUsage } from '../../shared/types';
import { readJson, writeJson } from './json';

interface State {
  activeProfileId: string | null;
  usage: { day: string; count: number };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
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
    this.cache = {
      activeProfileId: typeof stored?.activeProfileId === 'string' ? stored.activeProfileId : null,
      usage:
        stored?.usage && typeof stored.usage.day === 'string'
          ? { day: stored.usage.day, count: Math.max(0, Math.floor(Number(stored.usage.count) || 0)) }
          : { day: today(), count: 0 },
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
}