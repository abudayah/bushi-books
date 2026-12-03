import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultServerConfig } from '../src/server/core/defaults';
import { createUrlPgPool } from '../src/server/db/client';
import {
  PostgresBushiStore,
  type PgPoolClientLike,
  type PgPoolLike,
  type PgQueryResult,
} from '../src/server/db/postgresStore';

const MIGRATIONS_DIR = path.resolve(__dirname, '../../migrations');

const EXPECTED_TABLES = [
  'server_configs',
  'activation_groups',
  'activation_codes',
  'redemption_attempts',
  'installations',
  'daily_quotas',
  'usage_logs',
  'telemetry_events',
  'feedback_records',
  'teacher_skill_logs',
  'ai_generations',
];

function createMockPool(
  handler: (sql: string, values?: unknown[]) => PgQueryResult<Record<string, unknown>>,
): { pool: PgPoolLike; queries: Array<{ sql: string; values?: unknown[] }>; released: number } {
  const queries: Array<{ sql: string; values?: unknown[] }> = [];
  let released = 0;

  const client: PgPoolClientLike = {
    async query<R = Record<string, unknown>>(sql: string, values?: unknown[]) {
      queries.push({ sql, values });
      return handler(sql, values) as PgQueryResult<R>;
    },
    release() {
      released += 1;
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

  return {
    pool,
    queries,
    get released() {
      return released;
    },
  };
}

describe('Amplify Gen 3 PostgreSQL migration', () => {
  it('defines all 11 public tables with RLS enabled and no explicit COMMIT', () => {
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    expect(files.length).toBeGreaterThanOrEqual(1);
    for (const file of files) {
      expect(file).toMatch(/^\d{14}_[a-z0-9_]+\.sql$/);
    }

    const sql = files.map((file) => fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')).join('\n');
    for (const table of EXPECTED_TABLES) {
      expect(sql).toMatch(new RegExp(`create table public\\.${table}\\b`, 'i'));
      expect(sql).toMatch(new RegExp(`alter table public\\.${table} enable row level security`, 'i'));
    }
    expect(sql).toMatch(/add column if not exists thoughts_tokens int not null default 0/i);
    expect(sql).toMatch(/add column if not exists finish_reason text/i);
    expect(sql).not.toMatch(/^\s*commit\s*;/im);
  });
});

describe('PostgresBushiStore unit behavior', () => {
  it('increments redemption attempts atomically via ON CONFLICT', async () => {
    let count = 0;
    const { pool } = createMockPool((sql) => {
      if (sql.includes('INSERT INTO public.redemption_attempts')) {
        count += 1;
        return { rows: [{ attempt_count: count }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const store = new PostgresBushiStore(pool);
    expect(await store.countRedemptionAttempt('hash-1', '2026-12-01T20:00')).toBe(1);
    expect(await store.countRedemptionAttempt('hash-1', '2026-12-01T20:00')).toBe(2);
  });

  it('reserves book slots transactionally with idempotent retries and limit enforcement', async () => {
    let bookIds: string[] = [];
    const mock = createMockPool((sql, values) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('INSERT INTO public.daily_quotas')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('SELECT book_ids FROM public.daily_quotas')) {
        return { rows: [{ book_ids: [...bookIds] }], rowCount: 1 };
      }
      if (sql.includes('UPDATE public.daily_quotas') && sql.includes('array_append')) {
        bookIds = [...bookIds, String(values?.[2])];
        return { rows: [{ book_ids: [...bookIds] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const store = new PostgresBushiStore(mock.pool);

    const first = await store.reserveBookSlot('grp-1', 'book-1', 1, '2026-12-01');
    expect(first).toEqual({ allowed: true, used: 1, limit: 1, alreadyCounted: false });

    const retry = await store.reserveBookSlot('grp-1', 'book-1', 1, '2026-12-01');
    expect(retry).toEqual({ allowed: true, used: 1, limit: 1, alreadyCounted: true });

    const blocked = await store.reserveBookSlot('grp-1', 'book-2', 1, '2026-12-01');
    expect(blocked).toEqual({ allowed: false, used: 1, limit: 1, alreadyCounted: false });

    expect(mock.released).toBe(3);
    expect(mock.queries.some((q) => q.sql.includes('FOR UPDATE'))).toBe(true);
  });

  it('rolls back and releases client if reserveBookSlot fails mid-transaction', async () => {
    const mock = createMockPool((sql) => {
      if (sql.includes('SELECT book_ids')) {
        throw new Error('db connection lost');
      }
      return { rows: [], rowCount: 0 };
    });

    const store = new PostgresBushiStore(mock.pool);
    await expect(store.reserveBookSlot('grp-1', 'book-1', 3, '2026-12-01')).rejects.toThrow('db connection lost');
    expect(mock.queries.some((q) => q.sql === 'ROLLBACK')).toBe(true);
    expect(mock.released).toBe(1);
  });

  it('reserves secondary ops transactionally and enforces limit', async () => {
    let secondaryOps = 0;
    const mock = createMockPool((sql) => {
      if (sql.includes('SELECT secondary_ops FROM public.daily_quotas')) {
        return { rows: [{ secondary_ops: secondaryOps }], rowCount: 1 };
      }
      if (sql.includes('SET secondary_ops = secondary_ops + 1')) {
        secondaryOps += 1;
        return { rows: [{ secondary_ops: secondaryOps }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const store = new PostgresBushiStore(mock.pool);
    expect(await store.reserveSecondaryOp('grp-1', 1, '2026-12-01')).toEqual({
      allowed: true,
      used: 1,
      limit: 1,
      alreadyCounted: false,
    });
    expect(await store.reserveSecondaryOp('grp-1', 1, '2026-12-01')).toEqual({
      allowed: false,
      used: 1,
      limit: 1,
      alreadyCounted: false,
    });
    expect(mock.released).toBe(2);
  });

  it('deduplicates telemetry events using ON CONFLICT DO NOTHING', async () => {
    const seen = new Set<string>();
    const { pool } = createMockPool((sql, values) => {
      if (sql.includes('INSERT INTO public.telemetry_events')) {
        const key = `${values?.[0]}#${values?.[1]}`;
        if (seen.has(key)) {
          return { rows: [], rowCount: 0 };
        }
        seen.add(key);
        return { rows: [{ event_id: String(values?.[1]) }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const store = new PostgresBushiStore(pool);
    const res = await store.putTelemetryEvents([
      {
        installationId: 'inst-1',
        eventId: 'ev-1',
        activationGroupId: 'grp-1',
        type: 'app.session_start',
        timestamp: '2026-12-01T00:00:00.000Z',
        receivedAt: '2026-12-01T00:00:01.000Z',
      },
      {
        installationId: 'inst-1',
        eventId: 'ev-1',
        activationGroupId: 'grp-1',
        type: 'app.session_start',
        timestamp: '2026-12-01T00:00:00.000Z',
        receivedAt: '2026-12-01T00:00:02.000Z',
      },
    ]);
    expect(res).toEqual({ inserted: 1, duplicates: 1 });
  });

  it('falls back to defaultServerConfig when server_configs is empty and upserts on save', async () => {
    let saved: unknown = null;
    const { pool } = createMockPool((sql, values) => {
      if (sql.includes('SELECT config_json FROM public.server_configs')) {
        return saved ? { rows: [{ config_json: saved }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      if (sql.includes('INSERT INTO public.server_configs')) {
        saved = JSON.parse(String(values?.[1]));
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const store = new PostgresBushiStore(pool);
    const initial = await store.getServerConfig();
    expect(initial.version).toBe(defaultServerConfig().version);

    const updated = await store.saveServerConfig({ ...initial, version: initial.version + 1 });
    expect(updated.version).toBe(initial.version + 1);
    expect((await store.getServerConfig()).version).toBe(initial.version + 1);
  });

  it('marks legacy activation codes redeemed atomically', async () => {
    let redeemed = false;
    const { pool } = createMockPool((sql) => {
      if (sql.includes('UPDATE public.activation_codes') && sql.includes('redeemed_at IS NULL')) {
        if (redeemed) return { rows: [], rowCount: 0 };
        redeemed = true;
        return { rows: [{ code_hash: 'h1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });

    const store = new PostgresBushiStore(pool);
    expect(await store.markActivationCodeRedeemed('h1', 'inst-1', '2026-12-01T00:00:00.000Z')).toBe(true);
    expect(await store.markActivationCodeRedeemed('h1', 'inst-2', '2026-12-01T00:01:00.000Z')).toBe(false);
  });

  it('persists 28 usage_logs columns and maps legacy/null rows safely', async () => {
    const inserted: Array<{ sql: string; values?: unknown[] }> = [];
    const { pool } = createMockPool((sql, values) => {
      if (sql.includes('INSERT INTO public.usage_logs')) {
        inserted.push({ sql, values });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('SELECT * FROM public.usage_logs')) {
        return {
          rows: [
            {
              usage_id: 'u-new',
              installation_id: 'inst-1',
              activation_group_id: 'grp-1',
              utc_date: '2026-12-02',
              task: 'page_image',
              book_id: 'book-1',
              provider: 'bfl',
              model: 'flux-2-pro',
              status: 'ok',
              duration_ms: 1200,
              input_tokens: 0,
              output_tokens: 0,
              cached_tokens: 0,
              cache_write_tokens: 80,
              image_count: 1,
              ref_image_count: 1,
              audio_tokens: 50,
              audio_seconds: '0',
              char_count: 0,
              estimated_cost_usd: '0.030000',
              cost_source: 'provider_reported',
              thoughts_tokens: 140,
              finish_reason: 'STOP',
              created_at: new Date('2026-12-02T12:00:00.000Z'),
            },
            {
              usage_id: 'u-legacy',
              installation_id: 'inst-1',
              utc_date: '2026-11-01',
              task: 'story',
              model: 'qwen4-max',
              status: 'ok',
              duration_ms: 800,
              input_tokens: 100,
              output_tokens: 50,
              cached_tokens: 0,
              cache_write_tokens: null,
              ref_image_count: null,
              audio_tokens: null,
              cost_source: null,
              created_at: new Date('2026-11-01T12:00:00.000Z'),
            },
          ],
          rowCount: 2,
        };
      }
      return { rows: [], rowCount: 0 };
    });

    const store = new PostgresBushiStore(pool);
    await store.putUsageLog({
      usageId: 'u-new',
      installationId: 'inst-1',
      activationGroupId: 'grp-1',
      utcDate: '2026-12-02',
      task: 'page_image',
      bookId: 'book-1',
      provider: 'bfl',
      model: 'flux-2-pro',
      status: 'ok',
      durationMs: 1200,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      cacheWriteTokens: 80,
      thoughtsTokens: 140,
      finishReason: 'STOP',
      imageCount: 1,
      refImageCount: 1,
      audioTokens: 50,
      estimatedCostUsd: 0.03,
      costSource: 'provider_reported',
      createdAt: '2026-12-02T12:00:00.000Z',
    });

    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.values).toHaveLength(28);

    const logs = await store.listUsageLogs(10);
    expect(logs[0]).toMatchObject({
      usageId: 'u-new',
      cacheWriteTokens: 80,
      thoughtsTokens: 140,
      finishReason: 'STOP',
      refImageCount: 1,
      audioTokens: 50,
      estimatedCostUsd: 0.03,
      costSource: 'provider_reported',
    });
    expect(logs[1]?.costSource).toBeUndefined();
    expect(logs[1]?.cacheWriteTokens).toBeUndefined();
  });
});

const testDbUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testDbUrl)('PostgresBushiStore live PostgreSQL contract', () => {
  it('enforces concurrent quota reservations atomically against live Postgres', async () => {
    const pool = createUrlPgPool(testDbUrl!);
    const store = new PostgresBushiStore(pool);
    const ownerId = `test-grp-${Date.now()}`;
    const utcDate = '2026-12-01';

    try {
      const results = await Promise.all([
        store.reserveBookSlot(ownerId, 'b1', 2, utcDate),
        store.reserveBookSlot(ownerId, 'b2', 2, utcDate),
        store.reserveBookSlot(ownerId, 'b3', 2, utcDate),
      ]);
      const allowedCount = results.filter((r) => r.allowed).length;
      expect(allowedCount).toBe(2);

      const secResults = await Promise.all([
        store.reserveSecondaryOp(ownerId, 1, utcDate),
        store.reserveSecondaryOp(ownerId, 1, utcDate),
      ]);
      expect(secResults.filter((r) => r.allowed).length).toBe(1);
    } finally {
      await pool.query('DELETE FROM public.daily_quotas WHERE owner_id = $1', [ownerId]).catch(() => {});
      await pool.end();
    }
  });

  it('claims idempotent generations in a short transaction and returns completed rows without reclaiming', async () => {
    let generationRow: Record<string, unknown> | null = null;
    const mock = createMockPool((sql, values) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.includes('pg_advisory_xact_lock')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT * FROM public.ai_generations')) {
        return { rows: generationRow ? [{ ...generationRow }] : [], rowCount: generationRow ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO public.ai_generations')) {
        generationRow = {
          installation_id: values?.[0],
          idempotency_key: values?.[1],
          activation_group_id: values?.[2],
          task: values?.[3],
          book_id: values?.[4],
          request_hash: values?.[5],
          status: 'running',
          lease_expires_at: values?.[6],
          expires_at: values?.[7],
          created_at: values?.[8],
          updated_at: values?.[8],
        };
        return { rows: [{ ...generationRow }], rowCount: 1 };
      }
      if (sql.includes("SET status='completed'")) {
        if (generationRow) {
          generationRow.status = 'completed';
          generationRow.result_json = JSON.parse(String(values?.[2]));
          generationRow.updated_at = values?.[3];
        }
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const store = new PostgresBushiStore(mock.pool);
    const params = {
      installationId: 'inst-test',
      idempotencyKey: 'story-idempotency-01',
      activationGroupId: 'group-test',
      task: 'story' as const,
      bookId: 'book-1',
      requestHash: 'request-hash',
      nowIso: '2026-12-01T10:00:00.000Z',
      leaseExpiresAtIso: '2026-12-01T10:03:00.000Z',
      expiresAtIso: '2026-12-03T10:00:00.000Z',
    };

    const first = await store.claimGeneration(params);
    expect(first.action).toBe('execute');
    expect(mock.released).toBe(1);
    expect(mock.queries.map((query) => query.sql).filter((sql) => ['BEGIN', 'COMMIT'].includes(sql))).toEqual(['BEGIN', 'COMMIT']);
    expect(mock.queries.some((query) => query.sql.includes('FOR UPDATE'))).toBe(true);

    await store.completeGeneration({
      installationId: params.installationId,
      idempotencyKey: params.idempotencyKey,
      resultJson: { text: 'saved result' },
      updatedAtIso: '2026-12-01T10:01:00.000Z',
    });
    const second = await store.claimGeneration({
      ...params,
      nowIso: '2026-12-01T10:01:01.000Z',
      leaseExpiresAtIso: '2026-12-01T10:04:01.000Z',
      expiresAtIso: '2026-12-03T10:01:01.000Z',
    });
    expect(second.action).toBe('return_completed');
    expect(second.record.resultJson).toEqual({ text: 'saved result' });
    expect(mock.released).toBe(2);
  });


});
