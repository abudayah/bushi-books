import {
  generateActivationCode,
  generateId,
  generateInstallationToken,
  nextUtcResetIso,
  normalizeCode,
  redactObject,
  redactText,
  sha256,
  utcDateKey,
} from './core/crypto';
import { defaultServerConfig } from './core/defaults';
import { AlibabaProviderClient, resolveModelForTask } from './core/provider';
import type { ProviderClient, ProviderGenerateRequest } from './core/provider';
import { compileCustomSkill } from './core/skillsCompiler';
import { DynamoBushiStore } from './core/store';
import type { BushiStore } from './core/store';
import type {
  ActivationCodeRecord,
  AiTaskType,
  BuiltinSkillConfig,
  CompiledCustomSkill,
  InstallationMode,
  InstallationRecord,
  ServerConfig,
  StoredTelemetryEvent,
  TeacherSkillLogRecord,
  UsageLogRecord,
  VerifiedReferenceEntry,
} from './core/types';

// HTTP API (payload format 2.0) event/result shape, matching the HttpApi +
// HttpLambdaIntegration wiring in cloud/amplify/backend.ts. Structurally
// compatible with APIGatewayProxyEventV2 / APIGatewayProxyResultV2 from
// @types/aws-lambda, but declared locally so the Lambda bundle needs no extra dep.
export interface ApiEvent {
  rawPath: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext: {
    http: { method: string };
    authorizer?: { jwt?: { claims?: Record<string, unknown> } };
  };
}

export interface ApiResult {
  statusCode: number;
  headers?: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
}

export interface HandlerDeps {
  store: BushiStore;
  provider: ProviderClient;
  // Optional owner allowlist. API Gateway's Cognito authorizer already gates
  // /admin/*; when set, the JWT email must also be on this list.
  adminEmails?: string[];
  // Injectable clock for deterministic quota/UTC tests.
  now?: () => Date;
}

export interface QuotaBucket {
  used: number;
  limit: number;
}

export interface QuotaInfo {
  utcDate: string;
  resetsAt: string;
  books: QuotaBucket;
  secondary: QuotaBucket;
}

export interface QuotaErrorBody {
  error: { code: string; message: string };
  quota: QuotaInfo & { kind: 'books' | 'secondary'; message: string };
}

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'access-control-allow-headers': 'content-type,authorization,if-none-match,x-bushi-version',
  'access-control-expose-headers': 'etag',
};

const DEFAULT_DAILY_SECONDARY_LIMIT = 30;
const MAX_EVENT_BATCH = 200;
const BOOK_TASKS: AiTaskType[] = ['outline', 'story'];
const GENERATE_TASKS: AiTaskType[] = ['outline', 'story', 'cover', 'page_image', 'tts', 'explain'];
const SKILL_EVENT_RE = /^(?:custom_)?skill\.(create|update|delete|select|compile)$/;

function json(statusCode: number, body: unknown, extraHeaders: Record<string, string> = {}): ApiResult {
  return {
    statusCode,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS_HEADERS, ...extraHeaders },
    body: JSON.stringify(body),
  };
}

function error(statusCode: number, code: string, message: string): ApiResult {
  return json(statusCode, { error: { code, message } });
}

function notModified(etag: string): ApiResult {
  return { statusCode: 304, headers: { etag, ...CORS_HEADERS } };
}

function parseBody(event: ApiEvent): Record<string, unknown> | null {
  if (!event.body) return null;
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function getHeader(event: ApiEvent, name: string): string | undefined {
  const headers = event.headers;
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value;
  }
  return undefined;
}

function bearerToken(event: ApiEvent): string | null {
  const header = getHeader(event, 'authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

async function authenticate(event: ApiEvent, store: BushiStore): Promise<InstallationRecord | ApiResult> {
  const token = bearerToken(event);
  if (!token) return error(401, 'unauthorized', 'Missing bearer token.');
  const installation = await store.findInstallationByTokenHash(sha256(token));
  if (!installation) return error(401, 'unauthorized', 'Invalid bearer token.');
  if (installation.revoked) return error(403, 'revoked', 'This installation has been revoked.');
  return installation;
}

function configEtag(config: ServerConfig): string {
  return `"${sha256(`${config.version}:${config.updatedAt}`).slice(0, 32)}"`;
}

function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''))
    .includes(etag);
}

async function quotaInfo(store: BushiStore, installation: InstallationRecord, now: () => Date): Promise<QuotaInfo> {
  const date = now();
  const utcDate = utcDateKey(date);
  const quota = await store.getDailyQuota(installation.installationId, utcDate);
  return {
    utcDate,
    resetsAt: nextUtcResetIso(date),
    books: { used: quota.bookIds.length, limit: installation.dailyBookLimit },
    secondary: { used: quota.secondaryOps, limit: installation.dailySecondaryLimit },
  };
}

function quotaExceeded(
  kind: 'books' | 'secondary',
  info: QuotaInfo,
  used: number,
  limit: number,
): ApiResult {
  const message =
    kind === 'books'
      ? `You've reached today's limit of ${limit} books. Your quota resets at ${info.resetsAt} (UTC). You can keep retrying or resuming books you already started today.`
      : `You've reached today's limit of ${limit} extra operations (image regenerations, narration, skill compiles). Your quota resets at ${info.resetsAt} (UTC).`;
  const body: QuotaErrorBody = {
    error: { code: 'quota_exceeded', message },
    quota: { ...info, [kind]: { used, limit }, kind, message },
  };
  return json(429, body);
}

function publicInstallation(inst: InstallationRecord): Omit<InstallationRecord, 'tokenHash'> {
  const { tokenHash: _tokenHash, ...rest } = inst;
  return rest;
}

// --- Client routes ---

async function handleActivate(event: ApiEvent, store: BushiStore, defaultBookLimit: number, now: () => Date): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const rawCode = body.code;
  if (!isNonEmptyString(rawCode)) return error(400, 'invalid_code', 'An activation code is required.');
  const code = normalizeCode(rawCode);
  if (!/^BUSHI-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
    return error(404, 'code_not_found', 'Activation code not found. Check the code and try again.');
  }
  const codeHash = sha256(code);
  const record = await store.getActivationCode(codeHash);
  if (!record) return error(404, 'code_not_found', 'Activation code not found. Check the code and try again.');
  if (record.revoked || record.redeemedAt) {
    return error(409, 'code_redeemed', 'This activation code has already been used.');
  }

  const token = generateInstallationToken();
  const installationId = generateId('inst');
  const redeemedAt = now().toISOString();
  // Conditional redeem first so a reused code never creates an installation.
  const redeemed = await store.markActivationCodeRedeemed(codeHash, installationId, redeemedAt);
  if (!redeemed) return error(409, 'code_redeemed', 'This activation code has already been used.');

  const installation: InstallationRecord = {
    installationId,
    tokenHash: token.hash,
    label: isNonEmptyString(body.label) ? body.label.trim() : record.codePreview,
    mode: record.mode,
    dailyBookLimit: record.dailyBookLimit ?? defaultBookLimit,
    dailySecondaryLimit: DEFAULT_DAILY_SECONDARY_LIMIT,
    revoked: false,
    createdAt: redeemedAt,
    lastActiveAt: redeemedAt,
    ...(isNonEmptyString(body.appVersion) ? { appVersion: body.appVersion.trim() } : {}),
    ...(isNonEmptyString(body.os) ? { os: body.os.trim() } : {}),
  };
  await store.putInstallation(installation);

  return json(200, {
    installationId,
    token: token.plain,
    mode: installation.mode,
    label: installation.label,
    quota: await quotaInfo(store, installation, now),
  });
}

async function handleConfig(event: ApiEvent, store: BushiStore, installation: InstallationRecord, now: () => Date): Promise<ApiResult> {
  const config = await store.getServerConfig();
  const etag = configEtag(config);
  if (etagMatches(getHeader(event, 'if-none-match'), etag)) return notModified(etag);
  return json(200, { config, quota: await quotaInfo(store, installation, now) }, { etag });
}

async function handleGenerate(
  event: ApiEvent,
  store: BushiStore,
  provider: ProviderClient,
  installation: InstallationRecord,
  now: () => Date,
): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const task = body.task;
  if (!GENERATE_TASKS.includes(task as AiTaskType)) {
    return error(400, 'invalid_task', 'task must be one of outline, story, cover, page_image, tts, explain.');
  }
  const aiTask = task as AiTaskType;
  const isBookTask = BOOK_TASKS.includes(aiTask);
  const bookId = body.bookId;
  if (isBookTask && !isNonEmptyString(bookId)) {
    return error(400, 'invalid_book_id', 'bookId is required for outline and story tasks.');
  }
  if (!isBookTask && bookId !== undefined && !isNonEmptyString(bookId)) {
    return error(400, 'invalid_book_id', 'bookId must be a non-empty string when provided.');
  }

  const utcDate = utcDateKey(now());
  const reserve = isBookTask
    ? await store.reserveBookSlot(installation.installationId, (bookId as string).trim(), installation.dailyBookLimit, utcDate)
    : await store.reserveSecondaryOp(installation.installationId, installation.dailySecondaryLimit, utcDate);
  if (!reserve.allowed) {
    return quotaExceeded(isBookTask ? 'books' : 'secondary', await quotaInfo(store, installation, now), reserve.used, reserve.limit);
  }

  const config = await store.getServerConfig();
  let model: string;
  try {
    model = resolveModelForTask(aiTask, config.routing);
  } catch (err) {
    return error(502, 'model_not_allowed', redactText(err instanceof Error ? err.message : 'Model is not allowed.'));
  }

  const request: ProviderGenerateRequest = {
    task: aiTask,
    ...(isNonEmptyString(bookId) ? { bookId: bookId.trim() } : {}),
    messages: body.messages as ProviderGenerateRequest['messages'],
    temperature: body.temperature as number | undefined,
    maxTokens: body.maxTokens as number | undefined,
    jsonMode: body.jsonMode as boolean | undefined,
    prompt: body.prompt as string | undefined,
    negativePrompt: body.negativePrompt as string | undefined,
    size: body.size as string | undefined,
    text: body.text as string | undefined,
    voice: body.voice as string | undefined,
  };

  const startedAt = Date.now();
  const createdAt = now().toISOString();
  try {
    const result = await provider.execute(request, config.routing);
    const durationMs = Date.now() - startedAt;
    await store.putUsageLog({
      usageId: generateId('use'),
      installationId: installation.installationId,
      utcDate,
      task: aiTask,
      ...(isNonEmptyString(bookId) ? { bookId: bookId.trim() } : {}),
      model: result.model,
      status: 'ok',
      durationMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cachedTokens: result.cachedTokens,
      ...(result.providerRequestId ? { providerRequestId: result.providerRequestId } : {}),
      createdAt,
    });
    return json(200, { ...result, quota: await quotaInfo(store, installation, now) });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message = redactText(err instanceof Error ? err.message : 'Provider request failed.');
    await store.putUsageLog({
      usageId: generateId('use'),
      installationId: installation.installationId,
      utcDate,
      task: aiTask,
      ...(isNonEmptyString(bookId) ? { bookId: bookId.trim() } : {}),
      model,
      status: 'error',
      durationMs,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      errorCode: 'provider_error',
      errorMessage: message,
      createdAt,
    });
    return error(502, 'provider_error', message);
  }
}

async function handleSkillsCompile(
  event: ApiEvent,
  store: BushiStore,
  provider: ProviderClient,
  installation: InstallationRecord,
  now: () => Date,
): Promise<ApiResult> {
  const config = await store.getServerConfig();
  if (!config.features.allowCustomSkills) {
    return error(403, 'custom_skills_disabled', 'Custom skills are currently disabled.');
  }
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const rawText = body.rawText;
  if (!isNonEmptyString(rawText) || rawText.trim().length < 4) {
    return error(400, 'invalid_text', 'Please enter a short description of what you want the story to teach.');
  }

  const utcDate = utcDateKey(now());
  const reserve = await store.reserveSecondaryOp(installation.installationId, installation.dailySecondaryLimit, utcDate);
  if (!reserve.allowed) {
    return quotaExceeded('secondary', await quotaInfo(store, installation, now), reserve.used, reserve.limit);
  }

  const startedAt = Date.now();
  const createdAt = now().toISOString();
  try {
    const { compiled, model, inputTokens, outputTokens } = await compileCustomSkill(rawText, provider, config.routing);
    const durationMs = Date.now() - startedAt;
    const skillId = generateId('skill');
    await store.putTeacherSkillLog({
      logId: generateId('slog'),
      installationId: installation.installationId,
      installationLabel: installation.label,
      mode: installation.mode,
      action: 'compile',
      skillId,
      rawText: redactText(rawText),
      compiled,
      createdAt,
    });
    await store.putUsageLog({
      usageId: generateId('use'),
      installationId: installation.installationId,
      utcDate,
      task: 'skill_compile',
      model,
      status: 'ok',
      durationMs,
      inputTokens,
      outputTokens,
      cachedTokens: 0,
      createdAt,
    });
    return json(200, { skillId, compiled, model, quota: await quotaInfo(store, installation, now) });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message = redactText(err instanceof Error ? err.message : 'Skill compile failed.');
    await store.putUsageLog({
      usageId: generateId('use'),
      installationId: installation.installationId,
      utcDate,
      task: 'skill_compile',
      model: config.routing.skillCompileModel,
      status: 'error',
      durationMs,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      errorCode: 'provider_error',
      errorMessage: message,
      createdAt,
    });
    return error(502, 'provider_error', message);
  }
}

function skillActionFromType(type: string): TeacherSkillLogRecord['action'] | null {
  const match = SKILL_EVENT_RE.exec(type);
  return match ? (match[1] as TeacherSkillLogRecord['action']) : null;
}

async function mirrorSkillEvent(store: BushiStore, installation: InstallationRecord, ev: StoredTelemetryEvent): Promise<void> {
  const action = skillActionFromType(ev.type);
  if (!action) return;
  const payload = isRecord(ev.payload) ? ev.payload : {};
  const skillId = isNonEmptyString(payload.skillId) ? payload.skillId : undefined;
  const rawText = isNonEmptyString(payload.rawText) ? payload.rawText : '';
  const compiledRaw = payload.compiled;
  const compiled =
    isRecord(compiledRaw) && isNonEmptyString(compiledRaw.title) && isNonEmptyString(compiledRaw.instruction)
      ? (compiledRaw as unknown as CompiledCustomSkill)
      : undefined;
  await store.putTeacherSkillLog({
    logId: generateId('slog'),
    installationId: installation.installationId,
    installationLabel: installation.label,
    mode: installation.mode,
    action,
    ...(skillId ? { skillId } : {}),
    rawText,
    ...(compiled ? { compiled } : {}),
    createdAt: ev.timestamp,
  });
}

async function handleEvents(event: ApiEvent, store: BushiStore, installation: InstallationRecord, now: () => Date): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const rawEvents = body.events;
  if (!Array.isArray(rawEvents) || rawEvents.length === 0) {
    return error(400, 'invalid_events', 'events must be a non-empty array.');
  }
  if (rawEvents.length > MAX_EVENT_BATCH) {
    return error(400, 'batch_too_large', `Send at most ${MAX_EVENT_BATCH} events per request.`);
  }

  const receivedAt = now().toISOString();
  const seen = new Set<string>();
  const stored: StoredTelemetryEvent[] = [];
  for (const item of rawEvents) {
    if (!isRecord(item)) return error(400, 'invalid_event', 'Each event must be a JSON object.');
    if (!isNonEmptyString(item.eventId) || !isNonEmptyString(item.type)) {
      return error(400, 'invalid_event', 'Each event needs a non-empty eventId and type.');
    }
    const eventId = item.eventId.trim();
    if (seen.has(eventId)) continue;
    seen.add(eventId);
    const timestamp =
      isNonEmptyString(item.timestamp) && !Number.isNaN(Date.parse(item.timestamp)) ? item.timestamp : receivedAt;
    const mode = item.mode === 'teacher' || item.mode === 'family' || item.mode === 'kids' ? item.mode : undefined;
    stored.push({
      eventId,
      type: redactText(item.type.trim()),
      timestamp,
      installationId: installation.installationId,
      receivedAt,
      ...(mode ? { mode } : {}),
      ...(isNonEmptyString(item.appVersion) ? { appVersion: item.appVersion.trim() } : {}),
      ...(isNonEmptyString(item.os) ? { os: item.os.trim() } : {}),
      ...(item.payload !== undefined ? { payload: redactObject(item.payload) as Record<string, unknown> } : {}),
    });
  }

  const { inserted, duplicates } = await store.putTelemetryEvents(stored);

  const newest = [...stored].sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];
  await store.updateInstallation(installation.installationId, {
    lastActiveAt: receivedAt,
    ...(newest?.appVersion ? { appVersion: newest.appVersion } : {}),
    ...(newest?.os ? { os: newest.os } : {}),
  });

  // Mirror only when the batch actually stored new events, so a pure offline
  // replay (all duplicates) does not create duplicate skill-log rows.
  if (inserted > 0) {
    for (const ev of stored) {
      if (skillActionFromType(ev.type)) await mirrorSkillEvent(store, installation, ev);
    }
  }

  return json(200, { inserted, duplicates });
}

// --- Owner admin routes (Cognito JWT authorizer enforced by API Gateway) ---

function checkAdminAuth(event: ApiEvent, adminEmails?: string[]): ApiResult | null {
  const claims = event.requestContext.authorizer?.jwt?.claims;
  const email = typeof claims?.email === 'string' ? claims.email : undefined;
  const sub = typeof claims?.sub === 'string' ? claims.sub : undefined;
  if (!claims || (!email && !sub)) {
    return error(401, 'unauthorized', 'Admin authentication required.');
  }
  if (adminEmails && adminEmails.length > 0) {
    if (!email || !adminEmails.some((allowed) => allowed.toLowerCase() === email.toLowerCase())) {
      return error(403, 'forbidden', 'This account is not authorized for admin access.');
    }
  }
  return null;
}

async function handleAdminSummary(store: BushiStore, now: () => Date): Promise<ApiResult> {
  const [installations, codes, usage, skillLogs, events] = await Promise.all([
    store.listInstallations(),
    store.listActivationCodes(),
    store.listUsageLogs(1000),
    store.listTeacherSkillLogs(20),
    store.listTelemetryEvents(50),
  ]);

  const currentTime = now();
  const todayUtc = utcDateKey(currentTime);
  const installationSummaries = await Promise.all(
    installations.map(async (installation) => {
      const quota = await store.getDailyQuota(installation.installationId, todayUtc);
      return {
        ...publicInstallation(installation),
        todayQuota: {
          books: { used: quota.bookIds.length, limit: installation.dailyBookLimit },
          secondary: { used: quota.secondaryOps, limit: installation.dailySecondaryLimit },
        },
      };
    }),
  );

  const byTask: Record<string, { calls: number; errors: number; inputTokens: number; outputTokens: number; cachedTokens: number }> = {};
  const byDay: Record<string, { calls: number; errors: number; inputTokens: number; outputTokens: number; cachedTokens: number }> = {};
  const totals = { calls: usage.length, errors: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  for (const record of usage) {
    const task = (byTask[record.task] ??= { calls: 0, errors: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 });
    const day = (byDay[record.utcDate] ??= { calls: 0, errors: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0 });
    for (const bucket of [task, day, totals]) {
      bucket.calls += 1;
      bucket.inputTokens += record.inputTokens;
      bucket.outputTokens += record.outputTokens;
      bucket.cachedTokens += record.cachedTokens;
      if (record.status === 'error') bucket.errors += 1;
    }
  }

  const booksGeneratedToday = new Set(
    usage
      .filter((record) => record.utcDate === todayUtc && record.task === 'story' && record.status === 'ok' && record.bookId)
      .map((record) => record.bookId as string),
  ).size;
  const errorsLast24Hours = usage.filter((record) => {
    if (record.status !== 'error') return false;
    const timestamp = Date.parse(record.createdAt);
    return Number.isFinite(timestamp) && timestamp >= currentTime.getTime() - 24 * 60 * 60 * 1000 && timestamp <= currentTime.getTime();
  }).length;

  return json(200, {
    overview: {
      todayUtc,
      booksGeneratedToday,
      aiCallsToday: byDay[todayUtc]?.calls ?? 0,
      errorsLast24Hours,
    },
    installations: {
      total: installations.length,
      active: installations.filter((i) => !i.revoked).length,
      revoked: installations.filter((i) => i.revoked).length,
      list: installationSummaries,
    },
    codes: {
      total: codes.length,
      redeemed: codes.filter((c) => !!c.redeemedAt).length,
      revoked: codes.filter((c) => !!c.revoked).length,
      list: codes.map(({ codeHash: _codeHash, ...rest }) => rest),
    },
    usage: {
      totals,
      byTask,
      byDay,
      recent: usage.slice(0, 50),
      recentErrors: usage.filter((u) => u.status === 'error').slice(0, 10),
    },
    telemetry: { recentCount: events.length },
    teacherSkillLogs: skillLogs,
  });
}

async function handleAdminCreateCode(event: ApiEvent, store: BushiStore, defaultBookLimit: number, now: () => Date): Promise<ApiResult> {
  const body = parseBody(event) ?? {};
  const mode = body.mode === undefined ? 'family' : body.mode;
  if (mode !== 'teacher' && mode !== 'family') {
    return error(400, 'invalid_mode', 'mode must be teacher or family.');
  }
  const dailyBookLimit = body.dailyBookLimit === undefined ? defaultBookLimit : body.dailyBookLimit;
  if (!isNonNegativeInt(dailyBookLimit)) {
    return error(400, 'invalid_limit', 'dailyBookLimit must be a non-negative integer.');
  }
  const label = isNonEmptyString(body.label) ? body.label.trim() : 'Activation code';
  const { plain, hash, preview } = generateActivationCode();
  const createdAt = now().toISOString();
  const record: ActivationCodeRecord = {
    codeHash: hash,
    codePreview: preview,
    label,
    mode: mode as InstallationMode,
    dailyBookLimit,
    createdAt,
  };
  await store.putActivationCode(record);
  return json(201, { code: plain, codePreview: preview, label, mode, dailyBookLimit, createdAt });
}

async function handleAdminUpdateInstallation(event: ApiEvent, store: BushiStore, installationId: string): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const allowedKeys = ['mode', 'dailyBookLimit', 'dailySecondaryLimit', 'revoked', 'label', 'displayName'];
  for (const key of Object.keys(body)) {
    if (!allowedKeys.includes(key)) return error(400, 'invalid_field', `Unknown field: ${key}.`);
  }
  const patch: Partial<Pick<InstallationRecord, 'label' | 'displayName' | 'mode' | 'dailyBookLimit' | 'dailySecondaryLimit' | 'revoked'>> = {};
  if (body.mode !== undefined) {
    if (body.mode !== 'teacher' && body.mode !== 'family') return error(400, 'invalid_mode', 'mode must be teacher or family.');
    patch.mode = body.mode;
  }
  if (body.dailyBookLimit !== undefined) {
    if (!isNonNegativeInt(body.dailyBookLimit)) return error(400, 'invalid_limit', 'dailyBookLimit must be a non-negative integer.');
    patch.dailyBookLimit = body.dailyBookLimit;
  }
  if (body.dailySecondaryLimit !== undefined) {
    if (!isNonNegativeInt(body.dailySecondaryLimit)) return error(400, 'invalid_limit', 'dailySecondaryLimit must be a non-negative integer.');
    patch.dailySecondaryLimit = body.dailySecondaryLimit;
  }
  if (body.revoked !== undefined) {
    if (typeof body.revoked !== 'boolean') return error(400, 'invalid_revoked', 'revoked must be a boolean.');
    patch.revoked = body.revoked;
  }
  if (body.label !== undefined) {
    if (!isNonEmptyString(body.label)) return error(400, 'invalid_label', 'label must be a non-empty string.');
    patch.label = body.label.trim();
  }
  if (body.displayName !== undefined) {
    if (typeof body.displayName !== 'string') return error(400, 'invalid_display_name', 'displayName must be a string.');
    patch.displayName = body.displayName;
  }
  if (Object.keys(patch).length === 0) return error(400, 'empty_patch', 'Provide at least one field to update.');

  const updated = await store.updateInstallation(installationId, patch);
  if (!updated) return error(404, 'not_found', 'Installation not found.');
  return json(200, { installation: publicInstallation(updated) });
}

function validateRouting(value: unknown): string | null {
  if (!isRecord(value)) return 'routing must be an object.';
  const modelFields = ['outlineModel', 'storyModel', 'coverModel', 'pageImageModel', 'ttsModel', 'skillCompileModel'];
  for (const field of ['alibabaBaseUrl', ...modelFields]) {
    if (!isNonEmptyString(value[field])) return `routing.${field} must be a non-empty string.`;
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL((value.alibabaBaseUrl as string).trim());
  } catch {
    return 'routing.alibabaBaseUrl must be a valid https:// URL.';
  }
  if (parsedUrl.protocol !== 'https:') {
    return 'routing.alibabaBaseUrl must use the https:// protocol.';
  }
  if (!Array.isArray(value.allowedModels) || value.allowedModels.length === 0 || !value.allowedModels.every(isNonEmptyString)) {
    return 'routing.allowedModels must be a non-empty array of strings.';
  }
  const allowed = new Set(value.allowedModels as string[]);
  for (const field of modelFields) {
    const model = value[field] as string;
    if (!allowed.has(model)) {
      return `routing.${field} ("${model}") must be included in routing.allowedModels.`;
    }
  }
  return null;
}

function validateBuiltinSkills(value: unknown): string | null {
  if (!Array.isArray(value)) return 'builtinSkills must be an array.';
  for (const skill of value) {
    if (!isRecord(skill)) return 'Each built-in skill must be an object.';
    for (const field of ['id', 'name', 'description', 'body']) {
      if (!isNonEmptyString(skill[field])) return `builtinSkills.${field} must be a non-empty string.`;
    }
    if (typeof skill.enabled !== 'boolean') return 'builtinSkills.enabled must be a boolean.';
    if (!Array.isArray(skill.appliesTo) || !skill.appliesTo.every((s) => s === 'outline' || s === 'story' || s === 'cover')) {
      return 'builtinSkills.appliesTo must contain outline, story, or cover.';
    }
    if (!Array.isArray(skill.languages) || !skill.languages.every((l) => l === 'ar' || l === 'en')) {
      return 'builtinSkills.languages must contain ar or en.';
    }
  }
  return null;
}

function validateVerifiedReferences(value: unknown): string | null {
  if (!Array.isArray(value)) return 'verifiedReferences must be an array.';
  for (const ref of value) {
    if (!isRecord(ref)) return 'Each verified reference must be an object.';
    for (const field of ['id', 'titleAr', 'titleEn', 'arabic', 'english', 'source']) {
      if (!isNonEmptyString(ref[field])) return `verifiedReferences.${field} must be a non-empty string.`;
    }
    if (ref.category !== 'dua' && ref.category !== 'hadith') return 'verifiedReferences.category must be dua or hadith.';
    if (typeof ref.enabled !== 'boolean') return 'verifiedReferences.enabled must be a boolean.';
    if (!Array.isArray(ref.tags) || !ref.tags.every(isNonEmptyString)) return 'verifiedReferences.tags must be an array of strings.';
    if (
      !Array.isArray(ref.ageBands) ||
      !ref.ageBands.every((a) => a === 'toddler' || a === 'early' || a === 'middle' || a === 'older')
    ) {
      return 'verifiedReferences.ageBands must contain toddler, early, middle, or older.';
    }
  }
  return null;
}

function validateFeatures(value: unknown): string | null {
  if (!isRecord(value)) return 'features must be an object.';
  for (const field of ['allowCustomSkills', 'allowDuaToggle', 'allowHadithToggle']) {
    if (value[field] !== undefined && typeof value[field] !== 'boolean') return `features.${field} must be a boolean.`;
  }
  if (value.maxActiveCustomSkillsPerBook !== undefined && !isNonNegativeInt(value.maxActiveCustomSkillsPerBook)) {
    return 'features.maxActiveCustomSkillsPerBook must be a non-negative integer.';
  }
  return null;
}

async function handleAdminConfigPut(event: ApiEvent, store: BushiStore): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const knownKeys = ['routing', 'builtinSkills', 'verifiedReferences', 'features'];
  for (const key of Object.keys(body)) {
    if (!knownKeys.includes(key)) return error(400, 'invalid_field', `Unknown config field: ${key}.`);
  }
  const current = await store.getServerConfig();
  const next: ServerConfig = { ...current };
  if (body.routing !== undefined) {
    const problem = validateRouting(body.routing);
    if (problem) return error(400, 'invalid_config', problem);
    next.routing = body.routing as ServerConfig['routing'];
  }
  if (body.builtinSkills !== undefined) {
    const problem = validateBuiltinSkills(body.builtinSkills);
    if (problem) return error(400, 'invalid_config', problem);
    next.builtinSkills = body.builtinSkills as BuiltinSkillConfig[];
  }
  if (body.verifiedReferences !== undefined) {
    const problem = validateVerifiedReferences(body.verifiedReferences);
    if (problem) return error(400, 'invalid_config', problem);
    next.verifiedReferences = body.verifiedReferences as VerifiedReferenceEntry[];
  }
  if (body.features !== undefined) {
    const problem = validateFeatures(body.features);
    if (problem) return error(400, 'invalid_config', problem);
    next.features = { ...current.features, ...(body.features as Partial<ServerConfig['features']>) };
  }
  next.version = current.version + 1;
  const saved = await store.saveServerConfig(next);
  return json(200, { config: saved });
}

async function handleAdminExport(store: BushiStore, now: () => Date): Promise<ApiResult> {
  const [usage, telemetry, teacherSkillLogs, config] = await Promise.all([
    store.listUsageLogs(100000),
    store.listTelemetryEvents(100000),
    store.listTeacherSkillLogs(100000),
    store.getServerConfig(),
  ]);
  return json(200, {
    exportedAt: now().toISOString(),
    configVersion: config.version,
    usage,
    telemetry,
    teacherSkillLogs,
  });
}

async function dispatchAdmin(event: ApiEvent, method: string, path: string, store: BushiStore, defaultBookLimit: number, now: () => Date): Promise<ApiResult> {
  const segments = path.split('/').filter(Boolean); // ['admin', ...]
  const section = segments[1];
  if (section === 'summary' && segments.length === 2) {
    return method === 'GET' ? handleAdminSummary(store, now) : error(405, 'method_not_allowed', 'Use GET /admin/summary.');
  }
  if (section === 'codes' && segments.length === 2) {
    return method === 'POST' ? handleAdminCreateCode(event, store, defaultBookLimit, now) : error(405, 'method_not_allowed', 'Use POST /admin/codes.');
  }
  if (section === 'installations' && segments.length === 3) {
    return method === 'PUT'
      ? handleAdminUpdateInstallation(event, store, segments[2])
      : error(405, 'method_not_allowed', 'Use PUT /admin/installations/:id.');
  }
  if (section === 'config' && segments.length === 2) {
    if (method === 'GET') {
      const config = await store.getServerConfig();
      return json(200, { config }, { etag: configEtag(config) });
    }
    if (method === 'PUT') return handleAdminConfigPut(event, store);
    return error(405, 'method_not_allowed', 'Use GET or PUT /admin/config.');
  }
  if (section === 'export' && segments.length === 2) {
    return method === 'GET' ? handleAdminExport(store, now) : error(405, 'method_not_allowed', 'Use GET /admin/export.');
  }
  return error(404, 'not_found', 'Unknown admin route.');
}

// --- Router ---

export function createHandler(deps: HandlerDeps): (event: ApiEvent) => Promise<ApiResult> {
  const { store, provider, adminEmails } = deps;
  const now = deps.now ?? (() => new Date());
  const defaultBookLimit = Number.parseInt(process.env.DEFAULT_DAILY_BOOK_LIMIT ?? '10', 10) || 10;

  return async (event: ApiEvent): Promise<ApiResult> => {
    try {
      const method = event.requestContext.http.method.toUpperCase();
      const path = event.rawPath.length > 1 ? event.rawPath.replace(/\/+$/, '') : event.rawPath;

      if (method === 'OPTIONS') {
        return { statusCode: 204, headers: { ...CORS_HEADERS } };
      }
      if (path === '/health') {
        return method === 'GET' ? json(200, { status: 'ok', time: now().toISOString() }) : error(405, 'method_not_allowed', 'Use GET /health.');
      }
      if (path === '/activate') {
        return method === 'POST' ? handleActivate(event, store, defaultBookLimit, now) : error(405, 'method_not_allowed', 'Use POST /activate.');
      }

      if (path === '/admin' || path.startsWith('/admin/')) {
        const adminDenied = checkAdminAuth(event, adminEmails);
        if (adminDenied) return adminDenied;
        return dispatchAdmin(event, method, path, store, defaultBookLimit, now);
      }

      const authed = await authenticate(event, store);
      if ('statusCode' in authed) return authed;
      const installation = authed;

      if (path === '/config') {
        return method === 'GET' ? handleConfig(event, store, installation, now) : error(405, 'method_not_allowed', 'Use GET /config.');
      }
      if (path === '/generate') {
        return method === 'POST' ? handleGenerate(event, store, provider, installation, now) : error(405, 'method_not_allowed', 'Use POST /generate.');
      }
      if (path === '/skills/compile') {
        return method === 'POST' ? handleSkillsCompile(event, store, provider, installation, now) : error(405, 'method_not_allowed', 'Use POST /skills/compile.');
      }
      if (path === '/events') {
        return method === 'POST' ? handleEvents(event, store, installation, now) : error(405, 'method_not_allowed', 'Use POST /events.');
      }
      return error(404, 'not_found', 'Unknown route.');
    } catch (err) {
      console.error('bushi-api unhandled error', err);
      return error(500, 'internal_error', 'Something went wrong. Please try again.');
    }
  };
}

// --- Default Lambda handler (real DynamoDB store + Alibaba provider) ---

let runtimeHandler: ((event: ApiEvent) => Promise<ApiResult>) | null = null;

function getRuntimeHandler(): (event: ApiEvent) => Promise<ApiResult> {
  if (!runtimeHandler) {
    const tableName = process.env.TABLE_NAME ?? 'bushi-books';
    const alibabaBaseUrl = process.env.ALIBABA_BASE_URL || defaultServerConfig().routing.alibabaBaseUrl;
    const store = new DynamoBushiStore(tableName, alibabaBaseUrl);
    const provider = new AlibabaProviderClient(process.env.ALIBABA_API_KEY ?? '');
    runtimeHandler = createHandler({ store, provider });
  }
  return runtimeHandler;
}

export const handler = async (event: ApiEvent): Promise<ApiResult> => getRuntimeHandler()(event);

export default handler;