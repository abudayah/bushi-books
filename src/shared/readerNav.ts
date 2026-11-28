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