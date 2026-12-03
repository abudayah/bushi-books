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
import { estimateCallCostUsd, summarizeAnalytics } from './core/cost';
import { isModelCompatibleForSlot } from './core/modelRegistry';
import {
  ALL_AI_PROVIDERS,
  candidateChainForTask,
  executeWithFallback,
  getProviderCredentialStatus,
  RouteAttemptsError,
  testProviderConnection,
} from './core/provider';
import type { ProviderClient, ProviderGenerateRequest } from './core/provider';
import { compileCustomSkill } from './core/skillsCompiler';
import type { BushiStore } from './core/store';
import type {
  ActivationCodeRecord,
  ActivationGroupRecord,
  AiCapabilities,
  AiProvider,
  AiTaskType,
  BuiltinSkillConfig,
  CompiledCustomSkill,
  InstallationMode,
  InstallationRecord,
  ServerConfig,
  RouteSlot,
  StoredTelemetryEvent,
  FeedbackRecord,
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
  rawQueryString?: string;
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
  'access-control-allow-headers': 'accept,content-type,authorization,if-none-match,x-bushi-version,x-idempotency-key',
  'access-control-expose-headers': 'etag',
};

const DEFAULT_DAILY_SECONDARY_LIMIT = 30;
const MAX_ROUTE_FALLBACKS = 3;
const MAX_EVENT_BATCH = 200;
const MAX_REDEMPTIONS_PER_WINDOW = 30;
const MAX_DISPLAY_NAME_LENGTH = 60;
const MAX_EMAIL_LENGTH = 254;
// Amplify Gen 3 compute has a 60s hard ceiling; keep the lease just above it so
// a killed invocation becomes reclaimable promptly instead of blocking retries for minutes.
const IDEMPOTENCY_LEASE_MS = 65_000;
const IDEMPOTENCY_TTL_MS = 48 * 3600_000;
const IN_FLIGHT_POLL_INTERVAL_MS = 1_500;
const IN_FLIGHT_MAX_WAIT_MS = 20_000;
const DEFAULT_SSE_HEARTBEAT_MS = 5_000;
const BOOK_TASKS: AiTaskType[] = ['outline', 'story', 'safety'];
const GENERATE_TASKS: AiTaskType[] = ['outline', 'story', 'cover', 'page_image', 'spot_image', 'tts', 'stt', 'explain', 'safety'];
const TASK_ROUTE_SLOT: Record<AiTaskType, RouteSlot> = {
  outline: 'outline',
  story: 'story',
  cover: 'cover',
  page_image: 'pageImage',
  spot_image: 'pageSpotImage',
  tts: 'tts',
  stt: 'stt',
  skill_compile: 'skillCompile',
  explain: 'skillCompile',
  safety: 'outline',
};

function parseRequestedCandidate(
  value: unknown,
  routing: ServerConfig['routing'],
  task: AiTaskType,
): { provider: AiProvider; model: string } | null {
  if (!isRecord(value) || !ALL_AI_PROVIDERS.includes(value.provider as AiProvider) || !isNonEmptyString(value.model)) {
    return null;
  }
  const provider = value.provider as AiProvider;
  const model = value.model.trim();
  if (!routing.allowedModels.includes(model) || !isModelCompatibleForSlot(provider, model, TASK_ROUTE_SLOT[task])) {
    return null;
  }
  return { provider, model };
}
const SKILL_EVENT_RE = /^(?:custom_)?skill\.(create|update|delete|select|compile)$/;

/** Every provider task maps to an explicit entitlement; nothing is implicitly allowed. */
const TASK_CAPABILITY: Record<AiTaskType, keyof AiCapabilities> = {
  outline: 'canGenerateStories',
  story: 'canGenerateStories',
  cover: 'canGenerateImages',
  page_image: 'canGenerateImages',
  spot_image: 'canGenerateImages',
  tts: 'canUseReadAloud',
  stt: 'canTranscribeVoice',
  skill_compile: 'canGenerateStories',
  explain: 'canGenerateStories',
  safety: 'canGenerateStories',
};

/** UTC hour bucket: bounds brute force and runaway sharing without capping devices. */
function redemptionWindowKey(now: Date): string {
  return now.toISOString().slice(0, 13);
}

function normalizeDisplayName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
}

// Conservative local@domain.tld rule: ASCII local part (max 64), domain labels that
// neither start nor end with a hyphen, and an alphabetic TLD of 2-63 characters.
const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

/** Adult/organizer contact only; trimmed, lowercased, and never echoed back to clients. */
function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(email)) return null;
  return email;
}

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

async function authenticate(
  event: ApiEvent,
  store: BushiStore,
  now: () => Date,
): Promise<{ installation: InstallationRecord; group: ActivationGroupRecord } | ApiResult> {
  const token = bearerToken(event);
  if (!token) return error(401, 'unauthorized', 'Missing bearer token.');
  const installation = await store.findInstallationByTokenHash(sha256(token));
  if (!installation) return error(401, 'unauthorized', 'Invalid bearer token.');
  if (installation.revoked) return error(403, 'revoked', 'This installation has been revoked.');
  const group = await resolveGroup(store, installation, now);
  if (group.revoked) return error(403, 'group_revoked', 'This activation has been revoked.');
  return { installation, group };
}

/**
 * Entitlement owner for an installation. Pilot installations are migrated in place: their
 * group id is their own installationId, so existing credentials, limits and daily quota rows
 * keep working without a data rewrite.
 */
async function resolveGroup(store: BushiStore, installation: InstallationRecord, now: () => Date): Promise<ActivationGroupRecord> {
  const groupId = installation.activationGroupId || installation.installationId;
  const existing = await store.getActivationGroup(groupId);
  if (existing) return existing;
  const timestamp = now().toISOString();
  const group: ActivationGroupRecord = {
    activationGroupId: groupId,
    label: installation.displayName || installation.label,
    revoked: false,
    redemptionsPaused: true,
    dailyBookLimit: installation.dailyBookLimit,
    dailySecondaryLimit: installation.dailySecondaryLimit,
    developerModeEnabled: installation.developerModeEnabled === true,
    createdAt: installation.createdAt || timestamp,
    updatedAt: timestamp,
    legacy: true,
  };
  await store.putActivationGroup(group);
  if (!installation.activationGroupId) {
    await store.updateInstallation(installation.installationId, { activationGroupId: groupId });
    installation.activationGroupId = groupId;
  }
  return group;
}

/** Codes issued before activation groups get one on first use, preserving pilot semantics. */
async function ensureCodeGroup(
  store: BushiStore,
  record: ActivationCodeRecord,
  defaultBookLimit: number,
  now: () => Date,
): Promise<ActivationGroupRecord> {
  const legacyInstallationId = record.redeemedAt && record.installationId ? record.installationId : null;
  const groupId = record.activationGroupId || legacyInstallationId || generateId('grp');
  const existing = await store.getActivationGroup(groupId);
  if (existing) {
    if (!record.activationGroupId) await store.updateActivationCode(record.codeHash, { activationGroupId: groupId });
    return existing;
  }
  const timestamp = now().toISOString();
  const group: ActivationGroupRecord = {
    activationGroupId: groupId,
    label: record.label,
    revoked: false,
    // An already-redeemed pilot code must not suddenly become shareable.
    redemptionsPaused: legacyInstallationId !== null,
    dailyBookLimit: record.dailyBookLimit ?? defaultBookLimit,
    dailySecondaryLimit: DEFAULT_DAILY_SECONDARY_LIMIT,
    developerModeEnabled: false,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...(legacyInstallationId ? { legacy: true } : {}),
  };
  await store.putActivationGroup(group);
  await store.updateActivationCode(record.codeHash, { activationGroupId: groupId });
  if (legacyInstallationId) await store.updateInstallation(legacyInstallationId, { activationGroupId: groupId });
  return group;
}

function configEtag(config: ServerConfig, capabilities: AiCapabilities): string {
  return `"${sha256(`${config.version}:${config.updatedAt}:${JSON.stringify(capabilities)}`).slice(0, 32)}"`;
}

/** Global capability defaults, per-activation overrides, then the Developer Mode entitlement. */
function capabilitiesFor(config: ServerConfig, group: ActivationGroupRecord, installation: InstallationRecord): AiCapabilities {
  return {
    ...config.capabilities,
    ...group.capabilities,
    developerModeEnabled: installation.developerModeEnabled ?? (group.developerModeEnabled === true),
  };
}

function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''))
    .includes(etag);
}

async function quotaInfo(store: BushiStore, group: ActivationGroupRecord, now: () => Date): Promise<QuotaInfo> {
  const date = now();
  const utcDate = utcDateKey(date);
  const quota = await store.getDailyQuota(group.activationGroupId, utcDate);
  return {
    utcDate,
    resetsAt: nextUtcResetIso(date),
    books: { used: quota.bookIds.length, limit: group.dailyBookLimit },
    secondary: { used: quota.secondaryOps, limit: group.dailySecondaryLimit },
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
  const displayName = normalizeDisplayName(body.displayName ?? body.label);
  if (!displayName) return error(400, 'invalid_display_name', 'A display name is required.');
  const email = normalizeEmail(body.email);
  if (!email) return error(400, 'invalid_email', 'A valid adult contact email is required.');

  const codeHash = sha256(code);
  const record = await store.getActivationCode(codeHash);
  if (!record) return error(404, 'code_not_found', 'Activation code not found. Check the code and try again.');
  if (record.revoked) return error(409, 'code_revoked', 'This activation code has been revoked.');

  const attempts = await store.countRedemptionAttempt(codeHash, redemptionWindowKey(now()));
  if (attempts > MAX_REDEMPTIONS_PER_WINDOW) {
    return error(429, 'too_many_redemptions', 'Too many activation attempts for this code. Please try again later.');
  }

  const group = await ensureCodeGroup(store, record, defaultBookLimit, now);
  if (group.revoked) return error(409, 'code_revoked', 'This activation code has been revoked.');
  if (group.redemptionsPaused || record.redemptionsPaused) {
    return error(409, 'redemptions_paused', 'This activation code is not accepting new devices right now.');
  }

  const token = generateInstallationToken();
  const installationId = generateId('inst');
  const timestamp = now().toISOString();
  const installation: InstallationRecord = {
    installationId,
    tokenHash: token.hash,
    label: displayName,
    displayName,
    email,
    mode: record.mode,
    activationGroupId: group.activationGroupId,
    dailyBookLimit: group.dailyBookLimit,
    dailySecondaryLimit: group.dailySecondaryLimit,
    revoked: false,
    createdAt: timestamp,
    lastActiveAt: timestamp,
    ...(isNonEmptyString(body.appVersion) ? { appVersion: body.appVersion.trim() } : {}),
    ...(isNonEmptyString(body.os) ? { os: body.os.trim() } : {}),
  };
  await store.putInstallation(installation);
  await store.updateActivationCode(codeHash, {
    activationGroupId: group.activationGroupId,
    redemptionCount: (record.redemptionCount ?? 0) + 1,
    lastRedeemedAt: timestamp,
    ...(record.redeemedAt ? {} : { redeemedAt: timestamp, installationId }),
  });

  return json(200, {
    installationId,
    token: token.plain,
    activationGroupId: group.activationGroupId,
    mode: installation.mode,
    label: installation.label,
    displayName,
    capabilities: capabilitiesFor(await store.getServerConfig(), group, installation),
    quota: await quotaInfo(store, group, now),
  });
}

async function handleConfig(
  event: ApiEvent,
  store: BushiStore,
  installation: InstallationRecord,
  group: ActivationGroupRecord,
  now: () => Date,
): Promise<ApiResult> {
  const config = await store.getServerConfig();
  const capabilities = capabilitiesFor(config, group, installation);
  const etag = configEtag(config, capabilities);
  if (etagMatches(getHeader(event, 'if-none-match'), etag)) return notModified(etag);
  return json(200, { config: { ...config, capabilities }, quota: await quotaInfo(store, group, now) }, { etag });
}

async function handleGenerate(
  event: ApiEvent,
  store: BushiStore,
  provider: ProviderClient,
  installation: InstallationRecord,
  group: ActivationGroupRecord,
  now: () => Date,
): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const task = body.task;
  if (!GENERATE_TASKS.includes(task as AiTaskType)) {
    return error(400, 'invalid_task', 'task must be one of outline, story, cover, page_image, spot_image, tts, stt, explain, safety.');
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

  // Complete all inexpensive validation before taking an idempotency claim or charging quota.
  const config = await store.getServerConfig();
  const capabilities = capabilitiesFor(config, group, installation);
  const isImageRegeneration =
    body.regenerate === true &&
    (aiTask === 'cover' || aiTask === 'page_image' || aiTask === 'spot_image');
  const requiredCapability = isImageRegeneration ? 'canRegenerateImages' : TASK_CAPABILITY[aiTask];
  if (!capabilities[requiredCapability]) {
    return error(403, 'capability_disabled', 'This AI capability is not enabled for this activation.');
  }

  let candidates = candidateChainForTask(aiTask, config.routing);
  if (body.candidate !== undefined) {
    if (!capabilities.developerModeEnabled) {
      return error(403, 'capability_disabled', 'Model candidate override requires Developer Mode.');
    }
    const candidate = parseRequestedCandidate(body.candidate, config.routing, aiTask);
    if (!candidate) return error(400, 'candidate_not_allowed', 'The requested provider/model is not allowlisted and compatible with this task.');
    candidates = [candidate];
  }
  if (!candidates.some((candidate) => config.routing.allowedModels.includes(candidate.model))) {
    return error(502, 'model_not_allowed', `No allowed model is configured for task "${aiTask}".`);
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
    ...(isNonEmptyString(body.inputImage) ? { inputImage: body.inputImage.trim() } : {}),
    text: body.text as string | undefined,
    voice: body.voice as string | undefined,
    audioData: body.audioData as string | undefined,
    language: body.language as string | undefined,
  };

  const rawIdempotencyKey = getHeader(event, 'x-idempotency-key') ?? body.idempotencyKey;
  let idempotencyKey: string | undefined;
  if (rawIdempotencyKey !== undefined) {
    if (typeof rawIdempotencyKey !== 'string' || rawIdempotencyKey.trim().length < 8 || rawIdempotencyKey.trim().length > 200) {
      return error(400, 'invalid_idempotency_key', 'idempotencyKey must be a string between 8 and 200 characters.');
    }
    idempotencyKey = rawIdempotencyKey.trim();
  }

  if (idempotencyKey) {
    const requestHash = sha256(JSON.stringify({
      task: aiTask,
      bookId: isNonEmptyString(bookId) ? bookId.trim() : null,
      messages: body.messages ?? null,
      temperature: body.temperature ?? null,
      maxTokens: body.maxTokens ?? null,
      jsonMode: body.jsonMode ?? null,
      prompt: body.prompt ?? null,
      negativePrompt: body.negativePrompt ?? null,
      size: body.size ?? null,
      inputImage: isNonEmptyString(body.inputImage) ? body.inputImage.trim() : null,
      text: body.text ?? null,
      voice: body.voice ?? null,
      audioData: body.audioData ?? null,
      language: body.language ?? null,
      regenerate: body.regenerate === true,
      candidate: body.candidate ?? null,
    }));
    const claimNow = now();
    const claim = await store.claimGeneration({
      installationId: installation.installationId,
      idempotencyKey,
      activationGroupId: group.activationGroupId,
      task: aiTask,
      ...(isNonEmptyString(bookId) ? { bookId: bookId.trim() } : {}),
      requestHash,
      nowIso: claimNow.toISOString(),
      leaseExpiresAtIso: new Date(claimNow.getTime() + IDEMPOTENCY_LEASE_MS).toISOString(),
      expiresAtIso: new Date(claimNow.getTime() + IDEMPOTENCY_TTL_MS).toISOString(),
    });
    if (claim.action === 'conflict') {
      return error(409, 'idempotency_conflict', 'Idempotency key was already used with different request parameters.');
    }
    if (claim.action === 'return_completed') {
      return json(200, { ...(claim.record.resultJson ?? {}), quota: await quotaInfo(store, group, now) });
    }
    if (claim.action === 'wait_in_flight') {
      const waitStarted = Date.now();
      while (Date.now() - waitStarted < IN_FLIGHT_MAX_WAIT_MS) {
        await new Promise((resolve) => setTimeout(resolve, IN_FLIGHT_POLL_INTERVAL_MS));
        const rec = await store.getGeneration(installation.installationId, idempotencyKey);
        if (rec?.status === 'completed') {
          return json(200, { ...(rec.resultJson ?? {}), quota: await quotaInfo(store, group, now) });
        }
        if (rec?.status === 'failed') {
          return error(rec.errorStatus ?? 502, rec.errorCode ?? 'provider_error', rec.errorMessage ?? 'Provider request failed.');
        }
      }
      return json(202, { status: 'running', idempotencyKey, pollAfterMs: 2000 });
    }
  }

  const utcDate = utcDateKey(now());
  const reserve = isBookTask
    ? await store.reserveBookSlot(group.activationGroupId, (bookId as string).trim(), group.dailyBookLimit, utcDate)
    : await store.reserveSecondaryOp(group.activationGroupId, group.dailySecondaryLimit, utcDate);
  if (!reserve.allowed) {
    if (idempotencyKey) await store.deleteGeneration(installation.installationId, idempotencyKey);
    return quotaExceeded(isBookTask ? 'books' : 'secondary', await quotaInfo(store, group, now), reserve.used, reserve.limit);
  }

  const startedAt = Date.now();
  const createdAt = now().toISOString();
  try {
    const result = await executeWithFallback(provider, request, config.routing, candidates);
    const durationMs = Date.now() - startedAt;
    const providerUsed =
      result.routeAttempts?.[result.routeAttempts.length - 1]?.provider ?? candidates[0].provider;
    const imageCount =
      aiTask === 'cover' || aiTask === 'page_image' || aiTask === 'spot_image' ? 1 : 0;
    const refImageCount = result.refImageCount ?? 0;
    const charCount =
      result.charCount ?? (aiTask === 'tts' && typeof request.text === 'string' ? request.text.length : 0);
    const cacheWriteTokens = result.cacheWriteTokens ?? 0;
    const audioTokens = result.audioTokens ?? 0;
    const costSource = result.providerReportedCostUsd !== undefined ? 'provider_reported' as const : 'estimated' as const;
    const estimatedCostUsd = estimateCallCostUsd(
      {
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedTokens: result.cachedTokens,
        cacheWriteTokens,
        imageCount,
        refImageCount,
        audioTokens,
        charCount,
        providerReportedCostUsd: result.providerReportedCostUsd,
        routeAttempts: result.routeAttempts,
      },
      config.customPricing,
    );
    await store.putUsageLog({
      usageId: generateId('use'),
      installationId: installation.installationId,
      activationGroupId: group.activationGroupId,
      utcDate,
      task: aiTask,
      ...(isNonEmptyString(bookId) ? { bookId: bookId.trim() } : {}),
      provider: providerUsed,
      model: result.model,
      ...(result.routeAttempts ? { routeAttempts: result.routeAttempts } : {}),
      status: 'ok',
      durationMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cachedTokens: result.cachedTokens,
      ...(cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
      thoughtsTokens: result.thoughtsTokens ?? 0,
      ...(result.finishReason ? { finishReason: result.finishReason } : {}),
      imageCount,
      ...(refImageCount > 0 ? { refImageCount } : {}),
      ...(audioTokens > 0 ? { audioTokens } : {}),
      charCount,
      estimatedCostUsd,
      costSource,
      ...(result.providerRequestId ? { providerRequestId: result.providerRequestId } : {}),
      createdAt,
    });
    if (idempotencyKey) {
      await store.completeGeneration({
        installationId: installation.installationId,
        idempotencyKey,
        resultJson: result as unknown as Record<string, unknown>,
        updatedAtIso: now().toISOString(),
      });
      if (Math.random() < 0.05) void store.pruneExpiredGenerations(now().toISOString()).catch(() => {});
    }
    return json(200, { ...result, quota: await quotaInfo(store, group, now) });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message = redactText(err instanceof Error ? err.message : 'Provider request failed.');
    const failedModel = err instanceof RouteAttemptsError
      ? (err.failures[err.failures.length - 1]?.candidate.model ?? candidates[0].model)
      : candidates[0].model;
    const failedProvider = err instanceof RouteAttemptsError
      ? (err.failures[err.failures.length - 1]?.candidate.provider ?? candidates[0].provider)
      : candidates[0].provider;
    const routeAttempts = err instanceof RouteAttemptsError ? err.attempts : undefined;
    const estimatedCostUsd = estimateCallCostUsd({ model: failedModel, routeAttempts }, config.customPricing);
    await store.putUsageLog({
      usageId: generateId('use'),
      installationId: installation.installationId,
      activationGroupId: group.activationGroupId,
      utcDate,
      task: aiTask,
      ...(isNonEmptyString(bookId) ? { bookId: bookId.trim() } : {}),
      provider: failedProvider,
      model: failedModel,
      ...(routeAttempts ? { routeAttempts } : {}),
      status: 'error',
      durationMs,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      thoughtsTokens: 0,
      imageCount: 0,
      charCount: 0,
      estimatedCostUsd,
      errorCode: 'provider_error',
      errorMessage: message,
      createdAt,
    });
    if (idempotencyKey) {
      await store.failGeneration({
        installationId: installation.installationId,
        idempotencyKey,
        errorStatus: 502,
        errorCode: 'provider_error',
        errorMessage: message,
        updatedAtIso: now().toISOString(),
      });
    }
    return error(502, 'provider_error', message);
  }
}

async function handleGenerateRecovery(
  event: ApiEvent,
  store: BushiStore,
  installation: InstallationRecord,
  group: ActivationGroupRecord,
  now: () => Date,
): Promise<ApiResult> {
  const queryKey = new URLSearchParams(event.rawQueryString ?? '').get('idempotencyKey');
  const headerKey = getHeader(event, 'x-idempotency-key');
  const key = (queryKey ?? headerKey ?? '').trim();
  if (!key) return error(400, 'invalid_idempotency_key', 'idempotencyKey is required.');
  const rec = await store.getGeneration(installation.installationId, key);
  if (!rec || Date.parse(rec.expiresAt) <= now().getTime()) {
    return error(404, 'generation_not_found', 'No active or recent generation found for this key.');
  }
  if (rec.status === 'completed') {
    return json(200, { status: 'completed', ...(rec.resultJson ?? {}), quota: await quotaInfo(store, group, now) });
  }
  if (rec.status === 'running' && Date.parse(rec.leaseExpiresAt) > now().getTime()) {
    return json(202, { status: 'running', idempotencyKey: key, pollAfterMs: 2000 });
  }
  return error(rec.errorStatus ?? 502, rec.errorCode ?? 'generation_failed', rec.errorMessage ?? 'Generation did not complete.');
}

async function handleSkillsCompile(
  event: ApiEvent,
  store: BushiStore,
  provider: ProviderClient,
  installation: InstallationRecord,
  group: ActivationGroupRecord,
  now: () => Date,
): Promise<ApiResult> {
  const config = await store.getServerConfig();
  if (!config.features.allowCustomSkills) {
    return error(403, 'custom_skills_disabled', 'Custom skills are currently disabled.');
  }
  if (!capabilitiesFor(config, group, installation)[TASK_CAPABILITY.skill_compile]) {
    return error(403, 'capability_disabled', 'This AI capability is not enabled for this activation.');
  }
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const rawText = body.rawText;
  if (!isNonEmptyString(rawText) || rawText.trim().length < 4) {
    return error(400, 'invalid_text', 'Please enter a short description of what you want the story to teach.');
  }

  const skillCapabilities = capabilitiesFor(config, group, installation);
  let candidates: ReturnType<typeof candidateChainForTask> | undefined;
  if (body.candidate !== undefined) {
    if (!skillCapabilities.developerModeEnabled) {
      return error(403, 'capability_disabled', 'Model candidate override requires Developer Mode.');
    }
    const candidate = parseRequestedCandidate(body.candidate, config.routing, 'skill_compile');
    if (!candidate) return error(400, 'candidate_not_allowed', 'The requested provider/model is not allowlisted and compatible with skill compilation.');
    candidates = [candidate];
  }

  const utcDate = utcDateKey(now());
  const reserve = await store.reserveSecondaryOp(group.activationGroupId, group.dailySecondaryLimit, utcDate);
  if (!reserve.allowed) {
    return quotaExceeded('secondary', await quotaInfo(store, group, now), reserve.used, reserve.limit);
  }

  const startedAt = Date.now();
  const createdAt = now().toISOString();
  try {
    const {
      compiled,
      model,
      providerRequestId,
      inputTokens,
      outputTokens,
      cachedTokens,
      cacheWriteTokens,
      providerReportedCostUsd,
      routeAttempts,
    } = await compileCustomSkill(rawText, provider, config.routing, candidates);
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
    const costSource = providerReportedCostUsd !== undefined ? 'provider_reported' as const : 'estimated' as const;
    await store.putUsageLog({
      usageId: generateId('use'),
      installationId: installation.installationId,
      activationGroupId: group.activationGroupId,
      utcDate,
      task: 'skill_compile',
      provider: routeAttempts?.[routeAttempts.length - 1]?.provider ?? config.routing.skillCompileProvider,
      model,
      ...(routeAttempts ? { routeAttempts } : {}),
      status: 'ok',
      durationMs,
      inputTokens,
      outputTokens,
      cachedTokens,
      ...(cacheWriteTokens && cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
      estimatedCostUsd: estimateCallCostUsd(
        { model, inputTokens, outputTokens, cachedTokens, cacheWriteTokens, providerReportedCostUsd, routeAttempts },
        config.customPricing,
      ),
      costSource,
      ...(providerRequestId ? { providerRequestId } : {}),
      createdAt,
    });
    return json(200, { skillId, compiled, model, quota: await quotaInfo(store, group, now) });
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message = redactText(err instanceof Error ? err.message : 'Skill compile failed.');
    const defaultCandidate = candidates?.[0] ?? {
      provider: config.routing.skillCompileProvider,
      model: config.routing.skillCompileModel,
    };
    const failedCandidate = err instanceof RouteAttemptsError
      ? (err.failures[err.failures.length - 1]?.candidate ?? defaultCandidate)
      : defaultCandidate;
    const failedModel = failedCandidate.model;
    const routeAttempts = err instanceof RouteAttemptsError ? err.attempts : undefined;
    await store.putUsageLog({
      usageId: generateId('use'),
      installationId: installation.installationId,
      activationGroupId: group.activationGroupId,
      utcDate,
      task: 'skill_compile',
      provider: failedCandidate.provider,
      model: failedModel,
      ...(routeAttempts ? { routeAttempts } : {}),
      status: 'error',
      durationMs,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      estimatedCostUsd: estimateCallCostUsd({ model: failedModel, routeAttempts }, config.customPricing),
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

/** Legacy rows may predate write-time scrubbing; scrub PII/secrets again on every Admin read. */
function redactUsageRecord(record: UsageLogRecord): UsageLogRecord {
  return record.errorMessage ? { ...record, errorMessage: redactText(record.errorMessage) } : record;
}

function redactSkillLog(log: TeacherSkillLogRecord): TeacherSkillLogRecord {
  return {
    ...log,
    rawText: redactText(log.rawText),
    ...(log.compiled ? { compiled: { ...log.compiled, instruction: redactText(log.compiled.instruction) } } : {}),
  };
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

async function handleEvents(
  event: ApiEvent,
  store: BushiStore,
  installation: InstallationRecord,
  group: ActivationGroupRecord,
  now: () => Date,
): Promise<ApiResult> {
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
    stored.push({
      eventId,
      type: redactText(item.type.trim()),
      timestamp,
      installationId: installation.installationId,
      activationGroupId: group.activationGroupId,
      receivedAt,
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

async function handleFeedback(
  event: ApiEvent,
  store: BushiStore,
  installation: InstallationRecord,
  now: () => Date,
): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const type = body.type;
  if (type !== 'suggestion' && type !== 'issue' && type !== 'rating') return error(400, 'invalid_type', 'Feedback type must be suggestion, issue, or rating.');
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (type !== 'rating' && (!message || message.length > 2000)) return error(400, 'invalid_message', 'Feedback message must be between 1 and 2000 characters.');
  if (type === 'rating' && message.length > 2000) return error(400, 'invalid_message', 'Feedback message must be 2000 characters or fewer.');
  const validRatings = new Set(['loved', 'okay', 'disliked']);
  const rating = body.rating === undefined ? undefined : body.rating;
  if (rating !== undefined && (typeof rating !== 'string' || !validRatings.has(rating))) return error(400, 'invalid_rating', 'Feedback rating must be loved, okay, or disliked.');
  if (type === 'rating' && rating === undefined) return error(400, 'rating_required', 'A rating is required for rating feedback.');
  const validTags = new Set(['great_story', 'weird_image', 'arabic_tashkeel', 'voice_issue', 'too_long', 'too_short', 'other']);
  let tags: FeedbackRecord['tags'] | undefined;
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) return error(400, 'invalid_tags', 'Feedback tags must be an array.');
    if (body.tags.length > 7) return error(400, 'invalid_tags', 'Feedback can contain at most seven tags.');
    const deduped: NonNullable<FeedbackRecord['tags']> = [];
    for (const tag of body.tags) {
      if (typeof tag !== 'string' || !validTags.has(tag)) return error(400, 'invalid_tags', 'Feedback contains an unknown tag.');
      if (!deduped.includes(tag as NonNullable<FeedbackRecord['tags']>[number])) deduped.push(tag as NonNullable<FeedbackRecord['tags']>[number]);
    }
    tags = deduped;
  }
  const pageIndex = body.pageIndex;
  if (pageIndex !== undefined && (!isNonNegativeInt(pageIndex) || pageIndex > 1000)) return error(400, 'invalid_page_index', 'Feedback pageIndex must be an integer between 0 and 1000.');
  const screenshot = typeof body.screenshot === 'string' ? body.screenshot : undefined;
  if (screenshot) {
    if (screenshot.length > 300_000) return error(400, 'screenshot_too_large', 'Screenshot is too large.');
    try {
      const bytes = Buffer.from(screenshot, 'base64');
      if (bytes.length > 200_000) return error(400, 'screenshot_too_large', 'Screenshot is too large.');
    } catch {
      return error(400, 'invalid_screenshot', 'Screenshot is invalid.');
    }
  }
  const record: FeedbackRecord = {
    feedbackId: generateId('fb'),
    installationId: installation.installationId,
    type,
    message: redactText(message.slice(0, 2000)),
    ...(rating !== undefined ? { rating: rating as FeedbackRecord['rating'] } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(pageIndex !== undefined ? { pageIndex } : {}),
    screen: isNonEmptyString(body.screen) ? redactText(body.screen.trim().slice(0, 64)) : 'unknown',
    ...(isNonEmptyString(body.bookId) ? { bookId: body.bookId.trim().slice(0, 128) } : {}),
    ...(isNonEmptyString(body.bookTitle) ? { bookTitle: redactText(body.bookTitle.trim().slice(0, 200)) } : {}),
    language: body.language === 'ar' ? 'ar' : 'en',
    ...(isNonEmptyString(body.appVersion) ? { appVersion: body.appVersion.trim().slice(0, 32) } : {}),
    ...(isNonEmptyString(body.os) ? { os: body.os.trim().slice(0, 32) } : {}),
    ...(isNonEmptyString(body.theme) ? { theme: body.theme.trim().slice(0, 32) } : {}),
    ...(isNonEmptyString(body.colorMode) ? { colorMode: body.colorMode.trim().slice(0, 16) } : {}),
    ...(screenshot ? { screenshot } : {}),
    createdAt: now().toISOString(),
  };
  await store.putFeedback(record);
  return json(201, { feedbackId: record.feedbackId });
}
async function handleAdminFeedback(store: BushiStore): Promise<ApiResult> {
  const feedback = await store.listFeedback(100);
  return json(200, { feedback });
}

async function handleAdminUsage(store: BushiStore): Promise<ApiResult> {
  const usage = await store.listUsageLogs(500);
  return json(200, { usage: usage.map(redactUsageRecord) });
}

async function handleAdminTelemetry(store: BushiStore): Promise<ApiResult> {
  const events = await store.listTelemetryEvents(200);
  return json(200, {
    events: events.map((ev) => ({
      ...ev,
      type: redactText(ev.type),
      ...(ev.payload !== undefined ? { payload: redactObject(ev.payload) as Record<string, unknown> } : {}),
    })),
  });
}

// --- Owner admin routes (Better Auth session enforced by the Gen 3 SSR layer) ---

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
  const [installations, codes, storedGroups, usage, skillLogs, events, config] = await Promise.all([
    store.listInstallations(),
    store.listActivationCodes(),
    store.listActivationGroups(),
    store.listUsageLogs(1000),
    store.listTeacherSkillLogs(20),
    store.listTelemetryEvents(1000),
    store.getServerConfig(),
  ]);

  const currentTime = now();
  const todayUtc = utcDateKey(currentTime);

  // Resolving every installation migrates pilot records in place, so the hierarchy is complete.
  const resolved = await Promise.all(
    installations.map(async (installation) => ({ installation, group: await resolveGroup(store, installation, now) })),
  );
  const groupMap = new Map<string, ActivationGroupRecord>(storedGroups.map((group) => [group.activationGroupId, group]));
  for (const { group } of resolved) {
    if (!groupMap.has(group.activationGroupId)) groupMap.set(group.activationGroupId, group);
  }

  const installationIdsByGroup = new Map<string, Set<string>>();
  for (const { installation, group } of resolved) {
    const set = installationIdsByGroup.get(group.activationGroupId) ?? new Set<string>();
    set.add(installation.installationId);
    installationIdsByGroup.set(group.activationGroupId, set);
  }

  const groupList = await Promise.all(
    [...groupMap.values()]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(async (group) => {
        const quota = await store.getDailyQuota(group.activationGroupId, todayUtc);
        const linked = resolved.filter((entry) => entry.group.activationGroupId === group.activationGroupId);
        const memberIds = installationIdsByGroup.get(group.activationGroupId) ?? new Set<string>();
        // Pilot codes are linked through their original installation rather than a stored group id.
        const groupCodes = codes.filter(
          (code) =>
            code.activationGroupId === group.activationGroupId ||
            (!!code.installationId && memberIds.has(code.installationId)),
        );
        return {
          ...group,
          todayQuota: {
            books: { used: quota.bookIds.length, limit: group.dailyBookLimit },
            secondary: { used: quota.secondaryOps, limit: group.dailySecondaryLimit },
          },
          installationCount: linked.length,
          activeInstallations: linked.filter((entry) => !entry.installation.revoked).length,
          codes: groupCodes.map(({ codeHash, ...rest }) => ({ codeId: codeHash, ...rest })),
          installations: linked.map((entry) => publicInstallation(entry.installation)),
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

  const analytics = summarizeAnalytics(usage, events, currentTime, config.customPricing);

  return json(200, {
    overview: {
      todayUtc,
      booksGeneratedToday,
      aiCallsToday: byDay[todayUtc]?.calls ?? 0,
      errorsLast24Hours,
    },
    groups: {
      total: groupList.length,
      active: groupList.filter((group) => !group.revoked).length,
      paused: groupList.filter((group) => group.redemptionsPaused && !group.revoked).length,
      revoked: groupList.filter((group) => group.revoked).length,
      list: groupList,
    },
    installations: {
      total: installations.length,
      active: installations.filter((i) => !i.revoked).length,
      revoked: installations.filter((i) => i.revoked).length,
    },
    codes: {
      total: codes.length,
      redeemed: codes.filter((c) => !!c.redeemedAt).length,
      revoked: codes.filter((c) => !!c.revoked).length,
    },
    usage: {
      totals,
      byTask,
      byDay,
      recent: usage.slice(0, 50).map(redactUsageRecord),
      recentErrors: usage.filter((u) => u.status === 'error').slice(0, 10).map(redactUsageRecord),
    },
    telemetry: { recentCount: events.length },
    teacherSkillLogs: skillLogs.map(redactSkillLog),
    ...analytics,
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
  const dailySecondaryLimit = body.dailySecondaryLimit === undefined ? DEFAULT_DAILY_SECONDARY_LIMIT : body.dailySecondaryLimit;
  if (!isNonNegativeInt(dailySecondaryLimit)) {
    return error(400, 'invalid_limit', 'dailySecondaryLimit must be a non-negative integer.');
  }
  const label = isNonEmptyString(body.label) ? body.label.trim() : 'Activation code';
  const { plain, hash, preview } = generateActivationCode();
  const createdAt = now().toISOString();
  const activationGroupId = generateId('grp');
  const group: ActivationGroupRecord = {
    activationGroupId,
    label,
    revoked: false,
    redemptionsPaused: false,
    dailyBookLimit,
    dailySecondaryLimit,
    developerModeEnabled: false,
    createdAt,
    updatedAt: createdAt,
  };
  await store.putActivationGroup(group);
  const record: ActivationCodeRecord = {
    codeHash: hash,
    codePreview: preview,
    label,
    mode: mode as InstallationMode,
    dailyBookLimit,
    activationGroupId,
    redemptionsPaused: false,
    redemptionCount: 0,
    createdAt,
  };
  await store.putActivationCode(record);
  return json(201, { code: plain, codePreview: preview, codeId: hash, activationGroupId, label, mode, dailyBookLimit, dailySecondaryLimit, createdAt });
}

async function handleAdminUpdateGroup(event: ApiEvent, store: BushiStore, groupId: string): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const allowedKeys = ['label', 'revoked', 'redemptionsPaused', 'dailyBookLimit', 'dailySecondaryLimit', 'developerModeEnabled', 'capabilities'];
  for (const key of Object.keys(body)) {
    if (!allowedKeys.includes(key)) return error(400, 'invalid_field', `Unknown field: ${key}.`);
  }
  const patch: Partial<Pick<ActivationGroupRecord, 'label' | 'revoked' | 'redemptionsPaused' | 'dailyBookLimit' | 'dailySecondaryLimit' | 'developerModeEnabled' | 'capabilities'>> = {};
  if (body.label !== undefined) {
    if (!isNonEmptyString(body.label)) return error(400, 'invalid_label', 'label must be a non-empty string.');
    patch.label = body.label.trim();
  }
  for (const key of ['revoked', 'redemptionsPaused', 'developerModeEnabled'] as const) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') return error(400, 'invalid_boolean', `${key} must be a boolean.`);
      patch[key] = body[key] as boolean;
    }
  }
  for (const key of ['dailyBookLimit', 'dailySecondaryLimit'] as const) {
    if (body[key] !== undefined) {
      if (!isNonNegativeInt(body[key])) return error(400, 'invalid_limit', `${key} must be a non-negative integer.`);
      patch[key] = body[key] as number;
    }
  }
  if (body.capabilities !== undefined) {
    const problem = validateCapabilities(body.capabilities);
    if (problem) return error(400, 'invalid_config', problem);
    patch.capabilities = body.capabilities as Partial<AiCapabilities>;
  }
  if (Object.keys(patch).length === 0) return error(400, 'empty_patch', 'Provide at least one field to update.');
  const updated = await store.updateActivationGroup(groupId, patch);
  if (!updated) return error(404, 'not_found', 'Activation group not found.');
  // Resuming a group reopens its codes, including a rotated code that inherited the pause.
  if (patch.redemptionsPaused === false) {
    const codes = await store.listActivationCodes();
    for (const code of codes) {
      if (code.activationGroupId === groupId && !code.revoked && code.redemptionsPaused) {
        await store.updateActivationCode(code.codeHash, { redemptionsPaused: false });
      }
    }
  }
  return json(200, { group: updated });
}

/** Reissue a compromised code inside the same group; existing devices keep their credentials. */
async function handleAdminRotateCode(event: ApiEvent, store: BushiStore, groupId: string, now: () => Date): Promise<ApiResult> {
  const group = await store.getActivationGroup(groupId);
  if (!group) return error(404, 'not_found', 'Activation group not found.');
  const codes = await store.listActivationCodes();
  const timestamp = now().toISOString();
  for (const code of codes) {
    if (code.activationGroupId === groupId && !code.revoked) {
      await store.updateActivationCode(code.codeHash, { revoked: true, rotatedAt: timestamp });
    }
  }
  const { plain, hash, preview } = generateActivationCode();
  const record: ActivationCodeRecord = {
    codeHash: hash,
    codePreview: preview,
    label: group.label,
    mode: 'family',
    dailyBookLimit: group.dailyBookLimit,
    activationGroupId: groupId,
    // A rotated code must never reopen a group whose redemptions are paused.
    redemptionsPaused: group.redemptionsPaused === true,
    redemptionCount: 0,
    createdAt: timestamp,
  };
  await store.putActivationCode(record);
  return json(201, { code: plain, codePreview: preview, codeId: hash, activationGroupId: groupId, createdAt: timestamp });
}

async function handleAdminUpdateCode(event: ApiEvent, store: BushiStore, codeHash: string): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const allowedKeys = ['label', 'redemptionsPaused', 'revoked'];
  for (const key of Object.keys(body)) {
    if (!allowedKeys.includes(key)) return error(400, 'invalid_field', `Unknown field: ${key}.`);
  }
  const patch: Partial<Pick<ActivationCodeRecord, 'label' | 'redemptionsPaused' | 'revoked'>> = {};
  if (body.label !== undefined) {
    if (!isNonEmptyString(body.label)) return error(400, 'invalid_label', 'label must be a non-empty string.');
    patch.label = body.label.trim();
  }
  for (const key of ['redemptionsPaused', 'revoked'] as const) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') return error(400, 'invalid_boolean', `${key} must be a boolean.`);
      patch[key] = body[key] as boolean;
    }
  }
  if (Object.keys(patch).length === 0) return error(400, 'empty_patch', 'Provide at least one field to update.');
  const updated = await store.updateActivationCode(codeHash, patch);
  if (!updated) return error(404, 'not_found', 'Activation code not found.');
  const { codeHash: _hash, ...rest } = updated;
  return json(200, { code: { codeId: updated.codeHash, ...rest } });
}

function validateCapabilities(value: unknown): string | null {
  if (!isRecord(value)) return 'capabilities must be an object.';
  const keys: (keyof AiCapabilities)[] = [
    'canGenerateStories',
    'canTranscribeVoice',
    'canGenerateImages',
    'canRegenerateImages',
    'canUseReadAloud',
    'canPreviewVoices',
    'developerModeEnabled',
  ];
  for (const [key, entry] of Object.entries(value)) {
    if (!keys.includes(key as keyof AiCapabilities)) return `Unknown capability: ${key}.`;
    if (typeof entry !== 'boolean') return `capabilities.${key} must be a boolean.`;
  }
  return null;
}

async function handleAdminUpdateInstallation(event: ApiEvent, store: BushiStore, installationId: string): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_body', 'Request body must be a JSON object.');
  const allowedKeys = ['mode', 'dailyBookLimit', 'dailySecondaryLimit', 'revoked', 'label', 'displayName', 'email', 'developerModeEnabled'];
  for (const key of Object.keys(body)) {
    if (!allowedKeys.includes(key)) return error(400, 'invalid_field', `Unknown field: ${key}.`);
  }
  const patch: Partial<Pick<InstallationRecord, 'label' | 'displayName' | 'email' | 'mode' | 'dailyBookLimit' | 'dailySecondaryLimit' | 'revoked' | 'developerModeEnabled'>> = {};
  if (body.developerModeEnabled !== undefined) {
    if (typeof body.developerModeEnabled !== 'boolean') return error(400, 'invalid_boolean', 'developerModeEnabled must be a boolean.');
    patch.developerModeEnabled = body.developerModeEnabled;
  }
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
  if (body.email !== undefined) {
    const email = normalizeEmail(body.email);
    if (!email) return error(400, 'invalid_email', 'email must be a valid contact email address.');
    patch.email = email;
  }
  if (Object.keys(patch).length === 0) return error(400, 'empty_patch', 'Provide at least one field to update.');

  const updated = await store.updateInstallation(installationId, patch);
  if (!updated) return error(404, 'not_found', 'Installation not found.');
  return json(200, { installation: publicInstallation(updated) });
}

function validateRouting(value: unknown): string | null {
  if (!isRecord(value)) return 'routing must be an object.';
  const modelFields = [
    'outlineModel',
    'storyModel',
    'coverModel',
    'pageImageModel',
    'pageSpotImageModel',
    'ttsModel',
    'sttModel',
    'skillCompileModel',
  ];
  const providerFields = [
    'outlineProvider',
    'storyProvider',
    'coverProvider',
    'pageImageProvider',
    'pageSpotImageProvider',
    'ttsProvider',
    'sttProvider',
    'skillCompileProvider',
  ];
  for (const field of ['alibabaBaseUrl', 'geminiBaseUrl', ...modelFields]) {
    if (!isNonEmptyString(value[field])) return `routing.${field} must be a non-empty string.`;
  }
  for (const urlField of ['alibabaBaseUrl', 'geminiBaseUrl'] as const) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL((value[urlField] as string).trim());
    } catch {
      return `routing.${urlField} must be a valid https:// URL.`;
    }
    if (parsedUrl.protocol !== 'https:') {
      return `routing.${urlField} must use the https:// protocol.`;
    }
  }
  for (const optUrlField of ['bflBaseUrl', 'recraftBaseUrl', 'inworldBaseUrl'] as const) {
    if (value[optUrlField] === undefined) continue;
    if (!isNonEmptyString(value[optUrlField])) {
      return `routing.${optUrlField} must be a valid https:// URL.`;
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL((value[optUrlField] as string).trim());
    } catch {
      return `routing.${optUrlField} must be a valid https:// URL.`;
    }
    if (parsedUrl.protocol !== 'https:') {
      return `routing.${optUrlField} must use the https:// protocol.`;
    }
  }
  if (value.bedrockRegion !== undefined) {
    if (!isNonEmptyString(value.bedrockRegion) || !/^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(value.bedrockRegion.trim())) {
      return 'routing.bedrockRegion must be a valid AWS region (e.g. eu-central-1).';
    }
  }
  for (const field of providerFields) {
    if (!ALL_AI_PROVIDERS.includes(value[field] as AiProvider)) {
      return `routing.${field} must be one of ${ALL_AI_PROVIDERS.join(', ')}.`;
    }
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
  const providerModelFields = [
    ['outline', 'outlineProvider', 'outlineModel'],
    ['story', 'storyProvider', 'storyModel'],
    ['cover', 'coverProvider', 'coverModel'],
    ['pageImage', 'pageImageProvider', 'pageImageModel'],
    ['pageSpotImage', 'pageSpotImageProvider', 'pageSpotImageModel'],
    ['tts', 'ttsProvider', 'ttsModel'],
    ['stt', 'sttProvider', 'sttModel'],
    ['skillCompile', 'skillCompileProvider', 'skillCompileModel'],
  ] as const;
  for (const [slot, providerField, modelField] of providerModelFields) {
    const provider = value[providerField] as AiProvider;
    const model = value[modelField] as string;
    if (!isModelCompatibleForSlot(provider, model, slot)) {
      return `routing.${modelField} ("${model}") is not compatible with ${provider} ${slot} capability.`;
    }
  }
  if (value.geminiThinkingBudget !== undefined) {
    const budget = value.geminiThinkingBudget;
    if (typeof budget !== 'number' || !Number.isInteger(budget) || budget < -1 || budget > 24576) {
      return 'routing.geminiThinkingBudget must be an integer between -1 and 24576.';
    }
  }
  if (value.fallbacks !== undefined) {
    if (!isRecord(value.fallbacks)) return 'routing.fallbacks must be an object.';
    const slots = ['outline', 'story', 'cover', 'pageImage', 'pageSpotImage', 'tts', 'stt', 'skillCompile'];
    for (const [slot, list] of Object.entries(value.fallbacks)) {
      if (!slots.includes(slot)) return `Unknown routing.fallbacks slot: ${slot}.`;
      if (!Array.isArray(list)) return `routing.fallbacks.${slot} must be an array.`;
      if (list.length > MAX_ROUTE_FALLBACKS) {
        return `routing.fallbacks.${slot} may contain at most ${MAX_ROUTE_FALLBACKS} backups.`;
      }
      for (const candidate of list) {
        if (!isRecord(candidate)) return `Each routing.fallbacks.${slot} entry must be an object.`;
        if (!ALL_AI_PROVIDERS.includes(candidate.provider as AiProvider)) {
          return `routing.fallbacks.${slot}.provider must be one of ${ALL_AI_PROVIDERS.join(', ')}.`;
        }
        if (!isNonEmptyString(candidate.model)) return `routing.fallbacks.${slot}.model must be a non-empty string.`;
        if (!allowed.has(candidate.model)) {
          return `routing.fallbacks.${slot} model "${candidate.model}" must be included in routing.allowedModels.`;
        }
        if (!isModelCompatibleForSlot(candidate.provider as AiProvider, candidate.model, slot as RouteSlot)) {
          return `routing.fallbacks.${slot} model "${candidate.model}" is not compatible with ${candidate.provider} ${slot} capability.`;
        }
      }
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
  const knownKeys = ['routing', 'builtinSkills', 'verifiedReferences', 'features', 'capabilities', 'policy', 'customPricing'];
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
  if (body.capabilities !== undefined) {
    const problem = validateCapabilities(body.capabilities);
    if (problem) return error(400, 'invalid_config', problem);
    next.capabilities = { ...current.capabilities, ...(body.capabilities as Partial<AiCapabilities>) };
  }
  if (body.policy !== undefined) {
    if (!isRecord(body.policy)) return error(400, 'invalid_config', 'policy must be an object.');
    const maxPages = body.policy.maxPages;
    if (typeof maxPages !== 'number' || !Number.isInteger(maxPages) || maxPages < 4 || maxPages > 30) {
      return error(400, 'invalid_config', 'policy.maxPages must be an integer between 4 and 30.');
    }
    next.policy = { ...current.policy, maxPages };
  }
  if (body.customPricing !== undefined) {
    if (!isRecord(body.customPricing)) return error(400, 'invalid_config', 'customPricing must be an object.');
    const pricingFields = [
      'inputPerMillionUsd',
      'cachedInputPerMillionUsd',
      'cacheWritePerMillionUsd',
      'outputPerMillionUsd',
      'thinkingPerMillionUsd',
      'perImageUsd',
      'perRefImageUsd',
      'audioTokensPerMillionUsd',
      'charsPerMillionUsd',
    ];
    for (const [modelName, entry] of Object.entries(body.customPricing)) {
      if (!isRecord(entry)) return error(400, 'invalid_config', `customPricing.${modelName} must be an object.`);
      for (const [field, val] of Object.entries(entry)) {
        if (!pricingFields.includes(field)) {
          return error(400, 'invalid_config', `Unknown customPricing field: ${field}.`);
        }
        if (val !== undefined && (typeof val !== 'number' || !Number.isFinite(val) || val < 0)) {
          return error(400, 'invalid_config', `customPricing.${modelName}.${field} must be a non-negative number.`);
        }
      }
    }
    next.customPricing = body.customPricing as ServerConfig['customPricing'];
  }
  next.version = current.version + 1;
  const saved = await store.saveServerConfig(next);
  return json(200, { config: saved, providerCredentials: getProviderCredentialStatus() });
}

async function handleAdminRoutingTest(event: ApiEvent, store: BushiStore): Promise<ApiResult> {
  const body = parseBody(event);
  if (!body) return error(400, 'invalid_json', 'Request body must be valid JSON.');
  const rawProvider = body.provider;
  if (!ALL_AI_PROVIDERS.includes(rawProvider as AiProvider)) {
    return error(400, 'validation_error', `provider must be one of ${ALL_AI_PROVIDERS.join(', ')}.`);
  }
  const provider = rawProvider as AiProvider;
  const model = body.model !== undefined ? (isNonEmptyString(body.model) ? body.model.trim() : null) : undefined;
  if (model === null) return error(400, 'validation_error', 'model must be a non-empty string when provided.');

  const config = await store.getServerConfig();
  const defaultBaseUrls: Record<Exclude<AiProvider, 'bedrock'>, string> = {
    gemini: config.routing.geminiBaseUrl,
    alibaba: config.routing.alibabaBaseUrl,
    bfl: config.routing.bflBaseUrl || 'https://api.eu.bfl.ai/v1',
    recraft: config.routing.recraftBaseUrl || 'https://external.api.recraft.ai/v1',
    inworld: config.routing.inworldBaseUrl || 'https://api.inworld.ai',
  };
  let baseUrl = provider === 'bedrock' ? '' : defaultBaseUrls[provider];
  if (body.baseUrl !== undefined) {
    if (!isNonEmptyString(body.baseUrl)) return error(400, 'validation_error', 'baseUrl must be a non-empty https:// URL.');
    try {
      const parsed = new URL(body.baseUrl.trim());
      if (parsed.protocol !== 'https:') return error(400, 'validation_error', 'baseUrl must use the https:// protocol.');
      baseUrl = body.baseUrl.trim();
    } catch {
      return error(400, 'validation_error', 'baseUrl must be a valid https:// URL.');
    }
  }

  let region = config.routing.bedrockRegion || process.env.BEDROCK_REGION || process.env.AWS_REGION || 'eu-central-1';
  if (body.region !== undefined) {
    if (!isNonEmptyString(body.region) || !/^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(body.region.trim())) {
      return error(400, 'validation_error', 'region must be a valid AWS region (e.g. eu-central-1).');
    }
    region = body.region.trim();
  }

  const apiKeySources: Record<Exclude<AiProvider, 'bedrock'>, () => string> = {
    gemini: () => process.env.GEMINI_API_KEY ?? '',
    alibaba: () => process.env.ALIBABA_API_KEY ?? '',
    bfl: () => process.env.BFL_API_KEY ?? '',
    recraft: () => process.env.RECRAFT_API_KEY ?? '',
    inworld: () => process.env.INWORLD_API_KEY ?? '',
  };

  const result = await testProviderConnection({
    provider,
    baseUrl,
    ...(provider === 'bedrock'
      ? {
          region,
          bedrockCredentials: {
            bearerToken: () => process.env.BEDROCK_API_KEY ?? process.env.AWS_BEARER_TOKEN_BEDROCK ?? '',
            accessKeyId: () => process.env.AWS_ACCESS_KEY_ID ?? '',
            secretAccessKey: () => process.env.AWS_SECRET_ACCESS_KEY ?? '',
            sessionToken: () => process.env.AWS_SESSION_TOKEN ?? '',
            region: () => process.env.BEDROCK_REGION ?? process.env.AWS_REGION ?? '',
          },
        }
      : { apiKeySource: apiKeySources[provider] }),
    ...(model ? { model } : {}),
  });
  return json(200, result);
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
    usage: usage.map(redactUsageRecord),
    // Re-redact on the way out: pilot-era events may predate server-side email scrubbing.
    telemetry: telemetry.map((ev) => ({
      ...ev,
      type: redactText(ev.type),
      ...(ev.payload !== undefined ? { payload: redactObject(ev.payload) as Record<string, unknown> } : {}),
    })),
    teacherSkillLogs: teacherSkillLogs.map(redactSkillLog),
  });
}

async function dispatchAdmin(event: ApiEvent, method: string, path: string, store: BushiStore, defaultBookLimit: number, now: () => Date): Promise<ApiResult> {
  const segments = path.split('/').filter(Boolean); // ['admin', ...]
  const section = segments[1];
  if (section === 'feedback' && segments.length === 2) {
    return method === 'GET' ? handleAdminFeedback(store) : error(405, 'method_not_allowed', 'Use GET /admin/feedback.');
  }
  if (section === 'summary' && segments.length === 2) {
    return method === 'GET' ? handleAdminSummary(store, now) : error(405, 'method_not_allowed', 'Use GET /admin/summary.');
  }
  if (section === 'usage' && segments.length === 2) {
    return method === 'GET' ? handleAdminUsage(store) : error(405, 'method_not_allowed', 'Use GET /admin/usage.');
  }
  if (section === 'telemetry' && segments.length === 2) {
    return method === 'GET' ? handleAdminTelemetry(store) : error(405, 'method_not_allowed', 'Use GET /admin/telemetry.');
  }
  if (section === 'codes' && segments.length === 2) {
    return method === 'POST' ? handleAdminCreateCode(event, store, defaultBookLimit, now) : error(405, 'method_not_allowed', 'Use POST /admin/codes.');
  }
  if (section === 'codes' && segments.length === 3) {
    return method === 'PUT'
      ? handleAdminUpdateCode(event, store, segments[2])
      : error(405, 'method_not_allowed', 'Use PUT /admin/codes/:codeId.');
  }
  if (section === 'groups' && segments.length === 3) {
    return method === 'PUT'
      ? handleAdminUpdateGroup(event, store, segments[2])
      : error(405, 'method_not_allowed', 'Use PUT /admin/groups/:id.');
  }
  if (section === 'groups' && segments.length === 4 && segments[3] === 'rotate') {
    return method === 'POST'
      ? handleAdminRotateCode(event, store, segments[2], now)
      : error(405, 'method_not_allowed', 'Use POST /admin/groups/:id/rotate.');
  }
  if (section === 'installations' && segments.length === 3) {
    return method === 'PUT'
      ? handleAdminUpdateInstallation(event, store, segments[2])
      : error(405, 'method_not_allowed', 'Use PUT /admin/installations/:id.');
  }
  if (section === 'config' && segments.length === 2) {
    if (method === 'GET') {
      const config = await store.getServerConfig();
      return json(200, { config, providerCredentials: getProviderCredentialStatus() }, { etag: configEtag(config, config.capabilities) });
    }
    if (method === 'PUT') return handleAdminConfigPut(event, store);
    return error(405, 'method_not_allowed', 'Use GET or PUT /admin/config.');
  }
  if (section === 'routing' && segments.length === 3 && segments[2] === 'test') {
    return method === 'POST' ? handleAdminRoutingTest(event, store) : error(405, 'method_not_allowed', 'Use POST /admin/routing/test.');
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
        return method === 'POST' ? await handleActivate(event, store, defaultBookLimit, now) : error(405, 'method_not_allowed', 'Use POST /activate.');
      }

      if (path === '/admin' || path.startsWith('/admin/')) {
        const adminDenied = checkAdminAuth(event, adminEmails);
        if (adminDenied) return adminDenied;
        return await dispatchAdmin(event, method, path, store, defaultBookLimit, now);
      }

      const authed = await authenticate(event, store, now);
      if ('statusCode' in authed) return authed;
      const { installation, group } = authed;

      if (path === '/config') {
        return method === 'GET' ? await handleConfig(event, store, installation, group, now) : error(405, 'method_not_allowed', 'Use GET /config.');
      }
      if (path === '/generate') {
        if (method === 'GET') return await handleGenerateRecovery(event, store, installation, group, now);
        return method === 'POST' ? await handleGenerate(event, store, provider, installation, group, now) : error(405, 'method_not_allowed', 'Use GET or POST /generate.');
      }
      if (path === '/skills/compile') {
        return method === 'POST' ? await handleSkillsCompile(event, store, provider, installation, group, now) : error(405, 'method_not_allowed', 'Use POST /skills/compile.');
      }
      if (path === '/events') {
        return method === 'POST' ? await handleEvents(event, store, installation, group, now) : error(405, 'method_not_allowed', 'Use POST /events.');
      }
      if (path === '/feedback') {
        return method === 'POST' ? await handleFeedback(event, store, installation, now) : error(405, 'method_not_allowed', 'Use POST /feedback.');
      }
      return error(404, 'not_found', 'Unknown route.');
    } catch (err) {
      console.error('bushi-api unhandled error', err);
      return error(500, 'internal_error', 'Something went wrong. Please try again.');
    }
  };
}

export interface WebDispatcherDeps extends HandlerDeps {
  resolveAdminEmail?: (request: Request) => Promise<string | null>;
  /** Heartbeat interval for SSE POST /generate responses (default 5000ms). */
  sseHeartbeatMs?: number;
}

function buildSseErrorPayload(result: ApiResult): string {
  try {
    const parsed = result.body ? (JSON.parse(result.body) as Record<string, unknown>) : {};
    return JSON.stringify({ status: result.statusCode, ...parsed });
  } catch {
    return JSON.stringify({
      status: result.statusCode,
      error: { code: 'internal_error', message: result.body || `Request failed (${result.statusCode}).` },
    });
  }
}

export function createWebDispatcher(deps: WebDispatcherDeps): (request: Request) => Promise<Response> {
  const handler = createHandler(deps);
  const sseHeartbeatMs = Math.max(25, deps.sseHeartbeatMs ?? DEFAULT_SSE_HEARTBEAT_MS);

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const headers: Record<string, string | undefined> = {};
    request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    const body =
      method === "GET" || method === "HEAD" || method === "OPTIONS"
        ? null
        : await request.text();

    let adminEmail: string | null = null;
    if ((url.pathname === "/admin" || url.pathname.startsWith("/admin/")) && deps.resolveAdminEmail) {
      adminEmail = await deps.resolveAdminEmail(request);
    }

    const event: ApiEvent = {
      rawPath: url.pathname,
      rawQueryString: url.search.slice(1),
      headers,
      body,
      requestContext: {
        http: { method },
        ...(adminEmail ? { authorizer: { jwt: { claims: { email: adminEmail } } } } : {}),
      },
    };

    const wantsSse =
      method === "POST" &&
      url.pathname === "/generate" &&
      (headers["accept"] ?? "").toLowerCase().includes("text/event-stream");

    if (wantsSse) {
      const encoder = new TextEncoder();
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let closed = false;

      const safeEnqueue = (controller: ReadableStreamDefaultController<Uint8Array>, chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
        }
      };

      const safeClose = (controller: ReadableStreamDefaultController<Uint8Array>) => {
        if (closed) return;
        closed = true;
        try {
          controller.close();
        } catch {
          // Stream already closed by client disconnect.
        }
      };

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          // Flush first byte immediately so CloudFront's 30s silent origin-read timeout never fires.
          safeEnqueue(controller, ": connected\n\n");
          heartbeat = setInterval(() => {
            safeEnqueue(controller, ": keepalive\n\n");
          }, sseHeartbeatMs);

          void handler(event)
            .then((result) => {
              if (heartbeat) {
                clearInterval(heartbeat);
                heartbeat = null;
              }
              if (result.statusCode === 200) {
                safeEnqueue(controller, `event: result\ndata: ${result.body ?? "{}"}\n\n`);
              } else if (result.statusCode === 202) {
                safeEnqueue(controller, `event: pending\ndata: ${result.body ?? "{}"}\n\n`);
              } else {
                safeEnqueue(controller, `event: error\ndata: ${buildSseErrorPayload(result)}\n\n`);
              }
              safeClose(controller);
            })
            .catch((err) => {
              if (heartbeat) {
                clearInterval(heartbeat);
                heartbeat = null;
              }
              console.error("bushi-api sse unhandled error", err);
              safeEnqueue(
                controller,
                `event: error\ndata: ${JSON.stringify({ status: 500, error: { code: "internal_error", message: "Something went wrong. Please try again." } })}\n\n`,
              );
              safeClose(controller);
            });
        },
        cancel() {
          closed = true;
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          // Intentionally let handler(event) finish so the completed result is saved to ai_generations.
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          "x-accel-buffering": "no",
          ...CORS_HEADERS,
        },
      });
    }

    const result = await handler(event);
    const responseBody =
      result.statusCode === 204 || result.statusCode === 304 ? null : (result.body ?? "");

    return new Response(responseBody, {
      status: result.statusCode,
      headers: result.headers,
    });
  };
}
