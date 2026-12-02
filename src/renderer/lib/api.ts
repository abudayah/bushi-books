import { assetUrl, type BushiApi } from '../../shared/ipc';
import type { BookImage, BookSummary, CloudStatus } from '../../shared/types';

export type RendererApi = BushiApi & {
  onCloudStatus(listener: (status: CloudStatus) => void): () => void;
};

export const api: RendererApi = window.bushi;

export function imageUrl(
  bookId: string,
  image: BookImage | null | undefined,
  version?: string | number | null,
): string | null {
  if (!image?.file) return null;
  return assetUrl(bookId, image.file, version);
}

export function summaryCoverUrl(summary: BookSummary): string | null {
  return summary.coverFile ? assetUrl(summary.id, summary.coverFile) : null;
}

export function summaryCoverThumbUrl(summary: BookSummary): string | null {
  const thumb = (summary as BookSummary & { coverThumbFile?: string | null }).coverThumbFile;
  return thumb ? assetUrl(summary.id, thumb) : null;
}

export function formatNumber(value: number, lang: 'en' | 'ar' = 'en'): string {
  return new Intl.NumberFormat(lang === 'ar' ? 'ar-u-nu-arab' : 'en-US', { useGrouping: false }).format(value);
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