import { describe, expect, it } from 'vitest';
import { redactObject, redactText, sha256 } from '../amplify/functions/api/core/crypto';
import { InMemoryBushiStore } from '../amplify/functions/api/core/store';
import type { ActivationCodeRecord, InstallationRecord, StoredTelemetryEvent, TeacherSkillLogRecord, UsageLogRecord } from '../amplify/functions/api/core/types';
import { createHandler, type ApiEvent, type ApiResult } from '../amplify/functions/api/handler';
import type { ProviderClient, ProviderGenerateResult } from '../amplify/functions/api/core/provider';

const ADMIN_CLAIMS = { email: 'owner@example.com', sub: 'cognito-sub-1' };
const NOW = new Date('2026-11-30T10:00:00.000Z');

function mockProvider(): ProviderClient {
  return {
    async execute(req, routing): Promise<ProviderGenerateResult> {
      return {
        model: routing.storyModel,
        text: `Generated ${req.task}`,
        inputTokens: 10,
        outputTokens: 20,
        cachedTokens: 0,
      };
    },
  };
}

function makeEvent(options: {
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  admin?: boolean;
}): ApiEvent {
  return {
    rawPath: options.path,
    headers: options.headers,
    body: options.body === undefined ? null : JSON.stringify(options.body),
    requestContext: {
      http: { method: options.method },
      ...(options.admin ? { authorizer: { jwt: { claims: ADMIN_CLAIMS } } } : {}),
    },
  };
}

function parse<T = Record<string, unknown>>(res: ApiResult): T {
  return JSON.parse(res.body ?? '{}') as T;
}

function setup() {
  const store = new InMemoryBushiStore();
  const handler = createHandler({ store, provider: mockProvider(), now: () => NOW });
  return { store, handler };
}

async function issueCode(handler: ReturnType<typeof createHandler>) {
  const res = await handler(makeEvent({ method: 'POST', path: '/admin/codes', admin: true, body: { label: 'Family 1', dailyBookLimit: 3 } }));
  expect(res.statusCode).toBe(201);
  return parse<{ code: string; codeId: string; activationGroupId: string }>(res);
}

async function activate(handler: ReturnType<typeof createHandler>, code: string, email: unknown, displayName = 'Device A') {
  const res = await handler(makeEvent({ method: 'POST', path: '/activate', body: { code, displayName, email } }));
  return { res, body: parse<{ installationId: string; token: string; activationGroupId: string }>(res) };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

describe('activation contact email', () => {
  it('rejects activation when the email is missing, empty, or not a string', async () => {
    const { store, handler } = setup();
    const { code, codeId } = await issueCode(handler);

    for (const email of [undefined, null, 42, '', '   ']) {
      const res = await handler(makeEvent({ method: 'POST', path: '/activate', body: { code, displayName: 'Device A', ...(email === undefined ? {} : { email }) } }));
      expect(res.statusCode).toBe(400);
      expect(parse<{ error: { code: string } }>(res).error.code).toBe('invalid_email');
    }

    // No installation or redemption is recorded for rejected input.
    expect(await store.listInstallations()).toHaveLength(0);
    expect((await store.getActivationCode(codeId))?.redemptionCount ?? 0).toBe(0);
  });

  it('rejects malformed emails with invalid_email', async () => {
    const { handler } = setup();
    const { code } = await issueCode(handler);
    const malformed = [
      'not-an-email',
      'a@b',
      'a@example.c',
      'a b@example.com',
      'a@@example.com',
      '@example.com',
      'a@',
      'a@-example.com',
      'a@example-.com',
      'a@example..com',
      'a@.example.com',
      'a@exam_ple.com',
      `${'a'.repeat(65)}@example.com`,
      `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`, // 260 chars total
    ];
    for (const email of malformed) {
      const { res } = await activate(handler, code, email);
      expect(res.statusCode).toBe(400);
      expect(parse<{ error: { code: string } }>(res).error.code).toBe('invalid_email');
    }
  });

  it('stores a trimmed, lowercased email and keeps it out of the client activation response', async () => {
    const { store, handler } = setup();
    const { code } = await issueCode(handler);
    const { res, body } = await activate(handler, code, '  Organizer@Example.COM  ');
    expect(res.statusCode).toBe(200);

    const stored = await store.getInstallation(body.installationId);
    expect(stored?.email).toBe('organizer@example.com');
    expect(JSON.stringify(parse(res))).not.toContain('organizer@example.com');
  });

  it('exposes the email in admin summary device rows and patch responses, never in client /config', async () => {
    const { handler } = setup();
    const { code } = await issueCode(handler);
    const { body } = await activate(handler, code, 'organizer@example.com');

    const summary = await handler(makeEvent({ method: 'GET', path: '/admin/summary', admin: true }));
    expect(summary.statusCode).toBe(200);
    const summaryBody = parse<{ groups: { list: Array<{ installations: Array<{ installationId: string; email?: string }> }> } }>(summary);
    const row = summaryBody.groups.list[0].installations.find((i) => i.installationId === body.installationId);
    expect(row?.email).toBe('organizer@example.com');

    const patch = await handler(makeEvent({ method: 'PUT', path: `/admin/installations/${body.installationId}`, admin: true, body: { label: 'Renamed' } }));
    expect(patch.statusCode).toBe(200);
    expect(parse<{ installation: { email?: string } }>(patch).installation.email).toBe('organizer@example.com');

    const config = await handler(makeEvent({ method: 'GET', path: '/config', headers: auth(body.token) }));
    expect(config.statusCode).toBe(200);
    expect(JSON.stringify(parse(config))).not.toContain('organizer@example.com');
  });

  it('redacts emails from telemetry event types and payloads server-side', async () => {
    const { store, handler } = setup();
    const { code } = await issueCode(handler);
    const { body } = await activate(handler, code, 'organizer@example.com');

    const res = await handler(makeEvent({
      method: 'POST',
      path: '/events',
      headers: auth(body.token),
      body: {
        events: [
          {
            eventId: 'ev-email-1',
            type: 'support.request organizer@example.com',
            timestamp: '2026-11-30T09:55:00.000Z',
            payload: {
              message: 'Reach me at Organizer@Example.com please',
              nested: { contact: 'deep@example.com' },
              list: ['array@example.com'],
              email: 'not-even-an-email',
            },
          },
        ],
      },
    }));
    expect(res.statusCode).toBe(200);

    const stored = await store.listTelemetryEvents();
    expect(stored).toHaveLength(1);
    const serialized = JSON.stringify(stored[0]);
    for (const leak of ['organizer@example.com', 'Organizer@Example.com', 'deep@example.com', 'array@example.com', 'not-even-an-email']) {
      expect(serialized).not.toContain(leak);
    }
    expect(stored[0].type).toContain('[REDACTED]');
    expect(stored[0].payload?.message).toBe('Reach me at [REDACTED] please');

    expect(redactText('write to a.b+tag@sub.example.co.uk now')).toBe('write to [REDACTED] now');
    expect(redactObject({ contactEmail: 'x@y.com' })).toEqual({ contactEmail: '[REDACTED]' });
  });

  it('admin export never leaks emails, even from pilot-era events stored before redaction', async () => {
    const { store, handler } = setup();
    const { code } = await issueCode(handler);
    const { body } = await activate(handler, code, 'organizer@example.com');

    const legacyEvent: StoredTelemetryEvent = {
      eventId: 'ev-legacy',
      type: 'support.request legacy@example.com',
      timestamp: '2026-01-01T00:00:00.000Z',
      installationId: body.installationId,
      activationGroupId: body.activationGroupId,
      receivedAt: '2026-01-01T00:00:00.000Z',
      payload: { message: 'old contact legacy@example.com', email: 'legacy@example.com' },
    };
    await store.putTelemetryEvents([legacyEvent]);

    const exportRes = await handler(makeEvent({ method: 'GET', path: '/admin/export', admin: true }));
    expect(exportRes.statusCode).toBe(200);
    const exported = parse<{ telemetry: StoredTelemetryEvent[] }>(exportRes);
    expect(exported.telemetry).toHaveLength(1);
    expect(JSON.stringify(exported.telemetry)).not.toContain('legacy@example.com');
  });

  it('lets the owner correct the email with the same validation as activation', async () => {
    const { store, handler } = setup();
    const { code } = await issueCode(handler);
    const { body } = await activate(handler, code, 'first@example.com');
    const path = `/admin/installations/${body.installationId}`;

    const ok = await handler(makeEvent({ method: 'PUT', path, admin: true, body: { email: '  Corrected@Example.COM ' } }));
    expect(ok.statusCode).toBe(200);
    expect(parse<{ installation: { email?: string } }>(ok).installation.email).toBe('corrected@example.com');
    expect((await store.getInstallation(body.installationId))?.email).toBe('corrected@example.com');

    for (const email of ['bad', '', 42, 'a@b']) {
      const bad = await handler(makeEvent({ method: 'PUT', path, admin: true, body: { email } }));
      expect(bad.statusCode).toBe(400);
      expect(parse<{ error: { code: string } }>(bad).error.code).toBe('invalid_email');
    }
    expect((await store.getInstallation(body.installationId))?.email).toBe('corrected@example.com');
  });

  it('keeps pilot installations without an email fully working', async () => {
    const { store, handler } = setup();
    const token = 'bb_inst_legacy_secret';
    const installation: InstallationRecord = {
      installationId: 'inst_legacy',
      tokenHash: sha256(token),
      label: 'Room 3B',
      mode: 'teacher',
      dailyBookLimit: 4,
      dailySecondaryLimit: 12,
      revoked: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const code: ActivationCodeRecord = {
      codeHash: sha256('BUSHI-OLD1-CODE'),
      codePreview: 'BUSHI-****-CODE',
      label: 'Room 3B',
      mode: 'teacher',
      dailyBookLimit: 4,
      createdAt: '2026-01-01T00:00:00.000Z',
      redeemedAt: '2026-01-01T00:00:00.000Z',
      installationId: 'inst_legacy',
    };
    await store.putInstallation(installation);
    await store.putActivationCode(code);

    const config = await handler(makeEvent({ method: 'GET', path: '/config', headers: auth(token) }));
    expect(config.statusCode).toBe(200);

    const summary = await handler(makeEvent({ method: 'GET', path: '/admin/summary', admin: true }));
    expect(summary.statusCode).toBe(200);
    const summaryBody = parse<{ groups: { list: Array<{ installations: Array<{ installationId: string; email?: string }> }> } }>(summary);
    const row = summaryBody.groups.list[0].installations.find((i) => i.installationId === 'inst_legacy');
    expect(row).toBeDefined();
    expect(row?.email).toBeUndefined();
  });
});

describe('telemetry and admin export privacy', () => {
  async function activatedDevice(handler: ReturnType<typeof createHandler>) {
    const { code } = await issueCode(handler);
    const res = await handler(makeEvent({ method: 'POST', path: '/activate', body: { code, displayName: 'Device A', email: 'organizer@example.com' } }));
    expect(res.statusCode).toBe(200);
    return parse<{ installationId: string; token: string; activationGroupId: string }>(res);
  }

  it('drops prompt text, child data, and recordings from event payloads, including nested ones', async () => {
    const { store, handler } = setup();
    const device = await activatedDevice(handler);
    const res = await handler(makeEvent({
      method: 'POST',
      path: '/events',
      headers: { authorization: `Bearer ${device.token}` },
      body: {
        events: [{
          eventId: 'ev-privacy',
          type: 'skill.create',
          timestamp: NOW.toISOString(),
          payload: {
            skillId: 'skill-1',
            instruction: 'Always write about pirates and treasure',
            rawText: 'make a pirate skill',
            displayName: 'Sara',
            childName: 'Omar',
            age: 7,
            transcript: 'once upon a time',
            audioData: 'data:audio/webm;base64,AAAA',
            compiled: { title: 'Pirates', instruction: 'Always write about pirates', appliesTo: ['story'], ageBands: ['early'], languages: ['en'] },
            nested: [{ child_name: 'Layla', note: 'contact kid@example.com' }],
          },
        }],
      },
    }));
    expect(res.statusCode).toBe(200);
    const stored = await store.listTelemetryEvents();
    expect(stored).toHaveLength(1);
    const serialized = JSON.stringify(stored[0]);
    for (const leak of ['pirates and treasure', 'make a pirate skill', 'Sara', 'Omar', 'Layla', 'once upon a time', 'AAAA', 'kid@example.com', '"age"', '"instruction"', '"rawText"', '"displayName"', '"childName"', '"transcript"', '"audioData"']) {
      expect(serialized).not.toContain(leak);
    }
    expect(stored[0].payload?.skillId).toBe('skill-1');
    expect((stored[0].payload?.compiled as Record<string, unknown>)?.title).toBe('Pirates');

    const logs = await store.listTeacherSkillLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0].action).toBe('create');
    expect(logs[0].rawText).toBe('');
    expect(logs[0].compiled).toBeUndefined();
  });

  it('scrubs emails from legacy skill logs and usage errors in summary and export', async () => {
    const { store, handler } = setup();
    const device = await activatedDevice(handler);
    const legacyLog: TeacherSkillLogRecord = {
      logId: 'slog-legacy',
      installationId: device.installationId,
      installationLabel: 'Device A',
      mode: 'family',
      action: 'compile',
      skillId: 'skill-legacy',
      rawText: 'teach kindness, contact teacher@example.com for details',
      compiled: {
        title: 'Kindness',
        appliesTo: ['story'],
        ageBands: ['early'],
        languages: ['en'],
        instruction: 'Be kind. Questions: teacher@example.com',
        icon: 'heart',
        safetyFlags: [],
      },
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    await store.putTeacherSkillLog(legacyLog);
    const legacyUsage: UsageLogRecord = {
      usageId: 'use-legacy',
      installationId: device.installationId,
      utcDate: '2026-01-01',
      task: 'story',
      model: 'qwen3.8-flash',
      status: 'error',
      durationMs: 10,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      errorCode: 'provider_error',
      errorMessage: 'Rejected prompt from parent@example.com',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    await store.putUsageLog(legacyUsage);

    const summary = await handler(makeEvent({ method: 'GET', path: '/admin/summary', admin: true }));
    expect(summary.statusCode).toBe(200);
    const summaryText = JSON.stringify(parse(summary));
    expect(summaryText).not.toContain('teacher@example.com');
    expect(summaryText).not.toContain('parent@example.com');

    const exportRes = await handler(makeEvent({ method: 'GET', path: '/admin/export', admin: true }));
    expect(exportRes.statusCode).toBe(200);
    const exportText = JSON.stringify(parse(exportRes));
    expect(exportText).not.toContain('teacher@example.com');
    expect(exportText).not.toContain('parent@example.com');
    expect(exportText).toContain('Be kind.');
  });
});