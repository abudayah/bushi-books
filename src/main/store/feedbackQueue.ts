import { join } from 'node:path';
import {
  isFeedbackType,
  sanitizeFeedbackPageIndex,
  sanitizeFeedbackRating,
  sanitizeFeedbackTags,
} from '../../shared/readerFeedback';
import type { FeedbackRating, FeedbackTag, FeedbackType, UiLanguage } from '../../shared/types';
import { readJsonFile, writeJsonFileAtomic } from '../cloud/configCache';

export interface PendingFeedback {
  id: string;
  type: FeedbackType;
  message: string;
  rating?: FeedbackRating;
  tags?: FeedbackTag[];
  pageIndex?: number;
  screen: string;
  bookId?: string;
  bookTitle?: string;
  language: UiLanguage;
  appVersion?: string;
  os?: string;
  theme?: string;
  colorMode?: string;
  screenshot?: string;
  createdAt: string;
}

const MAX_PENDING = 5;
const MAX_SCREENSHOT_BYTES = 200_000;

function optionalString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

export function normalizePendingFeedbackEntry(raw: unknown): PendingFeedback | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = optionalString(r.id, 128);
  if (!id) return null;

  const message = typeof r.message === 'string' ? r.message.trim().slice(0, 2000) : '';
  const rating = sanitizeFeedbackRating(r.rating);
  let type: FeedbackType = isFeedbackType(r.type)
    ? r.type
    : rating && !message
      ? 'rating'
      : 'issue';

  if (type === 'rating' && !rating) {
    if (message) type = 'issue';
    else return null;
  }
  if (type !== 'rating' && !message) {
    return null;
  }

  const tags = sanitizeFeedbackTags(r.tags);
  const pageIndex = sanitizeFeedbackPageIndex(r.pageIndex);
  const screen = optionalString(r.screen, 64) ?? 'unknown';
  const language: UiLanguage = r.language === 'ar' ? 'ar' : 'en';
  const createdAt =
    typeof r.createdAt === 'string' && r.createdAt.trim()
      ? r.createdAt.trim()
      : new Date(0).toISOString();

  const bookId = optionalString(r.bookId, 128);
  const bookTitle = optionalString(r.bookTitle, 200);
  const appVersion = optionalString(r.appVersion, 64);
  const os = optionalString(r.os, 64);
  const theme = optionalString(r.theme, 64);
  const colorMode = optionalString(r.colorMode, 64);
  const screenshot =
    typeof r.screenshot === 'string' && r.screenshot.length > 0 ? r.screenshot : undefined;

  return {
    id,
    type,
    message,
    ...(rating ? { rating } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(pageIndex !== undefined ? { pageIndex } : {}),
    screen,
    ...(bookId ? { bookId } : {}),
    ...(bookTitle ? { bookTitle } : {}),
    language,
    ...(appVersion ? { appVersion } : {}),
    ...(os ? { os } : {}),
    ...(theme ? { theme } : {}),
    ...(colorMode ? { colorMode } : {}),
    ...(screenshot ? { screenshot } : {}),
    createdAt,
  };
}

export function loadPendingFeedback(userDataDir: string): PendingFeedback[] {
  const raw = readJsonFile<unknown>(join(userDataDir, 'pending-feedback.json'));
  if (!Array.isArray(raw)) return [];
  return raw
    .map(normalizePendingFeedbackEntry)
    .filter((item): item is PendingFeedback => item !== null)
    .slice(-MAX_PENDING);
}

export function enqueueFeedback(userDataDir: string, item: PendingFeedback): void {
  const normalized = normalizePendingFeedbackEntry(item);
  if (!normalized) return;
  const path = join(userDataDir, 'pending-feedback.json');
  const current = loadPendingFeedback(userDataDir);
  const next = [...current, normalized].slice(-MAX_PENDING);
  writeJsonFileAtomic(path, next);
}

export function removePendingFeedback(userDataDir: string, id: string): void {
  const path = join(userDataDir, 'pending-feedback.json');
  const current = loadPendingFeedback(userDataDir);
  writeJsonFileAtomic(
    path,
    current.filter((item) => item.id !== id),
  );
}

export { MAX_SCREENSHOT_BYTES };
