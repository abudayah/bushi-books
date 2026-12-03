import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  TOOLS,
  createAdminClient,
  handleRpcRequest,
  loadEnvFile,
} from '../scripts/bushi-admin-mcp.mjs';

function jsonRes(status: number, body: unknown, headers: Record<string, string> = {}) {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name: string) => map.get(name.toLowerCase()) ?? null,
      getSetCookie: () => (map.has('set-cookie') ? [map.get('set-cookie')!] : []),
    },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('bushi-admin read-only MCP server', () => {
  it('exposes strictly read-only get_* and list_* tools', () => {
    expect(TOOLS.length).toBe(6);
    for (const tool of TOOLS) {
      expect(tool.name).toMatch(/^(get|list)_/);
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
  });

  it('parses KEY=VALUE lines from a local env file without overwriting explicit env', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bushi-mcp-env-'));
    try {
      const file = join(dir, 'admin.env');
      writeFileSync(
        file,
        '# comment\nBUSHI_CLOUD_URL=https://bushi-books.amplify.app\nBUSHI_ADMIN_EMAIL="admin@example.com"\nBUSHI_ADMIN_PASSWORD=\'secret=123\'\n',
        'utf8',
      );
      const parsed = loadEnvFile(file);
      expect(parsed).toEqual({
        BUSHI_CLOUD_URL: 'https://bushi-books.amplify.app',
        BUSHI_ADMIN_EMAIL: 'admin@example.com',
        BUSHI_ADMIN_PASSWORD: 'secret=123',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('signs in once via POST /api/auth/sign-in and reuses the session cookie for GET /admin/* calls', async () => {
    const calls: Array<{ url: string; method: string; cookie: string | null }> = [];
    const fetchMock = async (url: string, init?: { method?: string; headers?: Record<string, string> }) => {
      const method = init?.method ?? 'GET';
      const cookie = init?.headers?.cookie ?? null;
      calls.push({ url, method, cookie });
      if (url.endsWith('/api/auth/sign-in')) {
        return jsonRes(200, { ok: true, email: 'admin@example.com' }, { 'set-cookie': 'bushi_session=tok123; Path=/; HttpOnly' });
      }
      if (url.endsWith('/admin/config')) {
        return jsonRes(200, { config: { version: 5, routing: { storyModel: 'gemini-3.8-flash', geminiThinkingBudget: 512 } } });
      }
      return jsonRes(404, { error: 'not_found' });
    };

    const client = createAdminClient({
      baseUrl: 'https://bushi-books.amplify.app',
      email: 'admin@example.com',
      password: 'pw',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const first = await client.get('/admin/config');
    const second = await client.get('/admin/config');
    expect((first as { config: { version: number } }).config.version).toBe(5);
    expect((second as { config: { version: number } }).config.version).toBe(5);
    expect(calls).toHaveLength(3);
    expect(calls[0].method).toBe('POST');
    expect(calls[1].cookie).toBe('bushi_session=tok123');
    expect(calls[2].cookie).toBe('bushi_session=tok123');
  });

  it('handles initialize, server/discover, tools/list, and filtered list_usage calls', async () => {
    const fakeClient = {
      get: async (path: string) => {
        if (path === '/health') return { status: 'ok', time: '2026-12-02T00:00:00Z' };
        if (path === '/admin/usage') {
          return {
            usage: [
              { id: '1', task: 'story', status: 'error', error: '504 timeout' },
              { id: '2', task: 'story', status: 'ok' },
              { id: '3', task: 'cover', status: 'error', error: '500' },
            ],
          };
        }
        return {};
      },
    };

    const init = await handleRpcRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, fakeClient);
    expect(init?.result).toMatchObject({ serverInfo: { name: 'bushi-admin-mcp' } });

    const discover = await handleRpcRequest({ jsonrpc: '2.0', id: 2, method: 'server/discover', params: {} }, fakeClient);
    expect(discover?.result).toMatchObject({ serverInfo: { name: 'bushi-admin-mcp' } });

    const list = await handleRpcRequest({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, fakeClient);
    expect((list?.result as { tools: unknown[] } | undefined)?.tools).toHaveLength(6);

    const usageCall = await handleRpcRequest(
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'list_usage', arguments: { task: 'story', onlyErrors: true, limit: 10 } },
      },
      fakeClient,
    );
    const text = (usageCall?.result as { content: Array<{ text: string }> } | undefined)?.content[0]?.text ?? '';
    const parsed = JSON.parse(text) as { totalMatched: number; usage: Array<{ id: string }> };
    expect(parsed.totalMatched).toBe(1);
    expect(parsed.usage.map((u) => u.id)).toEqual(['1']);
  });
});
