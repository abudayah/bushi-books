import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

function tryParseJson<T>(file: string): { ok: true; value: T } | { ok: false } {
  try {
    if (!existsSync(file)) return { ok: false };
    const raw = readFileSync(file, 'utf8');
    if (!raw.trim()) return { ok: false };
    return { ok: true, value: JSON.parse(raw) as T };
  } catch {
    return { ok: false };
  }
}

export function readJson<T>(file: string, fallback: T): T {
  const primary = tryParseJson<T>(file);
  if (primary.ok) return primary.value;
  const bak = tryParseJson<T>(`${file}.bak`);
  if (bak.ok) return bak.value;
  return fallback;
}

export function friendlyDiskError(error: unknown): Error {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'ENOSPC') {
    return new Error('Your disk is full. Free up some space and try again.');
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** Write via temp file + rename, keeping a .bak of the last good file and surfacing ENOSPC cleanly. */
export function writeJson(file: string, value: unknown): void {
  ensureDir(dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    if (existsSync(file) && tryParseJson(file).ok) {
      try {
        copyFileSync(file, `${file}.bak`);
      } catch {
        /* Best-effort .bak; never block the primary write unless disk is full. */
      }
    }
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    renameSync(tmp, file);
  } catch (error) {
    try {
      if (existsSync(tmp)) rmSync(tmp, { force: true });
    } catch {
      /* ignore cleanup error */
    }
    throw friendlyDiskError(error);
  }
}

/** Reject anything that could escape a storage root rather than silently rewriting it. */
export function safeSegment(value: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(value) || value === '.' || value === '..') {
    throw new Error('Invalid path segment.');
  }
  return value;
}

export function newId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}