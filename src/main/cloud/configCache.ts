import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export type CloudMode = 'teacher' | 'family';

export interface QuotaBucket {
  used: number;
  limit: number;
}

export interface QuotaInfo {
  utcDate: string;
  resetsAt: string;
  books: QuotaBucket;
  secondary: QuotaBucket;
}

export type CloudConfig = Record<string, unknown>;

export interface CachedCloudConfig {
  config: CloudConfig;
  etag: string | null;
  quota: QuotaInfo | null;
  updatedAt: string;
}

export function readJsonFile<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function writeJsonFileAtomic(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    renameSync(tmp, file);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* best effort */
    }
    throw err;
  }
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export function normalizeQuota(input: unknown): QuotaInfo | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const bucket = (value: unknown): QuotaBucket => {
    const b = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    return { used: num(b.used), limit: num(b.limit) };
  };
  return {
    utcDate: typeof raw.utcDate === 'string' ? raw.utcDate : '',
    resetsAt: typeof raw.resetsAt === 'string' ? raw.resetsAt : '',
    books: bucket(raw.books),
    secondary: bucket(raw.secondary),
  };
}

function normalizeCached(input: unknown): CachedCloudConfig | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  if (!raw.config || typeof raw.config !== 'object' || Array.isArray(raw.config)) return null;
  return {
    config: raw.config as CloudConfig,
    etag: typeof raw.etag === 'string' && raw.etag ? raw.etag : null,
    quota: normalizeQuota(raw.quota),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
  };
}

export class CloudConfigCache {
  private cache: CachedCloudConfig | null = null;

  constructor(
    private readonly userDataDir: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get file(): string {
    return join(this.userDataDir, 'cloud-config.json');
  }

  load(): CachedCloudConfig | null {
    if (this.cache) return this.cache;
    this.cache = normalizeCached(readJsonFile<unknown>(this.file));
    return this.cache;
  }

  save(entry: { config?: CloudConfig; etag?: string | null; quota?: QuotaInfo | null }): CachedCloudConfig {
    const current = this.load();
    const next: CachedCloudConfig = {
      config: entry.config ?? current?.config ?? {},
      etag: entry.etag !== undefined ? entry.etag : (current?.etag ?? null),
      quota: entry.quota !== undefined ? entry.quota : (current?.quota ?? null),
      updatedAt: this.now().toISOString(),
    };
    this.cache = next;
    try {
      writeJsonFileAtomic(this.file, next);
    } catch {
      /* Disk full or read-only: keep the in-memory cache so offline reads still work. */
    }
    return next;
  }

  setQuota(quota: QuotaInfo): CachedCloudConfig {
    return this.save({ quota });
  }

  clear(): void {
    this.cache = null;
    try {
      rmSync(this.file, { force: true });
    } catch {
      /* ignore */
    }
  }
}