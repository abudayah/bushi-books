import type { McpServer } from '../../shared/types';
import { httpJson } from './http';

interface RpcResponse<T> {
  result?: T;
  error?: { message?: string };
}

interface ToolsList {
  tools?: { name?: string; description?: string; inputSchema?: { properties?: Record<string, unknown> } }[];
}

interface ToolCallResult {
  content?: { type?: string; text?: string }[];
}

const PROTOCOL_VERSION = '2025-06-18';

async function rpc<T>(url: string, method: string, params: unknown, timeoutMs: number): Promise<T> {
  const data = await httpJson<RpcResponse<T>>(
    url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
    },
    { timeoutMs },
  );
  if (data.error?.message) throw new Error(data.error.message);
  if (data.result === undefined) throw new Error('Empty MCP response.');
  return data.result;
}

export interface McpProbe {
  ok: boolean;
  message: string;
  tools: string[];
}

export async function probeMcpServer(server: McpServer, timeoutMs = 15000): Promise<McpProbe> {
  try {
    await rpc(server.url, 'initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'bushi-books', version: '1.0.0' },
    }, timeoutMs);
    const list = await rpc<ToolsList>(server.url, 'tools/list', {}, timeoutMs);
    const tools = (list.tools ?? []).map((t) => t.name ?? '').filter(Boolean);
    return { ok: true, message: `Connected — ${tools.length} tool(s) available.`, tools };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error), tools: [] };
  }
}

function findSearchTool(list: ToolsList): { name: string; arg: string } | null {
  for (const tool of list.tools ?? []) {
    if (!tool.name || !/search|query|lookup|find/i.test(tool.name)) continue;
    const props = Object.keys(tool.inputSchema?.properties ?? {});
    const arg = props.find((p) => /^(query|q|text|search|question)$/i.test(p));
    if (arg) return { name: tool.name, arg };
  }
  return null;
}

/** Optional reference gathering. Any failure is reported as a warning, never fatal. */
export async function gatherMcpContext(
  servers: McpServer[],
  query: string,
  timeoutMs = 15000,
): Promise<{ context: string; warnings: string[] }> {
  const enabled = servers.filter((s) => s.enabled);
  const chunks: string[] = [];
  const warnings: string[] = [];
  for (const server of enabled) {
    try {
      await rpc(server.url, 'initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'bushi-books', version: '1.0.0' },
      }, timeoutMs);
      const list = await rpc<ToolsList>(server.url, 'tools/list', {}, timeoutMs);
      const tool = findSearchTool(list);
      if (!tool) continue;
      const result = await rpc<ToolCallResult>(
        server.url,
        'tools/call',
        { name: tool.name, arguments: { [tool.arg]: query } },
        timeoutMs,
      );
      const text = (result.content ?? [])
        .map((c) => c.text ?? '')
        .filter(Boolean)
        .join('\n')
        .slice(0, 4000);
      if (text) chunks.push(`From ${server.name}:\n${text}`);
    } catch (error) {
      warnings.push(`${server.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { context: chunks.join('\n\n'), warnings };
}