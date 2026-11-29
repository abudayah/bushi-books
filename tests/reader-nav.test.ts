import { describe, expect, it } from 'vitest';
import {
  formatSheetLocation,
  formatSpreadLocation,
  keyTurnDelta,
  navDelta,
  readerNav,
  spreadNav,
  spreadSheetIndices,
} from '../src/shared/readerNav';

describe('full-screen page navigation', () => {
  it('LTR: left goes back, right advances', () => {
    const nav = readerNav(2, 6, false);
    expect(nav.left.action).toBe('previous');
    expect(nav.right.action).toBe('next');
    expect(nav.left.disabled).toBe(false);
    expect(nav.right.disabled).toBe(false);
  });

  it('LTR: previous is disabled on the first sheet, next on the last', () => {
    expect(readerNav(0, 6, false).left.disabled).toBe(true);
    expect(readerNav(0, 6, false).right.disabled).toBe(false);
    expect(readerNav(5, 6, false).right.disabled).toBe(true);
    expect(readerNav(5, 6, false).left.disabled).toBe(false);
  });

  it('RTL: left advances and right goes back', () => {
    const nav = readerNav(2, 6, true);
    expect(nav.left.action).toBe('next');
    expect(nav.right.action).toBe('previous');
  });

  it('RTL: the left (next) button is disabled on the last sheet, not the first', () => {
    const first = readerNav(0, 6, true);
    expect(first.left.disabled).toBe(false);
    expect(first.right.disabled).toBe(true);
    const last = readerNav(5, 6, true);
    expect(last.left.disabled).toBe(true);
    expect(last.right.disabled).toBe(false);
  });

  it('disables both sides when there is only one sheet', () => {
    for (const rtl of [false, true]) {
      const nav = readerNav(0, 1, rtl);
      expect(nav.left.disabled).toBe(true);
      expect(nav.right.disabled).toBe(true);
    }
  });

  it('maps actions to page deltas', () => {
    expect(navDelta('next')).toBe(1);
    expect(navDelta('previous')).toBe(-1);
  });

  it('flips ArrowLeft and ArrowRight deltas for RTL books', () => {
    expect(keyTurnDelta('ArrowRight', false)).toBe(1);
    expect(keyTurnDelta('ArrowLeft', false)).toBe(-1);
    expect(keyTurnDelta('ArrowRight', true)).toBe(-1);
    expect(keyTurnDelta('ArrowLeft', true)).toBe(1);
    expect(keyTurnDelta('Enter', true)).toBeNull();
  });
});

describe('spread navigation and RTL geometry', () => {
  it('swaps left and right sheet indices in RTL spreads', () => {
    expect(spreadSheetIndices(0, false)).toEqual({ left: 0, right: 1 });
    expect(spreadSheetIndices(0, true)).toEqual({ left: 1, right: 0 });
    expect(spreadSheetIndices(2, true)).toEqual({ left: 5, right: 4 });
  });

  it('disables both spread buttons while a page flip is in flight', () => {
    const nav = spreadNav(1, 5, true, true);
    expect(nav.left.disabled).toBe(true);
    expect(nav.right.disabled).toBe(true);
    expect(nav.left.action).toBe('next');
    expect(nav.right.action).toBe('previous');
  });
});

describe('unified page numbering', () => {
  const labels = {
    cover: 'Cover',
    title: 'Title page',
    pageOfTotal: (current: number, total: number) => `Page ${current} of ${total}`,
    pagesRangeOfTotal: (start: number, end: number, total: number) => `Page ${start}–${end} of ${total}`,
  };

  it('treats cover and title page as unnumbered and matches printed story page numbers', () => {
    expect(formatSheetLocation({ kind: 'cover' }, 9, labels)).toBe('Cover');
    expect(formatSheetLocation({ kind: 'title' }, 9, labels)).toBe('Title page');
    expect(formatSheetLocation({ kind: 'page', pageIndex: 1 }, 9, labels)).toBe('Page 1 of 9');
    expect(formatSheetLocation(null, 9, labels)).toBe('');
  });

  it('formats spread locations consistently for cover spread, full spread, and trailing single page', () => {
    expect(formatSpreadLocation([{ kind: 'cover' }, { kind: 'title' }], 9, labels)).toBe('Cover · Title page');
    expect(
      formatSpreadLocation(
        [
          { kind: 'page', pageIndex: 1 },
          { kind: 'page', pageIndex: 2 },
        ],
        9,
        labels,
      ),
    ).toBe('Page 1–2 of 9');
    expect(formatSpreadLocation([{ kind: 'page', pageIndex: 9 }], 9, labels)).toBe('Page 9 of 9');
  });
});