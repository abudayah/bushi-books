import { describe, expect, it } from 'vitest';
import { MODEL_CATALOG, SMART_ROUTING } from '../src/shared/catalog';
import { planRoutes, resolveRoute, runWithFallback } from '../src/shared/routing';
import type { ModelEntry } from '../src/shared/types';

describe('model catalog', () => {
  it('ships every model listed in the spec', () => {
    const ids = MODEL_CATALOG.map((m) => m.id);
    const required = [
      'qwen4-max', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.7-plus', 'qwen3.7-max', 'qwen3.6-flash', 'auto',
      'deepseek-v4.1-flash-1017', 'deepseek-v4.1-flash', 'deepseek-v4-pro-0813', 'deepseek-v4-pro',
      'deepseek-v4-flash-0731', 'glm-5.3', 'glm-5.2',
      'qwen-image-3.0-pro', 'wan2.7-image-pro', 'wan2.7-image',
      'qwen-audio-3.0-tts-plus', 'qwen-audio-3.0-asr-flash', 'qwen-audio-3.0-realtime-plus',
      'wan3.0-video', 'happyhorse-1.1-r2v', 'happyhorse-1.1-t2v', 'happyhorse-1.1-i2v',
    ];
    for (const id of required) expect(ids).toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('matches the spec default routing chains', () => {
    expect(SMART_ROUTING.outline).toEqual(['qwen3.8-flash', 'qwen4-max']);
    expect(SMART_ROUTING.story).toEqual(['qwen4-max', 'qwen3.8-max', 'auto']);
    expect(SMART_ROUTING.cover).toEqual(['wan2.7-image-pro', 'qwen-image-3.0-pro']);
    expect(SMART_ROUTING.page).toEqual(['wan2.7-image', 'wan2.7-image-pro', 'qwen-image-3.0-pro']);
  });
});

describe('resolveRoute', () => {
  it('keeps the configured order for every task', () => {
    const routes = planRoutes();
    expect(routes.outline.slice(0, 2)).toEqual(['qwen3.8-flash', 'qwen4-max']);
    expect(routes.cover.slice(0, 2)).toEqual(['wan2.7-image-pro', 'qwen-image-3.0-pro']);
  });

  it('never routes a text task to an image model', () => {
    const routes = planRoutes();
    const imageIds = MODEL_CATALOG.filter((m) => m.kind === 'image').map((m) => m.id);
    for (const id of routes.story) expect(imageIds).not.toContain(id);
    for (const id of routes.page) expect(imageIds).toContain(id);
  });

  it('skips a disabled default and promotes the next fallback', () => {
    const catalog: ModelEntry[] = MODEL_CATALOG.map((m) =>
      m.id === 'qwen4-max' ? { ...m, enabled: false } : m,
    );
    expect(resolveRoute('story', catalog)[0]).toBe('qwen3.8-max');
  });

  it('falls back to any other enabled model of the right kind when the chain is gone', () => {
    const catalog: ModelEntry[] = MODEL_CATALOG.map((m) =>
      m.id === 'wan2.7-image-pro' || m.id === 'qwen-image-3.0-pro' ? { ...m, enabled: false } : m,
    );
    expect(resolveRoute('cover', catalog)).toEqual(['wan2.7-image']);
  });

  it('returns an empty route when nothing usable is enabled', () => {
    const catalog = MODEL_CATALOG.map((m) => ({ ...m, enabled: false }));
    expect(resolveRoute('cover', catalog)).toEqual([]);
  });

  it('ignores routing entries that are not in the catalog', () => {
    const routing = { ...SMART_ROUTING, cover: ['not-a-real-model', 'wan2.7-image'] };
    expect(resolveRoute('cover', MODEL_CATALOG, routing)[0]).toBe('wan2.7-image');
  });
});

describe('runWithFallback', () => {
  it('returns the first model that succeeds', async () => {
    const tried: string[] = [];
    const result = await runWithFallback(['a', 'b', 'c'], async (model) => {
      tried.push(model);
      if (model === 'a') throw new Error('nope');
      return `ok:${model}`;
    });
    expect(result.value).toBe('ok:b');
    expect(result.model).toBe('b');
    expect(tried).toEqual(['a', 'b']);
    expect(result.failures).toHaveLength(1);
  });

  it('reports every failure when all models fail', async () => {
    await expect(
      runWithFallback(['a', 'b'], async () => {
        throw new Error('down');
      }),
    ).rejects.toThrow(/All models failed/);
  });

  it('refuses to run with an empty route', async () => {
    await expect(runWithFallback([], async () => 1)).rejects.toThrow(/No enabled model/);
  });

  it('notifies on each fallback', async () => {
    const seen: string[] = [];
    await runWithFallback(
      ['a', 'b'],
      async (model) => {
        if (model === 'a') throw new Error('x');
        return 1;
      },
      (model) => seen.push(model),
    );
    expect(seen).toEqual(['a']);
  });
});