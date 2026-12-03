#!/usr/bin/env node
/**
 * Local read-only MCP stdio server for Bushi Books Cloud Admin & Health APIs.
 *
 * Strictly exposes read-only `get_*` and `list_*` tools against GET endpoints.
 * Loads credentials from env vars or `~/.config/bushi-admin-mcp.env` (chmod 600):
 *   BUSHI_CLOUD_URL=https://bushi-books.amplify.app
 *   BUSHI_ADMIN_EMAIL=...
 *   BUSHI_ADMIN_PASSWORD=...
 *   (or BUSHI_ADMIN_COOKIE=...)
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const DEFAULT_CLOUD_URL = 'https://bushi-books.amplify.app';
const DEFAULT_ENV_FILE = join(homedir(), '.config', 'bushi-admin-mcp.env');
const SERVER_INFO = { name: 'bushi-admin-mcp', version: '1.0.0' };
const PROTOCOL_VERSION = '2025-03-26';

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

export const TOOLS = [
  {
    name: 'get_health',
    description: 'Check Bushi Cloud API health status and server UTC time (GET /health).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_config',
    description:
      'Get current Bushi Cloud server config including primary/fallback model routes, geminiThinkingBudget, allowlist, capabilities, policy, and pricing (GET /admin/config).',
    inputSchema: {
      type: 'object',
      properties: {
        includeSkills: {
          type: 'boolean',
          description: 'Include full builtinSkills and verifiedReferences arrays (default false to keep output concise).',
        },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'get_summary',
    description:
      'Get Bushi Cloud admin overview: activation groups, installations, codes, daily quotas, and summary totals (GET /admin/summary).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_usage',
    description:
      'List recent AI usage logs with provider, model, latency, token counts, cost, and error details (GET /admin/usage).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Max records to return (default 25).' },
        task: { type: 'string', description: 'Optional filter by task (outline, story, cover, page_image, spot_image, tts, stt, safety, explain).' },
        onlyErrors: { type: 'boolean', description: 'When true, return only failed/error usage records.' },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_telemetry',
    description: 'List recent redacted client telemetry events such as session_start and wizard funnel events (GET /admin/telemetry).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Max events to return (default 25).' },
        type: { type: 'string', description: 'Optional filter by telemetry event type.' },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: 'list_feedback',
    description: 'List recent alpha tester feedback submissions (GET /admin/feedback).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Max feedback items to return (default 25).' },
        type: { type: 'string', description: 'Optional filter by feedback type.' },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY_ANNOTATIONS,
  },
];

export function loadEnvFile(filePath = process.env.BUSHI_ADMIN_ENV_FILE || DEFAULT_ENV_FILE) {
  if (!filePath || !existsSync(filePath)) return {};
  const out = {};
  const raw = readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) out[key] = value;
  }
  return out;
}

function extractCookies(res) {
  const rawCookies =
    typeof res.headers?.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers?.get?.('set-cookie')
        ? [res.headers.get('set-cookie')]
        : [];
  return rawCookies
    .map((entry) => String(entry).split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
}

export function createAdminClient({
  baseUrl = DEFAULT_CLOUD_URL,
  email = '',
  password = '',
  cookie = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  let sessionCookie = cookie.trim();

  async function signIn() {
    if (!email || !password) {
      throw new Error(
        `Admin credentials not configured. Set BUSHI_ADMIN_EMAIL and BUSHI_ADMIN_PASSWORD (or BUSHI_ADMIN_COOKIE) in env or ${DEFAULT_ENV_FILE}.`,
      );
    }
    const res = await fetchImpl(`${cleanBase}/api/auth/sign-in`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Admin sign-in failed (HTTP ${res.status}): ${detail.slice(0, 200)}`);
    }
    const parsedCookie = extractCookies(res);
    if (!parsedCookie) {
      throw new Error('Admin sign-in succeeded but no session cookie was returned.');
    }
    sessionCookie = parsedCookie;
    return sessionCookie;
  }

  async function get(path, { requireAuth = path.startsWith('/admin') } = {}) {
    const allowedPath = path === '/health' || path === '/admin' || path.startsWith('/admin/');
    if (!allowedPath) throw new Error(`Blocked non-allowlisted path: ${path}`);

    if (requireAuth && !sessionCookie) {
      await signIn();
    }

    const doFetch = () =>
      fetchImpl(`${cleanBase}${path}`, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          ...(requireAuth && sessionCookie ? { cookie: sessionCookie } : {}),
        },
      });

    let res = await doFetch();
    if (requireAuth && res.status === 401 && email && password) {
      sessionCookie = '';
      await signIn();
      res = await doFetch();
    }

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`GET ${path} failed (HTTP ${res.status}): ${detail.slice(0, 300)}`);
    }
    return res.json();
  }

  return { get };
}

function clampLimit(value, fallback, max) {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.max(1, Math.min(max, n));
}

async function executeTool(name, args, client) {
  const input = args && typeof args === 'object' ? args : {};

  if (name === 'get_health') {
    return client.get('/health', { requireAuth: false });
  }

  if (name === 'get_config') {
    const data = await client.get('/admin/config');
    if (input.includeSkills === true || !data || typeof data !== 'object') return data;
    const cfg = data.config && typeof data.config === 'object' ? { ...data.config } : null;
    if (!cfg) return data;
    const builtinSkillsCount = Array.isArray(cfg.builtinSkills) ? cfg.builtinSkills.length : 0;
    const verifiedReferencesCount = Array.isArray(cfg.verifiedReferences) ? cfg.verifiedReferences.length : 0;
    delete cfg.builtinSkills;
    delete cfg.verifiedReferences;
    return { ...data, config: cfg, omittedCounts: { builtinSkillsCount, verifiedReferencesCount } };
  }

  if (name === 'get_summary') {
    return client.get('/admin/summary');
  }

  if (name === 'list_usage') {
    const data = await client.get('/admin/usage');
    const records = Array.isArray(data?.usage) ? data.usage : [];
    const taskFilter = typeof input.task === 'string' && input.task.trim() ? input.task.trim().toLowerCase() : null;
    const onlyErrors = input.onlyErrors === true;
    const limit = clampLimit(input.limit, 25, 500);
    const filtered = records.filter((rec) => {
      if (taskFilter && String(rec?.task ?? '').toLowerCase() !== taskFilter) return false;
      if (onlyErrors) {
        const hasError = Boolean(rec?.error) || String(rec?.status ?? '').toLowerCase() === 'error' || Number(rec?.statusCode ?? 200) >= 400;
        if (!hasError) return false;
      }
      return true;
    });
    return { totalReturned: Math.min(limit, filtered.length), totalMatched: filtered.length, usage: filtered.slice(0, limit) };
  }

  if (name === 'list_telemetry') {
    const data = await client.get('/admin/telemetry');
    const records = Array.isArray(data?.events) ? data.events : [];
    const typeFilter = typeof input.type === 'string' && input.type.trim() ? input.type.trim().toLowerCase() : null;
    const limit = clampLimit(input.limit, 25, 200);
    const filtered = typeFilter
      ? records.filter((ev) => String(ev?.type ?? '').toLowerCase() === typeFilter)
      : records;
    return { totalReturned: Math.min(limit, filtered.length), totalMatched: filtered.length, events: filtered.slice(0, limit) };
  }

  if (name === 'list_feedback') {
    const data = await client.get('/admin/feedback');
    const records = Array.isArray(data?.feedback) ? data.feedback : [];
    const typeFilter = typeof input.type === 'string' && input.type.trim() ? input.type.trim().toLowerCase() : null;
    const limit = clampLimit(input.limit, 25, 100);
    const filtered = typeFilter
      ? records.filter((item) => String(item?.type ?? '').toLowerCase() === typeFilter)
      : records;
    return { totalReturned: Math.min(limit, filtered.length), totalMatched: filtered.length, feedback: filtered.slice(0, limit) };
  }

  throw new Error(`Unknown read-only tool: ${name}`);
}

export async function handleRpcRequest(message, client) {
  if (!message || typeof message !== 'object') return null;
  const { id, method, params } = message;

  // Notifications have no id and expect no response.
  if (id === undefined && typeof method === 'string' && method.startsWith('notifications/')) {
    return null;
  }

  try {
    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion ?? PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (method === 'server/discover') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersions: ['2026-07-28', '2025-03-26'],
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments ?? {};
      try {
        const result = await executeTool(toolName, toolArgs, client);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
            isError: false,
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
            isError: true,
          },
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${String(method)}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
    };
  }
}

function startStdioServer() {
  const fileEnv = loadEnvFile();
  const env = { ...fileEnv, ...process.env };
  const client = createAdminClient({
    baseUrl: env.BUSHI_CLOUD_URL || DEFAULT_CLOUD_URL,
    email: env.BUSHI_ADMIN_EMAIL || '',
    password: env.BUSHI_ADMIN_PASSWORD || '',
    cookie: env.BUSHI_ADMIN_COOKIE || '',
  });

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`,
      );
      return;
    }
    const response = await handleRpcRequest(parsed, client);
    if (response) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startStdioServer();
}
