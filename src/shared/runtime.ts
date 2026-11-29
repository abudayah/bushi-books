import { MCP_SERVERS, MODEL_CATALOG, SMART_ROUTING } from './catalog';
import { planRoutesForProvider } from './routing';
import {
  ROUTE_TASKS,
  type BookGenerationUsage,
  type RuntimeInfo,
  type Skill,
  type StoryProvider,
} from './types';

/** Read-only snapshot of the code-owned configuration shown in Dad Settings → Under the Hood. */
export function buildRuntimeInfo(
  skills: Skill[],
  storyProvider: StoryProvider = 'alibaba',
  recentUsage?: BookGenerationUsage[],
  geminiStoryModel?: string,
): RuntimeInfo {
  const routes = planRoutesForProvider(storyProvider, {}, MODEL_CATALOG, SMART_ROUTING, geminiStoryModel);
  return {
    routing: ROUTE_TASKS.map((task) => ({ task, models: routes[task] })),
    catalog: MODEL_CATALOG,
    skills: skills.map(({ id, name, description, enabled }) => ({ id, name, description, enabled })),
    mcpServers: MCP_SERVERS,
    ...(recentUsage ? { recentUsage } : {}),
  };
}