import { describe, expect, it } from 'vitest';
import { navDelta, readerNav } from '../src/shared/readerNav';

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
});