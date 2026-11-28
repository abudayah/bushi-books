import { MCP_SERVERS, MODEL_CATALOG } from './catalog';
import { resolveRoute } from './routing';
import { ROUTE_TASKS, type RuntimeInfo, type Skill } from './types';

/** Read-only snapshot of the code-owned configuration shown in Dad Settings → Under the Hood. */
export function buildRuntimeInfo(skills: Skill[]): RuntimeInfo {
  return {
    routing: ROUTE_TASKS.map((task) => ({ task, models: resolveRoute(task) })),
    catalog: MODEL_CATALOG,
    skills: skills.map(({ id, name, description, enabled }) => ({ id, name, description, enabled })),
    mcpServers: MCP_SERVERS,
  };
}