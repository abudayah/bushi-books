import { describe, expect, it } from 'vitest';
import { partitionFirstSpreadIllustrations } from '../src/shared/progressiveGeneration';

describe('partitionFirstSpreadIllustrations', () => {
  const pages = [1, 2, 3, 4, 5].map((index) => ({ index }));

  it('prioritizes generated art on the first two reading pages and preserves queue order', () => {
    expect(partitionFirstSpreadIllustrations(pages, [4, 0, 3, 1, 2])).toEqual({
      firstSpread: [0, 1],
      remaining: [4, 3, 2],
    });
  });

  it('keeps an empty first spread valid when illustration frequency is cover-only', () => {
    expect(partitionFirstSpreadIllustrations(pages, [])).toEqual({
      firstSpread: [],
      remaining: [],
    });
  });

  it('treats page-array positions as zero-based and BookPage.index as one-based', () => {
    expect(partitionFirstSpreadIllustrations([{ index: 3 }, { index: 1 }, { index: 2 }], [0, 1, 2])).toEqual({
      firstSpread: [1, 2],
      remaining: [0],
    });
  });
});
