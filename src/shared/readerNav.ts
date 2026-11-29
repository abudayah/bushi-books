export type NavAction = 'next' | 'previous';

export interface NavSide {
  action: NavAction;
  disabled: boolean;
}

export interface ReaderNav {
  left: NavSide;
  right: NavSide;
}

/** Arabic books turn leftwards, so the left button advances and the right one goes back. */
export function readerNav(index: number, total: number, rtl: boolean): ReaderNav {
  const next: NavSide = { action: 'next', disabled: index >= total - 1 };
  const previous: NavSide = { action: 'previous', disabled: index <= 0 };
  return rtl ? { left: next, right: previous } : { left: previous, right: next };
}

export function navDelta(action: NavAction): number {
  return action === 'next' ? 1 : -1;
}

/** Physical arrow-key delta: in RTL books ArrowLeft advances (+1) and ArrowRight goes back (-1). */
export function keyTurnDelta(key: string, rtl: boolean): number | null {
  if (key === 'ArrowRight') return rtl ? -1 : 1;
  if (key === 'ArrowLeft') return rtl ? 1 : -1;
  return null;
}

/** Physical left/right navigation state for a two-page spread. */
export function spreadNav(spread: number, totalSpreads: number, rtl: boolean, flipping = false): ReaderNav {
  const nav = readerNav(spread, totalSpreads, rtl);
  if (!flipping) return nav;
  return {
    left: { ...nav.left, disabled: true },
    right: { ...nav.right, disabled: true },
  };
}

/** Sheet indices for the physical left and right leaves of a spread. */
export function spreadSheetIndices(spread: number, rtl: boolean): { left: number; right: number } {
  return rtl ? { left: 2 * spread + 1, right: 2 * spread } : { left: 2 * spread, right: 2 * spread + 1 };
}

export type SheetRef =
  | { kind: 'cover' }
  | { kind: 'title' }
  | { kind: 'page'; pageIndex: number };

export interface SheetLocationLabels {
  cover: string;
  title: string;
  pageOfTotal: (current: number, total: number) => string;
  pagesRangeOfTotal?: (start: number, end: number, total: number) => string;
}

/** Unified human-readable location for a single sheet (cover and title are unnumbered). */
export function formatSheetLocation(
  sheet: SheetRef | null,
  totalStoryPages: number,
  labels: SheetLocationLabels,
): string {
  if (!sheet) return '';
  if (sheet.kind === 'cover') return labels.cover;
  if (sheet.kind === 'title') return labels.title;
  return labels.pageOfTotal(sheet.pageIndex, totalStoryPages);
}

/** Unified human-readable location for a two-page spread. */
export function formatSpreadLocation(
  sheetsInSpread: SheetRef[],
  totalStoryPages: number,
  labels: SheetLocationLabels,
): string {
  const pages = sheetsInSpread
    .filter((s): s is Extract<SheetRef, { kind: 'page' }> => s.kind === 'page')
    .sort((a, b) => a.pageIndex - b.pageIndex);

  if (pages.length === 1) {
    return labels.pageOfTotal(pages[0].pageIndex, totalStoryPages);
  }
  if (pages.length >= 2) {
    const first = pages[0].pageIndex;
    const last = pages[pages.length - 1].pageIndex;
    if (labels.pagesRangeOfTotal) {
      return labels.pagesRangeOfTotal(first, last, totalStoryPages);
    }
    return labels.pageOfTotal(first, totalStoryPages);
  }
  const parts: string[] = [];
  if (sheetsInSpread.some((s) => s.kind === 'cover')) parts.push(labels.cover);
  if (sheetsInSpread.some((s) => s.kind === 'title')) parts.push(labels.title);
  return parts.join(' · ');
}