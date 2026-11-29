import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { scrubSecrets } from '../../shared/scrub';
import type { DiagnosticEntry, DiagnosticsReport, TokenUsage } from '../../shared/types';
import { errorDiagnosticDetail, findHttpStatus } from '../ai/http';
import type { ConfigStore } from './configStore';
import { ensureDir, newId, readJson, writeJson } from './json';

const MAX_PERSISTED = 200;
const MAX_VERBOSE = 400;
const MAX_DETAIL = 600;
const MAX_MESSAGE = 300;
const MAX_LOG_BYTES = 1024 * 1024;
const MAX_LOG_FILES = 3;

/** Same formula the usage cards use, so the export and the UI never disagree. */
export function cachedPercent(usage: TokenUsage): number | null {
  if (!usage.inputTokens) return null;
  return Math.min(100, Math.round((usage.cachedTokens / usage.inputTokens) * 100));
}

function normalizeUsage(raw: unknown): TokenUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const usage = raw as Partial<TokenUsage>;
  const count = (value: unknown): number => Math.max(0, Math.floor(Number(value) || 0));
  const normalized: TokenUsage = {
    inputTokens: count(usage.inputTokens),
    outputTokens: count(usage.outputTokens),
    cachedTokens: count(usage.cachedTokens),
    ...(typeof usage.thinkingTokens === 'number' ? { thinkingTokens: count(usage.thinkingTokens) } : {}),
  };
  return normalized.inputTokens || normalized.outputTokens || normalized.cachedTokens ? normalized : undefined;
}

function normalizeEntry(raw: unknown): DiagnosticEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Partial<DiagnosticEntry>;
  if (typeof entry.at !== 'string' || typeof entry.source !== 'string' || typeof entry.message !== 'string') {
    return null;
  }
  const level = entry.level === 'error' || entry.level === 'warn' ? entry.level : null;
  if (!level) return null;
  return {
    id: typeof entry.id === 'string' ? entry.id : newId('diag'),
    at: entry.at,
    level,
    source: entry.source.slice(0, 80),
    message: entry.message.slice(0, MAX_MESSAGE),
    ...(typeof entry.detail === 'string' ? { detail: entry.detail.slice(0, MAX_DETAIL) } : {}),
    ...(typeof entry.status === 'number' ? { status: entry.status } : {}),
    ...(typeof entry.model === 'string' ? { model: entry.model } : {}),
    ...(typeof entry.durationMs === 'number' ? { durationMs: entry.durationMs } : {}),
    ...(normalizeUsage(entry.usage) ? { usage: normalizeUsage(entry.usage) } : {}),
    ...(typeof entry.imageCount === 'number' ? { imageCount: Math.max(0, Math.floor(entry.imageCount)) } : {}),
  };
}

function usageLine(entry: DiagnosticEntry): string {
  if (!entry.usage && entry.imageCount === undefined) return '';
  const parts: string[] = [];
  if (entry.usage) {
    const pct = cachedPercent(entry.usage);
    parts.push(
      `tokens in=${entry.usage.inputTokens} out=${entry.usage.outputTokens} cached=${entry.usage.cachedTokens}${pct !== null ? ` (${pct}%)` : ''}`,
    );
    if (entry.usage.thinkingTokens) parts.push(`thinking=${entry.usage.thinkingTokens}`);
  }
  if (entry.imageCount !== undefined) parts.push(`images=${entry.imageCount}`);
  return `    ${parts.join(' ')}`;
}

/**
 * Errors and silent fallbacks are persisted so they survive a restart; verbose debug-mode
 * detail stays in memory so normal use never writes to disk on every AI call.
 */
export class DiagnosticsStore {
  private persisted: DiagnosticEntry[] | null = null;
  private verbose: DiagnosticEntry[] = [];
  private readonly logsDir: string;

  constructor(
    private readonly root: string,
    private readonly config: ConfigStore,
    logsDir?: string,
  ) {
    this.logsDir = logsDir ?? join(root, 'logs');
  }

  get file(): string {
    return join(this.root, 'diagnostics', 'errors.json');
  }

  get logFile(): string {
    return join(this.logsDir, 'bushi.log');
  }

  private rotateLogsIfNeeded(): void {
    try {
      if (!existsSync(this.logFile)) return;
      if (statSync(this.logFile).size < MAX_LOG_BYTES) return;
      for (let i = MAX_LOG_FILES - 1; i >= 1; i -= 1) {
        const src = i === 1 ? this.logFile : join(this.logsDir, `bushi.${i - 1}.log`);
        const dst = join(this.logsDir, `bushi.${i}.log`);
        if (existsSync(dst)) rmSync(dst, { force: true });
        if (existsSync(src)) renameSync(src, dst);
      }
    } catch {
      /* Logging must never crash the app. */
    }
  }

  private writeLogLine(entry: DiagnosticEntry): void {
    try {
      ensureDir(this.logsDir);
      this.rotateLogsIfNeeded();
      const status = entry.status !== undefined ? ` (HTTP ${entry.status})` : '';
      const model = entry.model ? ` | ${entry.model}` : '';
      const duration = entry.durationMs !== undefined ? ` | ${entry.durationMs}ms` : '';
      const line = `[${entry.at}] ${entry.level.toUpperCase()} ${entry.source}${status}${model}${duration} — ${this.scrub(entry.message)}\n`;
      appendFileSync(this.logFile, line, 'utf8');
    } catch {
      /* Best-effort rotating log. */
    }
  }

  readLogTail(maxLines = 100): string[] {
    try {
      if (!existsSync(this.logFile)) return [];
      const lines = readFileSync(this.logFile, 'utf8')
        .split('\n')
        .filter(Boolean);
      return lines.slice(-maxLines).map((line) => this.scrub(line));
    } catch {
      return [];
    }
  }

  private load(): DiagnosticEntry[] {
    if (this.persisted) return this.persisted;
    const stored = readJson<{ entries?: unknown[] } | null>(this.file, null);
    this.persisted = Array.isArray(stored?.entries)
      ? stored.entries.map(normalizeEntry).filter((entry): entry is DiagnosticEntry => entry !== null).slice(0, MAX_PERSISTED)
      : [];
    return this.persisted;
  }

  private scrub(text: string): string {
    return scrubSecrets(text, this.config.load().api);
  }

  private append(entry: Omit<DiagnosticEntry, 'id' | 'at' | 'level'>, level: 'error' | 'warn'): DiagnosticEntry {
    const record: DiagnosticEntry = {
      ...entry,
      level,
      message: this.scrub(entry.message).slice(0, MAX_MESSAGE),
      ...(entry.detail ? { detail: this.scrub(entry.detail).slice(0, MAX_DETAIL) } : {}),
      id: newId('diag'),
      at: new Date().toISOString(),
    };
    this.persisted = [record, ...this.load()].slice(0, MAX_PERSISTED);
    ensureDir(join(this.root, 'diagnostics'));
    writeJson(this.file, { entries: this.persisted });
    this.writeLogLine(record);
    return record;
  }

  recordError(
    source: string,
    error: unknown,
    meta?: { durationMs?: number; model?: string | null },
  ): DiagnosticEntry {
    const message = error instanceof Error ? error.message : String(error);
    const detail = errorDiagnosticDetail(error);
    const status = findHttpStatus(error);
    return this.append(
      {
        source,
        message,
        ...(detail ? { detail } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(meta?.durationMs !== undefined ? { durationMs: meta.durationMs } : {}),
        ...(typeof meta?.model === 'string' ? { model: meta.model } : {}),
      },
      'error',
    );
  }

  recordWarning(
    source: string,
    message: string,
    detail?: string,
    meta?: { durationMs?: number; model?: string | null },
  ): DiagnosticEntry {
    return this.append(
      {
        source,
        message,
        ...(detail ? { detail } : {}),
        ...(meta?.durationMs !== undefined ? { durationMs: meta.durationMs } : {}),
        ...(typeof meta?.model === 'string' ? { model: meta.model } : {}),
      },
      'warn',
    );
  }

  recordDebug(entry: Omit<DiagnosticEntry, 'id' | 'at' | 'level'>): void {
    if (this.config.load().debugMode !== true) return;
    const record: DiagnosticEntry = {
      ...entry,
      level: 'debug' as const,
      message: this.scrub(entry.message).slice(0, MAX_MESSAGE),
      ...(entry.detail ? { detail: this.scrub(entry.detail).slice(0, MAX_DETAIL) } : {}),
      id: newId('diag'),
      at: new Date().toISOString(),
    };
    this.verbose = [record, ...this.verbose].slice(0, MAX_VERBOSE);
    this.writeLogLine(record);
  }

  /** Newest first, merging persisted issues with any in-memory debug detail. */
  entries(): DiagnosticEntry[] {
    return [...this.verbose, ...this.load()].sort((a, b) => b.at.localeCompare(a.at));
  }

  issueCount(): number {
    return this.load().length;
  }

  clear(): void {
    this.persisted = [];
    this.verbose = [];
    ensureDir(join(this.root, 'diagnostics'));
    writeJson(this.file, { entries: [] });
  }

  report(): DiagnosticsReport {
    const entries = this.entries();
    const text = entries
      .map((entry) =>
        [
          `[${entry.at}] ${entry.level.toUpperCase()} ${entry.source}${entry.status !== undefined ? ` (HTTP ${entry.status})` : ''}${entry.model ? ` | ${entry.model}` : ''}${entry.durationMs !== undefined ? ` | ${entry.durationMs}ms` : ''}`,
          `    ${entry.message}`,
          usageLine(entry),
          entry.detail ? `    ${entry.detail.replace(/\n/g, '\n    ')}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .join('\n');
    return { text, count: this.issueCount(), lastAt: entries[0]?.at ?? null };
  }

  exportPayload(meta: { appVersion: string; platform: string }): Record<string, unknown> {
    return {
      app: 'Bushi Books',
      appVersion: meta.appVersion,
      platform: meta.platform,
      debugMode: this.config.load().debugMode === true,
      exportedAt: new Date().toISOString(),
      logsDir: this.logsDir,
      logTail: this.readLogTail(),
      entries: this.entries().map((entry) => ({
        ...entry,
        ...(entry.usage ? { cachedPercent: cachedPercent(entry.usage) } : {}),
      })),
    };
  }
}