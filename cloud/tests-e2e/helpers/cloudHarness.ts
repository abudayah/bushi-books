import { vi } from 'vitest';
import { InMemoryBushiStore } from '../../src/server/core/store';
import type { ProviderClient, ProviderGenerateRequest, ProviderGenerateResult } from '../../src/server/core/provider';
import type { RouteCandidate, ServerConfig } from '../../src/server/core/types';
import { createWebDispatcher } from '../../src/server/httpDispatcher';
import type { PgPoolClientLike, PgPoolLike, PgQueryResult } from '../../src/server/db/postgresStore';

export const DEFAULT_ADMIN_EMAIL = 'owner@bushi.books';
export const NON_ADMIN_EMAIL = 'intruder@example.com';

export type DispatchFn = (request: Request) => Promise<Response>;

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export function binaryResponse(
  bytes: Uint8Array,
  contentType = 'image/png',
  status = 200,
  headers: Record<string, string> = {},
): Response {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Response(copy, {
    status,
    headers: { 'content-type': contentType, ...headers },
  });
}

export async function readJson<T = Record<string, unknown>>(response: Response): Promise<T> {
  const text = await response.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export function buildApiRequest(
  path: string,
  options: {
    method?: string;
    token?: string;
    adminEmail?: string | null;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): Request {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  if (options.adminEmail) {
    headers['x-test-admin-email'] = options.adminEmail;
  }
  if (options.headers) {
    for (const [k, v] of Object.entries(options.headers)) {
      headers[k] = v;
    }
  }
  const url = path.startsWith('http') ? path : `https://cloud.bushi.test${path}`;
  return new Request(url, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

export interface RuntimeHarnessOptions {
  initialConfig?: Record<string, unknown>;
  adminEmails?: string[];
  env?: Record<string, string | undefined>;
}

/**
 * Loads the REAL `cloud/src/server/runtime.ts` (`handleApiRequest`) in an isolated Vitest
 * module graph, mocking ONLY the external Amplify/Postgres & Better Auth boundaries while
 * exercising real `runtime.ts` env wiring, `httpDispatcher.ts`, `provider.ts`, `defaults.ts`,
 * `modelRegistry.ts`, `cost.ts`, and `crypto.ts`.
 */
export async function createRuntimeHarness(options: RuntimeHarnessOptions = {}): Promise<{
  handleApiRequest: DispatchFn;
  store: InMemoryBushiStore;
  restoreEnv: () => void;
}> {
  const savedEnv = new Map<string, string | undefined>();
  const envPatch: Record<string, string | undefined> = {
    ADMIN_EMAIL_ALLOWLIST: (options.adminEmails ?? [DEFAULT_ADMIN_EMAIL]).join(','),
    ...options.env,
  };

  for (const [key, value] of Object.entries(envPatch)) {
    savedEnv.set(key, process.env[key]);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  const store = new InMemoryBushiStore(
    options.initialConfig as unknown as ServerConfig | undefined,
  );
  const allowlist = (options.adminEmails ?? [DEFAULT_ADMIN_EMAIL]).map((e) => e.trim().toLowerCase());

  vi.resetModules();
  vi.doMock('../../src/server/db/client', () => ({
    createAmplifyPgPool: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      connect: async () => ({
        query: async () => ({ rows: [], rowCount: 0 }),
        release: () => undefined,
      }),
    }),
  }));
  vi.doMock('../../src/server/db/postgresStore', () => ({
    PostgresBushiStore: class {
      constructor() {
        return store;
      }
    },
  }));
  vi.doMock('../../src/server/auth', () => ({
    parseAdminEmailAllowlist: (raw = process.env.ADMIN_EMAIL_ALLOWLIST) =>
      raw
        ? raw
            .split(',')
            .map((entry) => entry.trim().toLowerCase())
            .filter(Boolean)
        : allowlist,
    resolveAdminEmailFromRequest: async (request: Request) =>
      request.headers.get('x-test-admin-email'),
  }));

  const mod = await import('../../src/server/runtime');

  return {
    handleApiRequest: mod.handleApiRequest,
    store,
    restoreEnv: () => {
      for (const [key, prev] of savedEnv.entries()) {
        if (prev === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = prev;
        }
      }
      vi.doUnmock('../../src/server/db/client');
      vi.doUnmock('../../src/server/db/postgresStore');
      vi.doUnmock('../../src/server/auth');
    },
  };
}

export function createDispatcherHarness(options: {
  initialConfig?: Record<string, unknown>;
  adminEmails?: string[];
  now?: () => Date;
  providerBehavior?: (
    req: ProviderGenerateRequest,
    candidate?: RouteCandidate,
  ) => ProviderGenerateResult | Error;
} = {}) {
  const store = new InMemoryBushiStore(
    options.initialConfig as unknown as ServerConfig | undefined,
  );
  const calls: Array<{ task: string; provider?: string; model?: string; req: ProviderGenerateRequest }> = [];
  const provider: ProviderClient = {
    async execute(req, _routing, candidate) {
      calls.push({
        task: req.task,
        provider: candidate?.provider as string | undefined,
        model: candidate?.model,
        req,
      });
      if (options.providerBehavior) {
        const outcome = options.providerBehavior(req, candidate);
        if (outcome instanceof Error) throw outcome;
        return outcome;
      }
      return {
        model: candidate?.model ?? 'mock-model',
        text: `mock-${req.task}`,
        inputTokens: 100,
        outputTokens: 50,
        cachedTokens: 0,
      };
    },
  };
  const dispatch = createWebDispatcher({
    store,
    provider,
    adminEmails: options.adminEmails ?? [DEFAULT_ADMIN_EMAIL],
    resolveAdminEmail: async (request) => request.headers.get('x-test-admin-email'),
    now: options.now,
  });
  return { dispatch, store, calls };
}

export async function activateDevice(
  dispatch: DispatchFn,
  options: {
    adminEmail?: string;
    mode?: 'family' | 'teacher';
    dailyBookLimit?: number;
    dailySecondaryLimit?: number;
    label?: string;
    displayName?: string;
    email?: string;
  } = {},
): Promise<{
  code: string;
  token: string;
  installationId: string;
  activationGroupId: string;
}> {
  const adminEmail = options.adminEmail ?? DEFAULT_ADMIN_EMAIL;
  const codeRes = await dispatch(
    buildApiRequest('/admin/codes', {
      method: 'POST',
      adminEmail,
      body: {
        label: options.label ?? 'E2E Family',
        mode: options.mode ?? 'family',
        dailyBookLimit: options.dailyBookLimit ?? 10,
        dailySecondaryLimit: options.dailySecondaryLimit ?? 30,
      },
    }),
  );
  if (codeRes.status !== 201) {
    throw new Error(`Failed to issue activation code: ${codeRes.status} ${await codeRes.text()}`);
  }
  const { code } = await readJson<{ code: string }>(codeRes);

  const actRes = await dispatch(
    buildApiRequest('/activate', {
      method: 'POST',
      body: {
        code,
        displayName: options.displayName ?? 'E2E Reader',
        email: options.email ?? 'parent@example.com',
        appVersion: '1.0.22',
        os: 'darwin',
      },
    }),
  );
  if (actRes.status !== 200) {
    throw new Error(`Failed to activate device: ${actRes.status} ${await actRes.text()}`);
  }
  const activated = await readJson<{
    token: string;
    installationId: string;
    activationGroupId: string;
  }>(actRes);
  return { code, ...activated };
}

export function createMockPgPool(
  handler: (sql: string, values?: unknown[]) => PgQueryResult<Record<string, unknown>>,
): { pool: PgPoolLike; queries: Array<{ sql: string; values?: unknown[] }> } {
  const queries: Array<{ sql: string; values?: unknown[] }> = [];
  const client: PgPoolClientLike = {
    async query<R = Record<string, unknown>>(sql: string, values?: unknown[]) {
      queries.push({ sql, values });
      return handler(sql, values) as PgQueryResult<R>;
    },
    release() {
      // no-op
    },
  };
  const pool: PgPoolLike = {
    async query<R = Record<string, unknown>>(sql: string, values?: unknown[]) {
      queries.push({ sql, values });
      return handler(sql, values) as PgQueryResult<R>;
    },
    async connect() {
      return client;
    },
  };
  return { pool, queries };
}

export function buildValidRoutingPayload(
  overrides: Record<string, unknown> = {},
  baseAllowedModels: readonly string[] = [],
): Record<string, unknown> {
  return {
    alibabaBaseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    geminiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    outlineProvider: 'alibaba',
    outlineModel: 'qwen3.8-flash',
    storyProvider: 'gemini',
    storyModel: 'gemini-3.8-flash',
    coverProvider: 'alibaba',
    coverModel: 'wan2.7-image',
    pageImageProvider: 'alibaba',
    pageImageModel: 'wan2.7-image',
    pageSpotImageProvider: 'alibaba',
    pageSpotImageModel: 'wan2.7-image',
    ttsProvider: 'alibaba',
    ttsModel: 'qwen-audio-3.0-tts-plus',
    sttProvider: 'gemini',
    sttModel: 'gemini-3.8-flash',
    skillCompileProvider: 'alibaba',
    skillCompileModel: 'qwen3.8-flash',
    allowedModels: [
      ...new Set([
        'qwen3.8-flash',
        'qwen4-max',
        'wan2.7-image',
        'wan2.7-image-pro',
        'qwen-audio-3.0-tts-plus',
        'gemini-3.8-flash',
        'gemini-3.1-flash-image',
        'gemini-2.5-flash-image',
        'gemini-2.5-flash-preview-tts',
        ...baseAllowedModels,
      ]),
    ],
    geminiThinkingBudget: 0,
    fallbacks: {
      outline: [],
      story: [],
      cover: [],
      pageImage: [],
      pageSpotImage: [],
      tts: [],
      stt: [],
      skillCompile: [],
    },
    ...overrides,
  };
}
