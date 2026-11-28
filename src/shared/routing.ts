import { MODEL_CATALOG, SMART_ROUTING } from './catalog';
import type { ModelEntry, ModelKind, RouteTask, RoutingConfig } from './types';
import { ROUTE_TASKS } from './types';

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