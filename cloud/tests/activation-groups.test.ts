import { describe, expect, it } from 'vitest';
import { sha256 } from '../amplify/functions/api/core/crypto';
import { InMemoryBushiStore } from '../amplify/functions/api/core/store';
import type { ActivationCodeRecord, InstallationRecord } from '../amplify/functions/api/core/types';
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

async function issueCode(handler: ReturnType<typeof createHandler>, body: Record<string, unknown> = {}) {
  const res = await handler(makeEvent({ method: 'POST', path: '/admin/codes', admin: true, body: { label: 'Family 1', dailyBookLimit: 3, ...body } }));
  expect(res.statusCode).toBe(201);
  return parse<{ code: string; codeId: string; activationGroupId: string }>(res);
}

async function activate(handler: ReturnType<typeof createHandler>, code: string, displayName: string) {
  const res = await handler(makeEvent({ method: 'POST', path: '/activate', body: { code, displayName, email: 'organizer@example.com' } }));
  return { res, body: parse<{ installationId: string; token: string; activationGroupId: string }>(res) };
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function generate(handler: ReturnType<typeof createHandler>, token: string, task: string, bookId: string) {
  return handler(makeEvent({
    method: 'POST',
    path: '/generate',
    headers: auth(token),
    body: { task, bookId, messages: [{ role: 'user', content: 'A short story.' }] },
  }));
}

describe('activation groups and reusable codes', () => {
  it('requires a display name and never stores the plaintext code', async () => {
    const { store, handler } = setup();
    const { code, codeId } = await issueCode(handler);
    const missing = await handler(makeEvent({ method: 'POST', path: '/activate', body: { code } }));
    expect(missing.statusCode).toBe(400);
    expect(parse<{ error: { code: string } }>(missing).error.code).toBe('invalid_display_name');

    const stored = await store.getActivationCode(codeId);
    expect(stored?.codeHash).toBe(sha256(code));
    expect(JSON.stringify(stored)).not.toContain(code);
  });

  it('shares one group allowance across devices instead of multiplying it', async () => {
    const { handler } = setup();
    const { code } = await issueCode(handler, { dailyBookLimit: 2 });
    const first = await activate(handler, code, 'Device A');
    const second = await activate(handler, code, 'Device B');
    expect(first.res.statusCode).toBe(200);
    expect(second.res.statusCode).toBe(200);

    expect((await generate(handler, first.body.token, 'outline', 'book-1')).statusCode).toBe(200);
    expect((await generate(handler, second.body.token, 'outline', 'book-2')).statusCode).toBe(200);
    const blocked = await generate(handler, first.body.token, 'outline', 'book-3');
    expect(blocked.statusCode).toBe(429);
    expect(parse<{ quota: { books: { used: number; limit: number } } }>(blocked).quota.books).toEqual({ used: 2, limit: 2 });

    // Retrying a book already counted today stays idempotent on either device.
    expect((await generate(handler, second.body.token, 'story', 'book-1')).statusCode).toBe(200);
  });

  it('pausing new redemptions blocks a third device while the first two keep working', async () => {
    const { handler } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const first = await activate(handler, code, 'Device A');
    const second = await activate(handler, code, 'Device B');

    const pause = await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { redemptionsPaused: true },
    }));
    expect(pause.statusCode).toBe(200);

    const third = await activate(handler, code, 'Device C');
    expect(third.res.statusCode).toBe(409);
    expect(parse<{ error: { code: string } }>(third.res).error.code).toBe('redemptions_paused');

    expect((await generate(handler, first.body.token, 'outline', 'book-a')).statusCode).toBe(200);
    expect((await generate(handler, second.body.token, 'outline', 'book-b')).statusCode).toBe(200);

    const resume = await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { redemptionsPaused: false },
    }));
    expect(resume.statusCode).toBe(200);
    expect((await activate(handler, code, 'Device C')).res.statusCode).toBe(200);
  });

  it('pauses a single leaked code without revoking its active devices', async () => {
    const { handler } = setup();
    const { code, codeId } = await issueCode(handler);
    const first = await activate(handler, code, 'Device A');
    const pause = await handler(makeEvent({ method: 'PUT', path: `/admin/codes/${codeId}`, admin: true, body: { redemptionsPaused: true } }));
    expect(pause.statusCode).toBe(200);
    expect((await activate(handler, code, 'Device B')).res.statusCode).toBe(409);
    expect((await generate(handler, first.body.token, 'outline', 'book-a')).statusCode).toBe(200);
  });

  it('revokes one installation without touching the others', async () => {
    const { handler } = setup();
    const { code } = await issueCode(handler);
    const first = await activate(handler, code, 'Device A');
    const second = await activate(handler, code, 'Device B');

    const revoke = await handler(makeEvent({
      method: 'PUT',
      path: `/admin/installations/${first.body.installationId}`,
      admin: true,
      body: { revoked: true },
    }));
    expect(revoke.statusCode).toBe(200);

    const denied = await generate(handler, first.body.token, 'outline', 'book-a');
    expect(denied.statusCode).toBe(403);
    expect(parse<{ error: { code: string } }>(denied).error.code).toBe('revoked');
    expect((await generate(handler, second.body.token, 'outline', 'book-b')).statusCode).toBe(200);
  });

  it('revoking the group returns every linked device to read-only', async () => {
    const { handler } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const first = await activate(handler, code, 'Device A');
    const second = await activate(handler, code, 'Device B');

    const revoke = await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { revoked: true },
    }));
    expect(revoke.statusCode).toBe(200);

    for (const device of [first, second]) {
      const res = await generate(handler, device.body.token, 'outline', 'book-x');
      expect(res.statusCode).toBe(403);
      expect(parse<{ error: { code: string } }>(res).error.code).toBe('group_revoked');
    }
    expect((await activate(handler, code, 'Device C')).res.statusCode).toBe(409);
  });

  it('rotating a compromised code blocks the old code and keeps valid installations', async () => {
    const { handler } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const existing = await activate(handler, code, 'Device A');

    const rotate = await handler(makeEvent({ method: 'POST', path: `/admin/groups/${activationGroupId}/rotate`, admin: true }));
    expect(rotate.statusCode).toBe(201);
    const rotated = parse<{ code: string }>(rotate);
    expect(rotated.code).not.toBe(code);

    expect((await activate(handler, code, 'Device B')).res.statusCode).toBe(409);
    expect((await activate(handler, rotated.code, 'Device B')).res.statusCode).toBe(200);
    expect((await generate(handler, existing.body.token, 'outline', 'book-a')).statusCode).toBe(200);
  });

  it('throttles repeated redemption attempts for one code', async () => {
    const { handler } = setup();
    const { code } = await issueCode(handler);
    let last: ApiResult | null = null;
    for (let i = 0; i < 31; i += 1) {
      last = (await activate(handler, code, `Device ${i}`)).res;
    }
    expect(last?.statusCode).toBe(429);
    expect(parse<{ error: { code: string } }>(last!).error.code).toBe('too_many_redemptions');
  });

  it('exposes a 1-to-many Group to Installations hierarchy with code status', async () => {
    const { handler } = setup();
    const { code, activationGroupId } = await issueCode(handler, { label: 'Al-Noor Family' });
    await activate(handler, code, 'Device A');
    await activate(handler, code, 'Device B');
    await handler(makeEvent({ method: 'PUT', path: `/admin/groups/${activationGroupId}`, admin: true, body: { redemptionsPaused: true } }));

    const summary = await handler(makeEvent({ method: 'GET', path: '/admin/summary', admin: true }));
    expect(summary.statusCode).toBe(200);
    const body = parse<{
      groups: {
        total: number;
        paused: number;
        list: Array<{
          activationGroupId: string;
          label: string;
          redemptionsPaused: boolean;
          installationCount: number;
          codes: Array<{ codePreview: string; redemptionsPaused?: boolean }>;
          installations: Array<{ displayName?: string; tokenHash?: string }>;
        }>;
      };
    }>(summary);
    expect(body.groups.total).toBe(1);
    expect(body.groups.paused).toBe(1);
    const group = body.groups.list[0];
    expect(group.activationGroupId).toBe(activationGroupId);
    expect(group.label).toBe('Al-Noor Family');
    expect(group.installationCount).toBe(2);
    expect(group.codes).toHaveLength(1);
    expect(group.installations.map((i) => i.displayName).sort()).toEqual(['Device A', 'Device B']);
    expect(JSON.stringify(body)).not.toContain('tokenHash');
    expect(JSON.stringify(body)).not.toContain(code);
  });
});

describe('pilot compatibility', () => {
  function seedLegacy(store: InMemoryBushiStore) {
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
    return { token, installation, code };
  }

  it('keeps a legacy credential, limits and daily quota working through migration', async () => {
    const { store, handler } = setup();
    const { token, installation, code } = seedLegacy(store);
    await store.putInstallation(installation);
    await store.putActivationCode(code);
    // Usage already recorded today under the pilot installation key.
    await store.reserveBookSlot('inst_legacy', 'book-old', 4, '2026-11-30');

    const config = await handler(makeEvent({ method: 'GET', path: '/config', headers: auth(token) }));
    expect(config.statusCode).toBe(200);
    const body = parse<{ quota: { books: { used: number; limit: number } }; config: { capabilities: Record<string, boolean> } }>(config);
    expect(body.quota.books).toEqual({ used: 1, limit: 4 });
    expect(body.config.capabilities.canGenerateStories).toBe(true);
    expect(body.config.capabilities.developerModeEnabled).toBe(false);

    const migrated = await store.getInstallation('inst_legacy');
    expect(migrated?.activationGroupId).toBe('inst_legacy');
    const group = await store.getActivationGroup('inst_legacy');
    expect(group?.legacy).toBe(true);
    expect(group?.redemptionsPaused).toBe(true);
    expect(group?.dailySecondaryLimit).toBe(12);

    // The already-redeemed pilot code must not become shareable.
    const reuse = await handler(makeEvent({ method: 'POST', path: '/activate', body: { code: 'BUSHI-OLD1-CODE', displayName: 'Another device', email: 'organizer@example.com' } }));
    expect(reuse.statusCode).toBe(409);
    expect((await generate(handler, token, 'outline', 'book-old')).statusCode).toBe(200);
  });

  it('links a legacy code to its installation group in the admin hierarchy', async () => {
    const { store, handler } = setup();
    const { token, installation, code } = seedLegacy(store);
    await store.putInstallation(installation);
    await store.putActivationCode(code);
    await handler(makeEvent({ method: 'GET', path: '/config', headers: auth(token) }));

    const summary = await handler(makeEvent({ method: 'GET', path: '/admin/summary', admin: true }));
    const body = parse<{ groups: { list: Array<{ activationGroupId: string; codes: unknown[]; installations: unknown[] }> } }>(summary);
    expect(body.groups.list).toHaveLength(1);
    expect(body.groups.list[0].codes).toHaveLength(1);
    expect(body.groups.list[0].installations).toHaveLength(1);
  });

  it('lets Admin enable Developer Mode for one activation and one device', async () => {
    const { handler } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const first = await activate(handler, code, 'Device A');
    const second = await activate(handler, code, 'Device B');

    const configFor = async (token: string) =>
      parse<{ config: { capabilities: { developerModeEnabled: boolean } } }>(
        await handler(makeEvent({ method: 'GET', path: '/config', headers: auth(token) })),
      ).config.capabilities.developerModeEnabled;

    expect(await configFor(first.body.token)).toBe(false);
    await handler(makeEvent({ method: 'PUT', path: `/admin/groups/${activationGroupId}`, admin: true, body: { developerModeEnabled: true } }));
    expect(await configFor(first.body.token)).toBe(true);
    expect(await configFor(second.body.token)).toBe(true);

    await handler(makeEvent({ method: 'PUT', path: `/admin/installations/${second.body.installationId}`, admin: true, body: { developerModeEnabled: false } }));
    expect(await configFor(first.body.token)).toBe(true);
    expect(await configFor(second.body.token)).toBe(false);
  });
});

describe('code rotation respects group redemption state', () => {
  it('keeps a paused group paused after rotation, then accepts devices once resumed', async () => {
    const { store, handler } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const first = await activate(handler, code, 'Device A');
    expect(first.res.statusCode).toBe(200);

    const pause = await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { redemptionsPaused: true },
    }));
    expect(pause.statusCode).toBe(200);

    const rotate = await handler(makeEvent({ method: 'POST', path: `/admin/groups/${activationGroupId}/rotate`, admin: true }));
    expect(rotate.statusCode).toBe(201);
    const rotated = parse<{ code: string; codeId: string }>(rotate);
    expect(rotated.code).not.toBe(code);

    const rotatedRecord = await store.getActivationCode(rotated.codeId);
    expect(rotatedRecord?.redemptionsPaused).toBe(true);

    const blocked = await activate(handler, rotated.code, 'Device B');
    expect(blocked.res.statusCode).toBe(409);
    expect(parse<{ error: { code: string } }>(blocked.res).error.code).toBe('redemptions_paused');

    const oldCode = await activate(handler, code, 'Device C');
    expect(oldCode.res.statusCode).toBe(409);
    expect(parse<{ error: { code: string } }>(oldCode.res).error.code).toBe('code_revoked');

    const resume = await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { redemptionsPaused: false },
    }));
    expect(resume.statusCode).toBe(200);

    const accepted = await activate(handler, rotated.code, 'Device B');
    expect(accepted.res.statusCode).toBe(200);
    expect(accepted.body.activationGroupId).toBe(activationGroupId);
  });

  it('cannot bypass group revocation by rotating the code', async () => {
    const { handler } = setup();
    const { code, activationGroupId } = await issueCode(handler);
    const first = await activate(handler, code, 'Device A');
    expect(first.res.statusCode).toBe(200);

    const revoke = await handler(makeEvent({
      method: 'PUT',
      path: `/admin/groups/${activationGroupId}`,
      admin: true,
      body: { revoked: true },
    }));
    expect(revoke.statusCode).toBe(200);

    const rotate = await handler(makeEvent({ method: 'POST', path: `/admin/groups/${activationGroupId}/rotate`, admin: true }));
    expect(rotate.statusCode).toBe(201);
    const rotated = parse<{ code: string }>(rotate);

    const blocked = await activate(handler, rotated.code, 'Device B');
    expect(blocked.res.statusCode).toBe(409);
    expect(parse<{ error: { code: string } }>(blocked.res).error.code).toBe('code_revoked');
  });
});