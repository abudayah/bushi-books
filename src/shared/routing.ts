import { GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL, MODEL_CATALOG, SMART_ROUTING } from './catalog';
import type { ApiConfig, BookFormat, ModelEntry, ModelKind, RouteTask, RoutingConfig, StoryProvider } from './types';
import { ROUTE_TASKS } from './types';

export interface StoryRouteContext {
  format?: BookFormat;
  age?: number;
  pageCount?: number;
}

export function resolveStoryProvider(api?: Pick<ApiConfig, 'storyProvider'> | null): StoryProvider {
  return api?.storyProvider === 'gemini' ? 'gemini' : 'alibaba';
}

/**
 * Smart automatic Gemini model selection (no model picker for kids):
 * - Outlines / titles (fast tasks) -> Flash first, Pro fallback
 * - Richer story writing (ages 8+, long books 10+ pages, or chapter books ages 7+) -> Pro first, Flash fallback
 * - Younger / shorter books -> Flash first, Pro fallback
 */
export function resolveGeminiRoute(
  task: 'outline' | 'story',
  context: StoryRouteContext = {},
): string[] {
  if (task === 'outline') {
    return [GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL];
  }
  const age = context.age ?? 7;
  const pageCount = context.pageCount ?? 8;
  const format = context.format ?? 'chapter';
  const needsPro = age >= 8 || pageCount >= 10 || (format === 'chapter' && age >= 7);
  return needsPro ? [GEMINI_PRO_MODEL, GEMINI_FLASH_MODEL] : [GEMINI_FLASH_MODEL, GEMINI_PRO_MODEL];
}

export const TASK_KIND: Record<RouteTask, ModelKind> = {
  outline: 'text',
  story: 'text',
  cover: 'image',
  page: 'image',
};

/**
 * Ordered attempt list for a task: the configured chain first (skipping models that are
 * missing or switched off), then any other enabled model of the right kind as a last resort.
 */
export function resolveRoute(
  task: RouteTask,
  catalog: ModelEntry[] = MODEL_CATALOG,
  routing: RoutingConfig = SMART_ROUTING,
): string[] {
  const kind = TASK_KIND[task];
  const usable = new Map(catalog.filter((m) => m.enabled && m.kind === kind).map((m) => [m.id, m]));
  const configured = (routing[task] ?? []).filter((id) => usable.has(id));
  const rest = [...usable.keys()].filter((id) => !configured.includes(id));
  return [...new Set([...configured, ...rest])];
}

export function planRoutes(
  catalog: ModelEntry[] = MODEL_CATALOG,
  routing: RoutingConfig = SMART_ROUTING,
): Record<RouteTask, string[]> {
  const out = {} as Record<RouteTask, string[]>;
  for (const task of ROUTE_TASKS) out[task] = resolveRoute(task, catalog, routing);
  return out;
}

/**
 * Plans routes for the active storyteller provider.
 * When Google Gemini is active, ONLY outline and story routes switch to Gemini;
 * cover and page illustration routes always stay on Alibaba.
 */
export function planRoutesForProvider(
  storyProvider: StoryProvider = 'alibaba',
  context: StoryRouteContext = {},
  catalog: ModelEntry[] = MODEL_CATALOG,
  routing: RoutingConfig = SMART_ROUTING,
): Record<RouteTask, string[]> {
  const routes = planRoutes(catalog, routing);
  if (storyProvider !== 'gemini') return routes;
  return {
    ...routes,
    outline: resolveGeminiRoute('outline', context),
    story: resolveGeminiRoute('story', context),
  };
}

export async function runWithFallback<T>(
  models: string[],
  attempt: (model: string) => Promise<T>,
  onFallback?: (model: string, error: unknown) => void,
): Promise<{ value: T; model: string; failures: string[] }> {
  const failures: string[] = [];
  if (models.length === 0) throw new Error('No enabled model is configured for this task.');
  for (const model of models) {
    try {
      const value = await attempt(model);
      return { value, model, failures };
    } catch (error) {
      failures.push(`${model}: ${error instanceof Error ? error.message : String(error)}`);
      onFallback?.(model, error);
    }
  }
  throw new Error(`All models failed — ${failures.join('; ')}`);
}