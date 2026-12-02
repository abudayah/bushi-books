import { describe, expect, it } from 'vitest';
import { normalizeVisualBudget, type VisualBudgetPage } from '../src/shared/creative';
import { isValidSinglePassStoryPlan, singlePassStoryMessages, validateAndNormalizeSinglePassPlan } from '../src/main/ai/prompts';
import type { GenerateRequest } from '../src/shared/types';

const request: GenerateRequest = {
  profileId: 'p1', title: 'The Lantern', idea: 'A child follows a kind light home.',
  format: 'chapter', genre: 'adventure', language: 'en', pageCount: 10, age: 8,
};

describe('single-pass planner', () => {
  it('builds one structured prompt with age-adaptive visual budgets', () => {
    const messages = singlePassStoryMessages(request, 'Bushi', { skills: '', steering: [] }, false);
    expect(messages).toHaveLength(2);
    expect(messages[1].content).toContain('ONE planning pass');
    expect(messages[1].content).toContain('Tier 5-8');
    expect(messages[1].content).toContain('generated-full');
    expect(messages[1].content).toContain('generated-spot');
    expect(messages[1].content).toContain('visual.prompt');
  });

  it('caps 5-8 generated-full images and prevents forward reuse', () => {
    const pages: VisualBudgetPage[] = Array.from({ length: 10 }, (_, i) => ({
      title: 'Page ' + (i + 1), text: 'Adventure.',
      visual: { kind: 'generated-full', prompt: 'English scene' },
    }));
    const normalized = normalizeVisualBudget(pages, 8);
    expect(normalized.filter((p) => p.visual?.kind === 'generated-full')).toHaveLength(6);
    normalized.forEach((p, i) => {
      if (p.visual?.kind === 'reuse-scene') expect(p.visual.sourcePageIndex).toBeLessThanOrEqual(i);
    });
  });

  it('caps 9+ total generated images', () => {
    const pages = Array.from({ length: 10 }, (_, i) => ({
      title: 'Page ' + (i + 1), text: 'Rich prose.',
      visual: { kind: i === 0 ? 'generated-full' : 'generated-spot', prompt: 'English scene' },
    }));
    const normalized = normalizeVisualBudget(pages, 10);
    const generated = normalized.filter((p) => p.visual.kind === 'generated-full' || p.visual.kind === 'generated-spot');
    expect(generated.length).toBeLessThanOrEqual(3);
  });

  it('rejects incomplete planner output', () => {
    expect(isValidSinglePassStoryPlan({ pages: [{ title: 'Only one', text: 'x', visual: { kind: 'ambient' } }] }, 2)).toBe(false);
    expect(() => validateAndNormalizeSinglePassPlan({ pages: [] }, request)).toThrow(/expected 10 complete pages/);
  });
});
