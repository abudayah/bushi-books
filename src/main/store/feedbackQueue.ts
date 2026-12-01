import { join } from 'node:path';
import { readJsonFile, writeJsonFileAtomic } from '../cloud/configCache';

export interface PendingFeedback {
  id: string;
  type: 'suggestion' | 'issue';
  message: string;
  screen: string;
  bookId?: string;
  bookTitle?: string;
  language: 'en' | 'ar';
  appVersion?: string;
  os?: string;
  theme?: string;
  colorMode?: string;
  screenshot?: string;
  createdAt: string;
}

const MAX_PENDING = 5;
const MAX_SCREENSHOT_BYTES = 200_000;

export function enqueueFeedback(userDataDir: string, item: PendingFeedback): void {
  const path = join(userDataDir, 'pending-feedback.json');
  const current = readJsonFile<PendingFeedback[]>(path) ?? [];
  const next = [...current, item].slice(-MAX_PENDING);
  writeJsonFileAtomic(path, next);
}

export function loadPendingFeedback(userDataDir: string): PendingFeedback[] {
  return readJsonFile<PendingFeedback[]>(join(userDataDir, 'pending-feedback.json')) ?? [];
}

export function removePendingFeedback(userDataDir: string, id: string): void {
  const path = join(userDataDir, 'pending-feedback.json');
  const current = readJsonFile<PendingFeedback[]>(path) ?? [];
  writeJsonFileAtomic(path, current.filter((item) => item.id !== id));
}

export { MAX_SCREENSHOT_BYTES };
