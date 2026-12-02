/**
 * Splits pending page-array positions into the first reading spread and the remaining art queue.
 * BookPage.index is 1-based; the first spread contains page indices 1 and 2.
 */
export function partitionFirstSpreadIllustrations(
  pages: readonly { index: number }[],
  pendingPositions: readonly number[],
): { firstSpread: number[]; remaining: number[] } {
  const firstSpread: number[] = [];
  const remaining: number[] = [];
  for (const position of pendingPositions) {
    const page = pages[position];
    if (page && page.index <= 2) firstSpread.push(position);
    else remaining.push(position);
  }
  return { firstSpread, remaining };
}
