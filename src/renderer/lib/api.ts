import { assetUrl, type BushiApi } from '../../shared/ipc';
import type { BookImage, BookSummary } from '../../shared/types';

export const api: BushiApi = window.bushi;

export function imageUrl(bookId: string, image: BookImage | null | undefined): string | null {
  if (!image?.file) return null;
  return assetUrl(bookId, image.file);
}

export function summaryCoverUrl(summary: BookSummary): string | null {
  return summary.coverFile ? assetUrl(summary.id, summary.coverFile) : null;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function formatDate(iso: string, lang: 'en' | 'ar' = 'en'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(lang === 'ar' ? 'ar-SA' : undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}