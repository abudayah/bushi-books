import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CloudConfigCache,
  readJsonFile,
  type QuotaInfo,
} from '../src/main/cloud/configCache';
import { CloudEventQueue, redactString, type CloudEvent } from '../src/main/cloud/eventQueue';
import {
  CloudClient,
  CloudQuotaError,
  CloudRevokedError,
  type CloudHttpResponse,
  type FetchLike,
} from '../src/main/cloud/cloudClient';
import type { SecretStorageAdapter } from '../src/main/security/secrets';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'bushi-cloud-'));
}

function fakeAdapter(): SecretStorageAdapter {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
    decryptString: (buf) => {
      const text = buf.toString('utf8');
      if (!text.startsWith('enc:')) throw new Error('bad ciphertext');
      return text.slice(4);
    },
  };
}

function quota(used = 1, limit = 5): QuotaInfo {
  return {
    utcDate: '2026-11-29',
    resetsAt: '2026-11-30T00:00:00Z',
    books: { used, limit },
    secondary: { used: 0, limit: 50 },
  };
}

function res(status: number, body: unknown, headers: Record<string, string> = {}): CloudHttpResponse {
  const lower = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => lower.get(name.toLowerCase()) ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

interface FetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

function fakeFetch(responses: CloudHttpResponse[]) {
  const calls: FetchCall[] = [];
  const queue = [...responses];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers: init?.headers ?? {},
      body: init?.body ? JSON.parse(init.body) : null,
    });
    const next = queue.shift();
    if (!next) throw new Error(`unexpected fetch call: ${url}`);
    return next;
  };
  return { fetchImpl, calls };
}

function clock(startMs = 0) {
  let ms = startMs;
  return {
    now: () => new Date(ms),
    advance: (delta: number) => {
      ms += delta;
    },
  };
}

const CLOUD_BASE = 'https://x.dev';

const ACTIVATION_BODY = {
  installationId: 'inst_1',
  token: 'bb_inst_secret_token',
  mode: 'teacher',
  label: 'Room 3B',
  displayName: 'Room 3B',
        email: 'owner@example.com',
  quota: quota(),
};

describe('CloudConfigCache', () => {
  it('saves and loads config, etag, quota and updatedAt', () => {
    const dir = tempDir();
    try {
      const c = clock(Date.parse('2026-11-29T10:00:00Z'));
      const cache = new CloudConfigCache(dir, c.now);
      const saved = cache.save({ config: { version: 3, ttsEnabled: true }, etag: 'W/"v3"', quota: quota() });
      expect(saved.updatedAt).toBe('2026-11-29T10:00:00.000Z');

      const fresh = new CloudConfigCache(dir, c.now);
      const loaded = fresh.load();
      expect(loaded?.config).toEqual({ version: 3, ttsEnabled: true });
      expect(loaded?.etag).toBe('W/"v3"');
      expect(loaded?.quota?.books).toEqual({ used: 1, limit: 5 });
      expect(loaded?.updatedAt).toBe('2026-11-29T10:00:00.000Z');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns null for missing or corrupt files without crashing', () => {
    const dir = tempDir();
    try {
      expect(new CloudConfigCache(dir).load()).toBeNull();
      writeFileSync(join(dir, 'cloud-config.json'), '{corrupt json', 'utf8');
      expect(new CloudConfigCache(dir).load()).toBeNull();
      writeFileSync(join(dir, 'cloud-config.json'), JSON.stringify({ etag: 'x' }), 'utf8');
      expect(new CloudConfigCache(dir).load()).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('setQuota keeps the existing config and etag', () => {
    const dir = tempDir();
    try {
      const cache = new CloudConfigCache(dir);
      cache.save({ config: { version: 1 }, etag: 'e1', quota: quota(0) });
      cache.setQuota(quota(4));
      const loaded = new CloudConfigCache(dir).load();
      expect(loaded?.config).toEqual({ version: 1 });
      expect(loaded?.etag).toBe('e1');
      expect(loaded?.quota?.books.used).toBe(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CloudEventQueue', () => {
  it('auto-assigns eventId and ISO timestamp, and persists across instances', () => {
    const dir = tempDir();
    try {
      const c = clock(Date.parse('2026-11-29T10:00:00Z'));
      const queue = new CloudEventQueue({
        userDataDir: dir,
        sender: async () => {},
        now: c.now,
        autoFlush: false,
      });
      const event = queue.enqueue({ type: 'book_created', payload: { pages: 8 } });
      expect(event?.eventId).toMatch(/^[0-9a-f-]{36}$/);
      expect(event?.timestamp).toBe('2026-11-29T10:00:00.000Z');

      const reopened = new CloudEventQueue({ userDataDir: dir, sender: async () => {}, autoFlush: false });
      expect(reopened.size).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('deduplicates by eventId locally', () => {
    const dir = tempDir();
    try {
      const queue = new CloudEventQueue({ userDataDir: dir, sender: async () => {}, autoFlush: false });
      expect(queue.enqueue({ eventId: 'dup-1', type: 'a' })).not.toBeNull();
      expect(queue.enqueue({ eventId: 'dup-1', type: 'a' })).toBeNull();
      expect(queue.size).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('bounds the queue and drops the oldest events on overflow', () => {
    const dir = tempDir();
    try {
      const queue = new CloudEventQueue({
        userDataDir: dir,
        sender: async () => {},
        maxEvents: 3,
        autoFlush: false,
      });
      for (let i = 0; i < 5; i += 1) queue.enqueue({ eventId: `e${i}`, type: 'tick' });
      expect(queue.size).toBe(3);
      const stored = readJsonFile<{ events: CloudEvent[] }>(join(dir, 'event-queue.json'));
      expect(stored?.events.map((event) => event.eventId)).toEqual(['e2', 'e3', 'e4']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('batches at most 200 events per send and removes them only on success', async () => {
    const dir = tempDir();
    try {
      const batches: number[] = [];
      let fail = true;
      const queue = new CloudEventQueue({
        userDataDir: dir,
        sender: async (events) => {
          batches.push(events.length);
          if (fail) throw new Error('offline');
        },
        autoFlush: false,
        baseDelayMs: 0,
      });
      for (let i = 0; i < 450; i += 1) queue.enqueue({ eventId: `e${i}`, type: 'tick' });

      const failed = await queue.flush();
      expect(failed.failed).toBe(true);
      expect(failed.sent).toBe(0);
      expect(queue.size).toBe(450);
      expect(batches).toEqual([200]);

      fail = false;
      const ok = await queue.flush();
      expect(ok.sent).toBe(450);
      expect(ok.remaining).toBe(0);
      expect(batches).toEqual([200, 200, 200, 50]);
      expect(queue.size).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('applies exponential backoff after failed flushes and never blocks the caller', async () => {
    const dir = tempDir();
    try {
      const c = clock(0);
      let attempts = 0;
      const queue = new CloudEventQueue({
        userDataDir: dir,
        sender: async () => {
          attempts += 1;
          throw new Error('offline');
        },
        now: c.now,
        autoFlush: false,
        baseDelayMs: 1000,
        maxDelayMs: 8000,
      });
      const returned = queue.enqueue({ type: 'book_created' });
      expect(returned).not.toBeNull();
      expect(queue.size).toBe(1);

      const first = await queue.flush();
      expect(first.failed).toBe(true);
      expect(attempts).toBe(1);

      c.advance(999);
      expect((await queue.flush()).deferred).toBe(true);
      expect(attempts).toBe(1);

      c.advance(1);
      expect((await queue.flush()).failed).toBe(true);
      expect(attempts).toBe(2);

      c.advance(1999);
      expect((await queue.flush()).deferred).toBe(true);
      c.advance(1);
      expect((await queue.flush()).failed).toBe(true);
      expect(attempts).toBe(3);
      expect(queue.size).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('redacts secrets, emails and filesystem paths before persisting', () => {
    const dir = tempDir();
    try {
      const queue = new CloudEventQueue({ userDataDir: dir, sender: async () => {}, autoFlush: false });
      queue.enqueue({
        type: 'error',
        payload: {
          detail:
            'key sk-abc123456789 token bb_inst_abc123 code BUSHI-TEACH-99 auth Bearer abc.def.ghi ' +
            'mail parent@example.com path /Users/kid/Library/book.json win C:\\Users\\kid\\book.json',
        },
      });
      const raw = readFileSync(join(dir, 'event-queue.json'), 'utf8');
      expect(raw).not.toContain('sk-abc123456789');
      expect(raw).not.toContain('bb_inst_abc123');
      expect(raw).not.toContain('BUSHI-TEACH-99');
      expect(raw).not.toContain('abc.def.ghi');
      expect(raw).not.toContain('parent@example.com');
      expect(raw).not.toContain('/Users/kid');
      expect(raw).not.toContain('C:\\Users\\kid');
      expect(raw).toContain('[REDACTED_KEY]');
      expect(raw).toContain('[REDACTED_TOKEN]');
      expect(raw).toContain('[REDACTED_CODE]');
      expect(raw).toContain('[REDACTED_EMAIL]');
      expect(raw).toContain('[REDACTED_PATH]');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drops story text and voice blobs and truncates long strings', () => {
    const dir = tempDir();
    try {
      const queue = new CloudEventQueue({ userDataDir: dir, sender: async () => {}, autoFlush: false });
      const event = queue.enqueue({
        type: 'tts_done',
        payload: {
          voice: 'Sulafat',
          text: 'Once upon a time... the whole story',
          audioBase64: 'A'.repeat(5000),
          note: 'x'.repeat(1000),
        },
      });
      expect(event?.payload?.voice).toBe('Sulafat');
      expect(event?.payload?.text).toBeUndefined();
      expect(event?.payload?.audioBase64).toBeUndefined();
      expect(String(event?.payload?.note).length).toBeLessThanOrEqual(260);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('redactString handles each secret family', () => {
    expect(redactString('sk-1234567890abcdef')).toBe('[REDACTED_KEY]');
    expect(redactString('bb_inst_9f8e7d')).toBe('[REDACTED_TOKEN]');
    expect(redactString('BUSHI-FAM-1234')).toBe('[REDACTED_CODE]');
    expect(redactString('Bearer xyz.123')).toBe('Bearer [REDACTED]');
    expect(redactString('a.b@cd.ef')).toBe('[REDACTED_EMAIL]');
    expect(redactString('/Users/ab/books/x.json')).toBe('[REDACTED_PATH]');
    expect(redactString('C:\\Users\\ab\\x.json')).toBe('[REDACTED_PATH]');
  });
});

describe('CloudClient activation', () => {
  it('stores the token encrypted and never leaks it via getStatus', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl, calls } = fakeFetch([res(200, ACTIVATION_BODY)]);
      const client = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: 'https://cloud.example.com/',
        fetch: fetchImpl,
        secretAdapter: fakeAdapter(),
      });
      expect(client.isActivated()).toBe(false);

      const status = await client.activate({
        code: 'BUSHI-TEACH-1234',
        displayName: 'Room 3B',
        email: 'owner@example.com',
        appVersion: '1.0.15',
        os: 'darwin',
      });
      expect(status.activated).toBe(true);
      expect(status.accessState).toBe('activated');
      expect(status.displayName).toBe('Room 3B');
      expect(status.apiBaseUrl).toBe('https://cloud.example.com');
      expect(status.quota?.books.limit).toBe(5);
      expect(JSON.stringify(status)).not.toContain('bb_inst_secret_token');

      expect(calls[0].url).toBe('https://cloud.example.com/activate');
      expect(calls[0].body).toEqual({
        code: 'BUSHI-TEACH-1234',
        displayName: 'Room 3B',
        email: 'owner@example.com',
        appVersion: '1.0.15',
        os: 'darwin',
      });

      const raw = readFileSync(join(dir, 'cloud-activation.json'), 'utf8');
      expect(raw).not.toContain('bb_inst_secret_token');
      const stored = JSON.parse(raw) as { token: string };
      expect(stored.token.startsWith('safe:')).toBe(true);

      const reopened = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      expect(reopened.isActivated()).toBe(true);
      expect(reopened.getStatus().mode).toBe('teacher');
      expect(JSON.stringify(reopened.getStatus())).not.toContain('bb_inst_secret_token');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('surfaces friendly errors for invalid, unknown and reused codes', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl } = fakeFetch([
        res(400, { error: { code: 'invalid_code', message: 'Bad code format' } }),
        res(404, {}),
        res(409, {}),
      ]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await expect(client.activate({ code: 'bad', displayName: 'Room 3B', email: 'owner@example.com' })).rejects.toThrow('Bad code format');
      await expect(client.activate({ code: 'BUSHI-X', displayName: 'Room 3B', email: 'owner@example.com' })).rejects.toThrow(/not found/i);
      await expect(client.activate({ code: 'BUSHI-X', displayName: 'Room 3B', email: 'owner@example.com' })).rejects.toThrow(/not accepting new devices/i);
      await expect(client.activate({ code: 'BUSHI-TEACH-1234', displayName: '   ', email: 'owner@example.com' })).rejects.toThrow(/display name/i);
      expect(client.isActivated()).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('deactivate clears activation, cached config and queued events', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl } = fakeFetch([
        res(200, ACTIVATION_BODY),
        res(200, { config: { version: 1 }, quota: quota() }, { etag: 'e1' }),
      ]);
      const client = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: CLOUD_BASE,
        fetch: fetchImpl,
        secretAdapter: fakeAdapter(),
        autoFlush: false,
      });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });
      await client.syncConfig();
      client.enqueueEvent({ type: 'book_created' });
      expect(client.getCachedConfig()).not.toBeNull();

      client.deactivate();
      expect(client.isActivated()).toBe(false);
      expect(client.getStatus().activated).toBe(false);
      expect(client.getCachedConfig()).toBeNull();
      expect(client.enqueueEvent({ type: 'book_created' })).toBeNull();
      expect(readJsonFile(join(dir, 'cloud-activation.json'))).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CloudClient syncConfig', () => {
  it('sends If-None-Match and keeps the cached config on 304', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl, calls } = fakeFetch([
        res(200, ACTIVATION_BODY),
        res(200, { config: { version: 7, feature: 'on' }, quota: quota(2) }, { etag: 'W/"v7"' }),
        res(304, null),
      ]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });

      const first = await client.syncConfig();
      expect(first?.config).toEqual({ version: 7, feature: 'on' });
      expect(first?.etag).toBe('W/"v7"');
      expect(calls[1].headers.Authorization).toBe('Bearer bb_inst_secret_token');

      const second = await client.syncConfig();
      expect(calls[2].headers['If-None-Match']).toBe('W/"v7"');
      expect(second?.config).toEqual({ version: 7, feature: 'on' });
      expect(second?.quota?.books.used).toBe(2);
      expect(client.getStatus().configVersion).toBe(7);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to the cached config when the network fails', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl } = fakeFetch([
        res(200, ACTIVATION_BODY),
        res(200, { config: { version: 2 }, quota: quota() }, { etag: 'e2' }),
      ]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });
      await client.syncConfig();

      const offline = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: CLOUD_BASE,
        fetch: async () => {
          throw new Error('ENOTFOUND');
        },
        secretAdapter: fakeAdapter(),
      });
      const cached = await offline.syncConfig();
      expect(cached?.config).toEqual({ version: 2 });
      expect(cached?.etag).toBe('e2');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('marks the installation revoked on 403 and surfaces CloudRevokedError', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl } = fakeFetch([res(200, ACTIVATION_BODY), res(403, { error: { code: 'revoked' } })]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });
      await expect(client.syncConfig()).rejects.toBeInstanceOf(CloudRevokedError);
      expect(client.getStatus().revoked).toBe(true);

      const reopened = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      expect(reopened.getStatus().revoked).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CloudClient generate & compileSkill', () => {
  it('returns the result with quota and updates the cached quota', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl, calls } = fakeFetch([
        res(200, ACTIVATION_BODY),
        res(200, { text: 'story text', quota: quota(3) }),
      ]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });

      const result = await client.generate({ task: 'story', bookId: 'b1', idempotencyKey: 'book-b1-story-single-initial', messages: [{ role: 'user', content: 'hi' }] });
      expect(result.text).toBe('story text');
      expect(result.quota?.books.used).toBe(3);
      expect(client.getStatus().quota?.books.used).toBe(3);
      expect(calls[1].url).toBe('https://x.dev/generate');
      expect(calls[1].headers.Authorization).toBe('Bearer bb_inst_secret_token');
      expect(calls[1].headers['X-Idempotency-Key']).toBe('book-b1-story-single-initial');
      expect(calls[1].body).toEqual({ task: 'story', bookId: 'b1', idempotencyKey: 'book-b1-story-single-initial', messages: [{ role: 'user', content: 'hi' }] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('surfaces CloudQuotaError with quota details on 429', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl } = fakeFetch([
        res(200, ACTIVATION_BODY),
        res(429, {
          error: { code: 'quota_exceeded', message: 'Daily book limit reached' },
          quota: quota(5, 5),
        }),
      ]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });

      const error = await client.generate({ task: 'story' }).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(CloudQuotaError);
      expect((error as CloudQuotaError).message).toBe('Daily book limit reached');
      expect((error as CloudQuotaError).quota?.books).toEqual({ used: 5, limit: 5 });
      expect(client.getStatus().quota?.books.used).toBe(5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('builds a friendly quota message when the server sends none', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl } = fakeFetch([res(200, ACTIVATION_BODY), res(429, { quota: quota(5, 5) })]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });
      const error = await client.generate({ task: 'cover', prompt: 'a fox' }).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(CloudQuotaError);
      expect((error as CloudQuotaError).message).toContain('5/5');
      expect((error as CloudQuotaError).message).toContain('2026-11-30T00:00:00Z');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('marks revoked and throws CloudRevokedError on 403 generate', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl } = fakeFetch([res(200, ACTIVATION_BODY), res(403, {})]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });
      await expect(client.generate({ task: 'outline' })).rejects.toBeInstanceOf(CloudRevokedError);
      expect(client.getStatus().revoked).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('compiles skills via POST /skills/compile', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl, calls } = fakeFetch([
        res(200, ACTIVATION_BODY),
        res(200, { skillId: 'sk_1', compiled: '# Compiled', model: 'qwen-plus', quota: quota(1) }),
      ]);
      const client = new CloudClient({ userDataDir: dir, apiBaseUrl: CLOUD_BASE, fetch: fetchImpl, secretAdapter: fakeAdapter() });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });
      const result = await client.compileSkill('raw skill text');
      expect(result).toEqual({ skillId: 'sk_1', compiled: '# Compiled', model: 'qwen-plus', quota: quota(1) });
      expect(calls[1].url).toBe('https://x.dev/skills/compile');
      expect(calls[1].body).toEqual({ rawText: 'raw skill text' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('requires activation before generate', async () => {
    const dir = tempDir();
    try {
      const client = new CloudClient({
        userDataDir: dir,
        fetch: async () => {
          throw new Error('should not be called');
        },
        secretAdapter: fakeAdapter(),
      });
      await expect(client.generate({ task: 'story' })).rejects.toThrow(/not activated/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses SSE heartbeats and result frame on POST /generate', async () => {
    const dir = tempDir();
    try {
      const encoder = new TextEncoder();
      const sseStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(': connected\n\n'));
          controller.enqueue(encoder.encode(': keepalive\n\n'));
          controller.enqueue(
            encoder.encode(`event: result\ndata: ${JSON.stringify({ text: 'streamed story', quota: quota(2) })}\n\n`),
          );
          controller.close();
        },
      });
      const sseResponse = {
        status: 200,
        ok: true,
        headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
        json: async () => {
          throw new Error('SSE should not call json()');
        },
        text: async () => '',
        body: sseStream,
      };
      const { fetchImpl, calls } = fakeFetch([res(200, ACTIVATION_BODY), sseResponse]);
      const client = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: CLOUD_BASE,
        fetch: fetchImpl,
        secretAdapter: fakeAdapter(),
        sleep: async () => {},
      });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });

      const result = await client.generate({
        task: 'story',
        bookId: 'b1',
        idempotencyKey: 'book-b1:story:initial',
      });
      expect(result.text).toBe('streamed story');
      expect(result.quota?.books.used).toBe(2);
      expect(calls[1].headers.Accept).toContain('text/event-stream');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('recovers completed generation via GET /generate when SSE disconnects early', async () => {
    const dir = tempDir();
    try {
      const encoder = new TextEncoder();
      const truncatedStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(': connected\n\n: keepalive\n\n'));
          controller.close();
        },
      });
      const truncatedResponse = {
        status: 200,
        ok: true,
        headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
        json: async () => ({}),
        text: async () => '',
        body: truncatedStream,
      };
      const { fetchImpl, calls } = fakeFetch([
        res(200, ACTIVATION_BODY),
        truncatedResponse,
        res(202, { status: 'running', idempotencyKey: 'book-b1:story:initial', pollAfterMs: 500 }),
        res(200, { status: 'completed', text: 'recovered story', quota: quota(4) }),
      ]);
      const client = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: CLOUD_BASE,
        fetch: fetchImpl,
        secretAdapter: fakeAdapter(),
        sleep: async () => {},
      });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });

      const result = await client.generate({
        task: 'story',
        bookId: 'b1',
        idempotencyKey: 'book-b1:story:initial',
      });
      expect(result.text).toBe('recovered story');
      expect(result.quota?.books.used).toBe(4);
      expect(calls).toHaveLength(4);
      expect(calls[2].method).toBe('GET');
      expect(calls[2].url).toBe('https://x.dev/generate?idempotencyKey=book-b1%3Astory%3Ainitial');
      expect(calls[3].method).toBe('GET');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('maps SSE event: error frames to CloudQuotaError and CloudRevokedError', async () => {
    const dir = tempDir();
    try {
      const sseError = (payload: Record<string, unknown>) => ({
        status: 200,
        ok: true,
        headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
        json: async () => ({}),
        text: async () => `: connected\n\nevent: error\ndata: ${JSON.stringify(payload)}\n\n`,
      });
      const { fetchImpl } = fakeFetch([
        res(200, ACTIVATION_BODY),
        sseError({ status: 429, error: { code: 'quota_exceeded', message: 'Daily limit hit' }, quota: quota(5, 5) }),
        sseError({ status: 403, error: { code: 'revoked', message: 'Revoked' } }),
      ]);
      const client = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: CLOUD_BASE,
        fetch: fetchImpl,
        secretAdapter: fakeAdapter(),
        sleep: async () => {},
      });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });

      await expect(client.generate({ task: 'story', bookId: 'b1' })).rejects.toBeInstanceOf(CloudQuotaError);
      await expect(client.generate({ task: 'story', bookId: 'b1' })).rejects.toBeInstanceOf(CloudRevokedError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CloudClient telemetry', () => {
  it('enqueues events with installation metadata and flushes them in batches', async () => {
    const dir = tempDir();
    try {
      const { fetchImpl, calls } = fakeFetch([
        res(200, ACTIVATION_BODY),
        res(200, { inserted: 2, duplicates: 0 }),
      ]);
      const client = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: CLOUD_BASE,
        fetch: fetchImpl,
        secretAdapter: fakeAdapter(),
        appVersion: '1.0.15',
        os: 'darwin',
        autoFlush: false,
      });
      await client.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });

      expect(client.enqueueEvent({ type: 'book_created', payload: { pages: 8 } })).not.toBeNull();
      expect(client.enqueueEvent({ type: 'tts_played' })).not.toBeNull();
      expect(client.enqueueEvent({ type: 'ignored_before_activation' })).not.toBeNull();

      const result = await client.flushEvents();
      expect(result.sent).toBe(3);
      expect(result.remaining).toBe(0);
      expect(calls[1].url).toBe('https://x.dev/events');
      expect(calls[1].headers.Authorization).toBe('Bearer bb_inst_secret_token');
      const body = calls[1].body as { events: Array<{ installationId: string; mode?: string; appVersion: string; os: string }> };
      expect(body.events).toHaveLength(3);
      expect(body.events[0].installationId).toBe('inst_1');
      expect(body.events[0].mode).toBeUndefined();
      expect(body.events[0].appVersion).toBe('1.0.15');
      expect(body.events[0].os).toBe('darwin');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not queue events before activation', () => {
    const dir = tempDir();
    try {
      const client = new CloudClient({
        userDataDir: dir,
        fetch: async () => {
          throw new Error('should not be called');
        },
        secretAdapter: fakeAdapter(),
      });
      expect(client.enqueueEvent({ type: 'book_created' })).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('routes requests and re-activation to the build apiBaseUrl even when cloud-activation.json holds a legacy URL', async () => {
    const dir = tempDir();
    try {
      const oldFetch = fakeFetch([res(200, ACTIVATION_BODY)]);
      const oldClient = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: 'https://old-gen2.example.com',
        fetch: oldFetch.fetchImpl,
        secretAdapter: fakeAdapter(),
        autoFlush: false,
      });
      await oldClient.activate({ code: 'BUSHI-TEACH-1234', displayName: 'Room 3B', email: 'owner@example.com' });
      expect(oldClient.isActivated()).toBe(true);

      const newFetch = fakeFetch([
        res(401, { error: { code: 'invalid_token', message: 'Unknown token' } }),
        res(200, ACTIVATION_BODY),
        res(200, { ok: true }),
      ]);
      const upgradedClient = new CloudClient({
        userDataDir: dir,
        apiBaseUrl: 'https://bushi-books.amplify.app',
        fetch: newFetch.fetchImpl,
        secretAdapter: fakeAdapter(),
        autoFlush: false,
      });

      // syncConfig hits the new endpoint (not the stale FRA URL) and marks old token revoked on 401
      await expect(upgradedClient.syncConfig()).rejects.toBeInstanceOf(CloudRevokedError);
      expect(newFetch.calls[0].url).toBe('https://bushi-books.amplify.app/config');
      expect(upgradedClient.getStatus().revoked).toBe(true);

      // Re-activating hits the new endpoint and updates stored apiBaseUrl
      await upgradedClient.activate({ code: 'BUSHI-NEW-5678', displayName: 'Room 3B', email: 'owner@example.com' });
      expect(newFetch.calls[1].url).toBe('https://bushi-books.amplify.app/activate');
      expect(upgradedClient.getStatus().apiBaseUrl).toBe('https://bushi-books.amplify.app');

      // Subsequent feedback also hits the new endpoint
      await upgradedClient.submitFeedback({
        type: 'issue',
        message: 'hello',
        screen: 'home',
        language: 'en',
      });
      expect(newFetch.calls[2].url).toBe('https://bushi-books.amplify.app/feedback');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});