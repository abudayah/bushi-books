import { describe, expect, it } from 'vitest';
import { MCP_SERVERS, MODEL_CATALOG, SMART_ROUTING } from '../src/shared/catalog';
import { buildRuntimeInfo } from '../src/shared/runtime';
import { ROUTE_TASKS, type Skill } from '../src/shared/types';

const skill: Skill = {
  id: 'adab',
  name: 'Adab & Kindness',
  description: 'Good manners in every story.',
  enabled: true,
  content: '---\nname: Adab & Kindness\n---\n# body that must never reach the renderer',
};

describe('read-only runtime info', () => {
  it('reports the resolved model chain for every routing task', () => {
    const info = buildRuntimeInfo([skill]);
    expect(info.routing.map((r) => r.task)).toEqual([...ROUTE_TASKS]);
    for (const route of info.routing) {
      expect(route.models.length).toBeGreaterThan(0);
      expect(route.models[0]).toBe(SMART_ROUTING[route.task][0]);
    }
  });

  it('ships the whole model catalog and the configured MCP servers', () => {
    const info = buildRuntimeInfo([]);
    expect(info.catalog).toEqual(MODEL_CATALOG);
    expect(info.mcpServers).toEqual(MCP_SERVERS);
    expect(new Set(info.catalog.map((m) => m.kind))).toEqual(new Set(['text', 'image', 'audio', 'video']));
  });

  it('never leaks skill bodies to the renderer', () => {
    const info = buildRuntimeInfo([skill]);
    expect(info.skills).toEqual([{ id: 'adab', name: 'Adab & Kindness', description: 'Good manners in every story.', enabled: true }]);
    expect(JSON.stringify(info)).not.toContain('must never reach the renderer');
  });
});