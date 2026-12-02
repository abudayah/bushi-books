import type { AccessState, AiCapabilities } from './access';
import {
  FEEDBACK_RATINGS,
  FEEDBACK_TAGS,
  FEEDBACK_TYPES,
  type FeedbackRating,
  type FeedbackTag,
  type FeedbackType,
} from './types';

export const RATED_STORAGE_KEY_PREFIX = 'bushi-books:rated:';
export const MAX_FEEDBACK_PAGE_INDEX = 1000;

export const RATING_FEEDBACK_TAGS: readonly FeedbackTag[] = FEEDBACK_TAGS;
export const PAGE_ISSUE_TAGS: readonly FeedbackTag[] = [
  'weird_image',
  'arabic_tashkeel',
  'voice_issue',
  'too_long',
  'too_short',
  'other',
];

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type ReaderSheetLike =
  | { kind: 'cover' }
  | { kind: 'title' }
  | { kind: 'page'; page: { index: number; image?: { file?: string | null } | null } };

export interface PageFeedbackTarget {
  targetKey: string;
  /** 0 for cover; 1-based page.index for story pages. */
  pageIndex: number;
  /** null for cover; 1-based page.index for story pages (matches library:regenerate). */
  regeneratePageIndex: number | null;
  labelKind: 'cover' | 'page';
  hasImage: boolean;
}

export interface ShouldShowRatingCardInput {
  book: { id: string; bundled?: boolean; pages?: readonly unknown[]; status?: string } | null | undefined;
  spread: number;
  totalSpreads: number;
  hasRated?: boolean;
  dismissed?: boolean;
  storage?: Pick<StorageLike, 'getItem'> | null;
}

const FEEDBACK_TAG_FALLBACK_LABELS: Record<FeedbackTag, string> = {
  great_story: 'Great story',
  weird_image: 'Weird image',
  arabic_tashkeel: 'Arabic tashkeel',
  voice_issue: 'Voice issue',
  too_long: 'Too long',
  too_short: 'Too short',
  other: 'Other issue',
};

export function isFeedbackType(value: unknown): value is FeedbackType {
  return typeof value === 'string' && (FEEDBACK_TYPES as readonly string[]).includes(value);
}

export function isFeedbackRating(value: unknown): value is FeedbackRating {
  return typeof value === 'string' && (FEEDBACK_RATINGS as readonly string[]).includes(value);
}

export function isFeedbackTag(value: unknown): value is FeedbackTag {
  return typeof value === 'string' && (FEEDBACK_TAGS as readonly string[]).includes(value);
}

export function sanitizeFeedbackRating(value: unknown): FeedbackRating | undefined {
  return isFeedbackRating(value) ? value : undefined;
}

export function sanitizeFeedbackTags(value: unknown): FeedbackTag[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<FeedbackTag>();
  for (const item of value) {
    if (isFeedbackTag(item)) seen.add(item);
  }
  return [...seen];
}

export function isValidFeedbackPageIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_FEEDBACK_PAGE_INDEX;
}

export function sanitizeFeedbackPageIndex(value: unknown): number | undefined {
  return isValidFeedbackPageIndex(value) ? value : undefined;
}

export function ratedStorageKey(bookId: string): string {
  return `${RATED_STORAGE_KEY_PREFIX}${bookId}`;
}

export function hasRatedBook(
  storage: Pick<StorageLike, 'getItem'> | null | undefined,
  bookId: string,
): boolean {
  if (!storage || !bookId) return false;
  try {
    return storage.getItem(ratedStorageKey(bookId)) === '1';
  } catch {
    return false;
  }
}

export function markBookRated(
  storage: Pick<StorageLike, 'setItem'> | null | undefined,
  bookId: string,
): boolean {
  if (!storage || !bookId) return false;
  try {
    storage.setItem(ratedStorageKey(bookId), '1');
    return true;
  } catch {
    return false;
  }
}

export function shouldShowRatingCard(input: ShouldShowRatingCardInput): boolean {
  if (!input.book || !input.book.id) return false;
  if (input.book.bundled === true) return false;
  if (Array.isArray(input.book.pages) && input.book.pages.length === 0) return false;
  if (input.book.status !== undefined && input.book.status !== 'complete') return false;
  if (input.dismissed === true || input.hasRated === true) return false;
  if (!Number.isInteger(input.totalSpreads) || input.totalSpreads <= 0) return false;
  if (input.spread !== input.totalSpreads - 1) return false;
  if (input.storage && hasRatedBook(input.storage, input.book.id)) return false;
  return true;
}

export function extractSheetTargets(
  sheet: ReaderSheetLike | null | undefined,
  coverHasImage = false,
): PageFeedbackTarget[] {
  if (!sheet || sheet.kind === 'title') return [];
  if (sheet.kind === 'cover') {
    return [
      {
        targetKey: 'cover',
        pageIndex: 0,
        regeneratePageIndex: null,
        labelKind: 'cover',
        hasImage: coverHasImage,
      },
    ];
  }
  if (!Number.isInteger(sheet.page?.index) || sheet.page.index < 1) return [];
  return [
    {
      targetKey: `page:${sheet.page.index}`,
      pageIndex: sheet.page.index,
      regeneratePageIndex: sheet.page.index,
      labelKind: 'page',
      hasImage: Boolean(sheet.page.image?.file),
    },
  ];
}

export function extractSpreadTargets(
  sheets: ReadonlyArray<ReaderSheetLike | null | undefined>,
  coverHasImage = false,
): PageFeedbackTarget[] {
  const seen = new Set<string>();
  const targets: PageFeedbackTarget[] = [];
  for (const sheet of sheets) {
    for (const target of extractSheetTargets(sheet, coverHasImage)) {
      if (seen.has(target.targetKey)) continue;
      seen.add(target.targetKey);
      targets.push(target);
    }
  }
  return targets;
}

export function canRegeneratePageArt(
  accessState: AccessState,
  capabilities: Pick<AiCapabilities, 'canRegenerateImages'> | null | undefined,
): boolean {
  return accessState === 'activated' && capabilities?.canRegenerateImages === true;
}

export function buildIssueFeedbackMessage(params: {
  note?: string;
  pageIndex?: number;
  tags?: ReadonlyArray<FeedbackTag>;
  tagLabel?: string;
  locationLabel?: string;
}): string {
  const trimmed = typeof params.note === 'string' ? params.note.trim().slice(0, 2000) : '';
  if (trimmed) return trimmed;

  const cleanTags = sanitizeFeedbackTags(params.tags ?? []);
  const location =
    typeof params.locationLabel === 'string' && params.locationLabel.trim()
      ? params.locationLabel.trim()
      : params.pageIndex === 0
        ? 'Cover'
        : isValidFeedbackPageIndex(params.pageIndex)
          ? `Page ${params.pageIndex}`
          : '';
  const tagSummary =
    typeof params.tagLabel === 'string' && params.tagLabel.trim()
      ? params.tagLabel.trim()
      : cleanTags.map((tag) => FEEDBACK_TAG_FALLBACK_LABELS[tag]).join(', ');

  if (location && tagSummary) return `${location}: ${tagSummary}`.slice(0, 2000);
  if (location) return `${location}: Issue reported`.slice(0, 2000);
  if (tagSummary) return tagSummary.slice(0, 2000);
  return 'Issue reported';
}
