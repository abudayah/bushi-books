import { createHash, createHmac } from 'node:crypto';
import { redactText } from './crypto';
import type { AiProvider, AiTaskType, GeminiThinkingLevel, ModelRoutingConfig, RouteCandidate, RouteSlot, UsageRouteAttempt } from './types';
import { isModelCompatibleForSlot } from './modelRegistry';

export const ALL_AI_PROVIDERS: readonly AiProvider[] = [
  'alibaba',
  'gemini',
  'bedrock',
  'bfl',
  'recraft',
  'inworld',
];

export interface ProviderChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ProviderGenerateRequest {
  task: AiTaskType;
  bookId?: string;
  messages?: ProviderChatMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  // Image task fields
  prompt?: string;
  negativePrompt?: string;
  size?: string;
  inputImage?: string;
  // TTS task fields
  text?: string;
  voice?: string;
  // Voice transcription ("Tell Bushi") fields
  audioData?: string;
  language?: string;
}

export interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
}

export interface ProviderGenerateResult {
  model: string;
  providerRequestId?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cacheWriteTokens?: number;
  thoughtsTokens?: number;
  finishReason?: string;
  refImageCount?: number;
  audioTokens?: number;
  charCount?: number;
  /** Exact USD cost reported directly by the provider API (e.g. BFL cost credits, Recraft credits). */
  providerReportedCostUsd?: number;
  text?: string;
  imageUrl?: string;
  imageBase64?: string;
  audioBase64?: string;
  mimeType?: string;
  wordTimestamps?: WordTimestamp[];
  routeAttempts?: UsageRouteAttempt[];
}

/** Provider failure carrying enough metadata for the router to decide whether a backup is worth trying. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
    readonly incurredCostUsd?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface RouteAttemptFailure {
  candidate: RouteCandidate;
  error: Error;
}

/** Every candidate route for a task failed; exposes each attempt for usage logging. */
export class RouteAttemptsError extends Error {
  constructor(
    readonly failures: RouteAttemptFailure[],
    readonly attempts: UsageRouteAttempt[] = [],
  ) {
    super(failures[failures.length - 1]?.error.message ?? 'All provider routes failed.');
    this.name = 'RouteAttemptsError';
  }
}

/** Retry only provider responses known to be transient; auth and validation failures stop. */
function isRetryableStatus(status: number): boolean {
  return status === 404 || status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

function isRetryableFailure(error: unknown): boolean {
  if (error instanceof ProviderError) return error.retryable;
  // fetch() uses TypeError for network failures; Node may use AbortError/TimeoutError.
  if (error instanceof TypeError) return true;
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

function geminiHttpError(operation: string, status: number, rawMessage?: string): ProviderError {
  const detail = rawMessage?.trim();
  const keyRejected = status === 401 || status === 403 ||
    (status === 400 && Boolean(detail && /api[ _-]?key.*(not valid|invalid|rejected)|invalid.*api[ _-]?key|api_key_invalid/i.test(detail)));
  const message = keyRejected
    ? 'Gemini rejected the configured GEMINI_API_KEY (HTTP ' + status + '). Verify the secret value in Amplify and that the key is valid for the Google Gemini API.'
    : redactText(detail || ('Gemini ' + operation + ' error (' + status + ')'));
  return new ProviderError(message, status, !keyRejected && status !== 200 && isRetryableStatus(status));
}

export interface ProviderClient {
  /** `candidate` overrides the task's primary route; the router passes it to try backups. */
  execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig, candidate?: RouteCandidate): Promise<ProviderGenerateResult>;
}

const ALIBABA_TTS_VOICES = ['Cherry', 'Serena', 'Ethan', 'Chelsie'] as const;
const GEMINI_TTS_VOICES = [
  'Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe',
  'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina', 'Erinome', 'Algenib',
  'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima',
  'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia', 'Sadaltager', 'Sulafat',
] as const;
const MAX_AUDIO_DATA_URL_LENGTH = 14 * 1024 * 1024;

function sanitizeTtsVoice(voice?: string): string {
  if (!voice) return 'Cherry';
  const normalized = voice.trim().toLowerCase();
  return ALIBABA_TTS_VOICES.find((v) => v.toLowerCase() === normalized) ?? 'Cherry';
}

function sanitizeGeminiTtsVoice(voice?: string): string {
  if (!voice) return 'Sulafat';
  const normalized = voice.trim().toLowerCase();
  return GEMINI_TTS_VOICES.find((v) => v.toLowerCase() === normalized) ?? 'Sulafat';
}

const TASK_SLOT: Record<AiTaskType, RouteSlot> = {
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

const SLOT_PROVIDER: Record<RouteSlot, keyof ModelRoutingConfig> = {
  outline: 'outlineProvider',
  story: 'storyProvider',
  cover: 'coverProvider',
  pageImage: 'pageImageProvider',
  pageSpotImage: 'pageSpotImageProvider',
  tts: 'ttsProvider',
  stt: 'sttProvider',
  skillCompile: 'skillCompileProvider',
};

const SLOT_MODEL: Record<RouteSlot, keyof ModelRoutingConfig> = {
  outline: 'outlineModel',
  story: 'storyModel',
  cover: 'coverModel',
  pageImage: 'pageImageModel',
  pageSpotImage: 'pageSpotImageModel',
  tts: 'ttsModel',
  stt: 'sttModel',
  skillCompile: 'skillCompileModel',
};

export function resolveModelForTask(task: AiTaskType, routing: ModelRoutingConfig): string {
  const chosen = routing[SLOT_MODEL[TASK_SLOT[task]]] as string;
  if (!routing.allowedModels.includes(chosen)) {
    throw new ProviderError(`Model "${chosen}" is not in the server allowlist.`, 0, false);
  }
  return chosen;
}

/** The primary (provider, model) pair a task routes to before any backups. */
export function primaryCandidateForTask(task: AiTaskType, routing: ModelRoutingConfig): RouteCandidate {
  const slot = TASK_SLOT[task];
  return {
    provider: routing[SLOT_PROVIDER[slot]] as AiProvider,
    model: routing[SLOT_MODEL[slot]] as string,
  };
}

/** Ordered, de-duplicated attempt list: the primary route first, then any configured fallbacks. */
export function candidateChainForTask(task: AiTaskType, routing: ModelRoutingConfig): RouteCandidate[] {
  const backups = routing.fallbacks?.[TASK_SLOT[task]] ?? [];
  const seen = new Set<string>();
  const chain: RouteCandidate[] = [];
  for (const candidate of [primaryCandidateForTask(task, routing), ...backups]) {
    if (!candidate || !ALL_AI_PROVIDERS.includes(candidate.provider)) continue;
    if (typeof candidate.model !== 'string' || !candidate.model) continue;
    const key = `${candidate.provider}:${candidate.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    chain.push({ provider: candidate.provider, model: candidate.model });
  }
  return chain;
}

/**
 * Runs a task against its primary route and, on a retryable failure, walks the configured
 * backups (including cross-provider). Non-retryable failures (bad input, auth/config errors)
 * stop immediately; every outcome is surfaced via RouteAttemptsError when all routes fail.
 */
export async function executeWithFallback(
  provider: ProviderClient,
  request: ProviderGenerateRequest,
  routing: ModelRoutingConfig,
  candidates: RouteCandidate[] = candidateChainForTask(request.task, routing),
): Promise<ProviderGenerateResult> {
  const slot = TASK_SLOT[request.task];
  const primary = candidates[0];
  if (!primary || !routing.allowedModels.includes(primary.model) || !isModelCompatibleForSlot(primary.provider, primary.model, slot)) {
    throw new ProviderError('The primary route for task "' + request.task + '" is not an allowed, task-compatible model.', 0, false);
  }
  const allowed = candidates.filter((candidate) =>
    routing.allowedModels.includes(candidate.model) &&
    isModelCompatibleForSlot(candidate.provider, candidate.model, slot),
  );
  if (allowed.length === 0) {
    throw new ProviderError('No allowed model is configured for task "' + request.task + '".', 0, false);
  }
  const failures: RouteAttemptFailure[] = [];
  const attempts: UsageRouteAttempt[] = [];
  for (const candidate of allowed) {
    const startedAt = Date.now();
    try {
      const result = await provider.execute(request, routing, candidate);
      attempts.push({
        provider: candidate.provider,
        model: candidate.model,
        outcome: 'ok',
        durationMs: Date.now() - startedAt,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedTokens: result.cachedTokens,
        ...(result.thoughtsTokens !== undefined ? { thoughtsTokens: result.thoughtsTokens } : {}),
        ...(result.finishReason ? { finishReason: result.finishReason } : {}),
      });
      return { ...result, routeAttempts: attempts };
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      failures.push({ candidate, error: err });
      attempts.push({
        provider: candidate.provider,
        model: candidate.model,
        outcome: 'error',
        durationMs: Date.now() - startedAt,
        ...(error instanceof ProviderError ? { status: error.status } : {}),
        ...(error instanceof ProviderError && error.incurredCostUsd !== undefined
          ? { estimatedCostUsd: error.incurredCostUsd }
          : {}),
        errorMessage: redactText(err.message),
      });
      if (!isRetryableFailure(error)) break;
    }
  }
  throw new RouteAttemptsError(failures, attempts);
}

function dashscopeRoot(baseUrl: string): string {
  return baseUrl
    .replace(/\/+$/, '')
    .replace(/\/compatible-mode\/v1$/, '')
    .replace(/\/v1$/, '');
}

const UNRESOLVED_AMPLIFY_SECRET_PLACEHOLDER = '<value will be resolved during runtime>';

export type ApiKeySource = string | (() => string);

export function resolveProviderKey(source: ApiKeySource): string {
  const raw = (typeof source === 'function' ? source() : source).trim();
  if (!raw || raw === UNRESOLVED_AMPLIFY_SECRET_PLACEHOLDER) return '';
  return raw;
}

const AWS_REGION_RE = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;

export function validateAwsRegion(region: string): string {
  const trimmed = region.trim();
  if (!AWS_REGION_RE.test(trimmed)) {
    throw new ProviderError(`Invalid AWS Bedrock region "${trimmed}".`, 0, false);
  }
  return trimmed;
}

function isTransientHttpStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

function awsUriEncode(input: string, encodeSlash = true): string {
  let out = '';
  for (const byte of Buffer.from(input, 'utf8')) {
    const ch = String.fromCharCode(byte);
    if (
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      (byte >= 0x30 && byte <= 0x39) ||
      ch === '_' ||
      ch === '-' ||
      ch === '~' ||
      ch === '.'
    ) {
      out += ch;
    } else if (ch === '/' && !encodeSlash) {
      out += '/';
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

export interface BedrockCredentialsConfig {
  bearerToken?: ApiKeySource;
  accessKeyId?: ApiKeySource;
  secretAccessKey?: ApiKeySource;
  sessionToken?: ApiKeySource;
  region?: ApiKeySource;
}

function signAwsRequest(options: {
  method: 'GET' | 'POST';
  host: string;
  wirePath: string;
  queryString?: string;
  body: string;
  service: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  now?: Date;
}): Record<string, string> {
  const now = options.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(options.body);
  // Matches @smithy/signature-v4 uriEscapePath=true: each non-'/' segment in the wire path is encoded again.
  const canonicalUri = options.wirePath
    .split('/')
    .map((segment) => awsUriEncode(segment, true))
    .join('/');
  const canonicalQuery = options.queryString
    ? options.queryString
        .split('&')
        .filter(Boolean)
        .map((pair) => {
          const eq = pair.indexOf('=');
          const k = eq >= 0 ? pair.slice(0, eq) : pair;
          const v = eq >= 0 ? pair.slice(eq + 1) : '';
          return `${awsUriEncode(decodeURIComponent(k), true)}=${awsUriEncode(decodeURIComponent(v), true)}`;
        })
        .sort()
        .join('&')
    : '';

  const headersToSign: Record<string, string> = {
    host: options.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...(options.sessionToken ? { 'x-amz-security-token': options.sessionToken } : {}),
  };
  const sortedKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersToSign[k].trim()}\n`).join('');
  const signedHeaders = sortedKeys.join(';');
  const canonicalRequest = [
    options.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${options.region}/${options.service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${options.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, options.region);
  const kService = hmacSha256(kRegion, options.service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign).toString('hex');

  return {
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    ...(options.sessionToken ? { 'x-amz-security-token': options.sessionToken } : {}),
    authorization: `AWS4-HMAC-SHA256 Credential=${options.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function normalizeBasicAuthToken(raw: string): string {
  const trimmed = raw.trim().replace(/^Basic\s+/i, '').trim();
  if (trimmed.includes(':')) {
    return Buffer.from(trimmed, 'utf8').toString('base64');
  }
  return trimmed;
}

function sanitizeInworldTtsVoice(voice?: string): string {
  const trimmed = voice?.trim();
  if (!trimmed) return 'Ashley';
  const lower = trimmed.toLowerCase();
  if (
    ALIBABA_TTS_VOICES.some((v) => v.toLowerCase() === lower) ||
    GEMINI_TTS_VOICES.some((v) => v.toLowerCase() === lower)
  ) {
    return 'Ashley';
  }
  return trimmed;
}

function detectImageMimeFromBase64(b64: string): string {
  if (b64.startsWith('iVBOR')) return 'image/png';
  if (b64.startsWith('/9j/')) return 'image/jpeg';
  if (b64.startsWith('UklGR')) return 'image/webp';
  if (b64.startsWith('PHN2') || b64.startsWith('<svg')) return 'image/svg+xml';
  return 'image/png';
}

function parseImageSize(size?: string): { width: number; height: number } {
  const match = /^(\d{2,4})[*xX](\d{2,4})$/.exec((size ?? '').trim());
  if (!match) return { width: 1024, height: 1024 };
  const width = Math.max(256, Math.min(2048, Number(match[1])));
  const height = Math.max(256, Math.min(2048, Number(match[2])));
  return { width, height };
}

export function getProviderCredentialStatus(): Record<AiProvider, boolean> {
  const hasBedrockBearer = Boolean(
    resolveProviderKey(process.env.BEDROCK_API_KEY ?? '') ||
    resolveProviderKey(process.env.AWS_BEARER_TOKEN_BEDROCK ?? ''),
  );
  const hasBedrockSigV4 = Boolean(
    resolveProviderKey(process.env.AWS_ACCESS_KEY_ID ?? '') &&
    resolveProviderKey(process.env.AWS_SECRET_ACCESS_KEY ?? ''),
  );
  return {
    alibaba: Boolean(resolveProviderKey(process.env.ALIBABA_API_KEY ?? '')),
    gemini: Boolean(resolveProviderKey(process.env.GEMINI_API_KEY ?? '')),
    bedrock: hasBedrockBearer || hasBedrockSigV4,
    bfl: Boolean(resolveProviderKey(process.env.BFL_API_KEY ?? '')),
    recraft: Boolean(resolveProviderKey(process.env.RECRAFT_API_KEY ?? '')),
    inworld: Boolean(resolveProviderKey(process.env.INWORLD_API_KEY ?? '')),
  };
}

export interface ProviderTestResult {
  ok: boolean;
  provider: AiProvider;
  model?: string;
  status: number;
  durationMs: number;
  message: string;
}

/**
 * Verifies provider authentication, endpoint reachability, and (when provided) model availability
 * using zero-cost endpoints. Never exposes API keys.
 */
export async function testProviderConnection(options: {
  provider: AiProvider;
  baseUrl?: string;
  apiKeySource?: ApiKeySource;
  model?: string;
  region?: string;
  bedrockCredentials?: BedrockCredentialsConfig;
}): Promise<ProviderTestResult> {
  const { provider, baseUrl = '', apiKeySource = '', model } = options;
  const startedAt = Date.now();

  if (provider === 'bedrock') {
    const creds = options.bedrockCredentials ?? {};
    const bearer = resolveProviderKey(creds.bearerToken ?? apiKeySource);
    const accessKeyId = resolveProviderKey(creds.accessKeyId ?? '');
    const secretAccessKey = resolveProviderKey(creds.secretAccessKey ?? '');
    const sessionToken = resolveProviderKey(creds.sessionToken ?? '');
    if (!bearer && (!accessKeyId || !secretAccessKey)) {
      return {
        ok: false,
        provider,
        ...(model ? { model } : {}),
        status: 0,
        durationMs: Date.now() - startedAt,
        message: 'AWS Bedrock credentials (BEDROCK_API_KEY or AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY) are missing from the deployed Amplify function environment.',
      };
    }
    let region: string;
    try {
      region = validateAwsRegion(options.region?.trim() || resolveProviderKey(creds.region ?? '') || 'eu-central-1');
    } catch (err) {
      return {
        ok: false,
        provider,
        ...(model ? { model } : {}),
        status: 0,
        durationMs: Date.now() - startedAt,
        message: err instanceof Error ? err.message : 'Invalid AWS Bedrock region.',
      };
    }

    try {
      if (bearer) {
        const probeModel = model || 'global.amazon.ergo-1.0';
        const wirePath = `/model/${awsUriEncode(probeModel, true)}/count-tokens`;
        const res = await fetch(`https://bedrock-runtime.${region}.amazonaws.com${wirePath}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${bearer}`,
          },
          body: JSON.stringify({
            input: { converse: { messages: [{ role: 'user', content: [{ text: 'ping' }] }] } },
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        const durationMs = Date.now() - startedAt;
        if (!res.ok) {
          return {
            ok: false,
            provider,
            ...(model ? { model } : {}),
            status: res.status,
            durationMs,
            message: redactText(data.message || `Bedrock returned HTTP ${res.status}`),
          };
        }
        return {
          ok: true,
          provider,
          ...(model ? { model } : {}),
          status: res.status,
          durationMs,
          message: model ? `${model} reachable (${region})` : `Authenticated (${region})`,
        };
      }

      const host = `bedrock.${region}.amazonaws.com`;
      const wirePath = '/inference-profiles';
      const queryString = 'maxResults=5';
      const sigHeaders = signAwsRequest({
        method: 'GET',
        host,
        wirePath,
        queryString,
        body: '',
        service: 'bedrock',
        region,
        accessKeyId,
        secretAccessKey,
        sessionToken: sessionToken || undefined,
      });
      const res = await fetch(`https://${host}${wirePath}?${queryString}`, {
        method: 'GET',
        headers: sigHeaders,
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; inferenceProfileSummaries?: unknown[] };
      const durationMs = Date.now() - startedAt;
      if (!res.ok) {
        return {
          ok: false,
          provider,
          ...(model ? { model } : {}),
          status: res.status,
          durationMs,
          message: redactText(data.message || `Bedrock returned HTTP ${res.status}`),
        };
      }
      return {
        ok: true,
        provider,
        ...(model ? { model } : {}),
        status: res.status,
        durationMs,
        message: model
          ? `${model} ready (${region}, SigV4)`
          : `Authenticated (${data.inferenceProfileSummaries?.length ?? 0} profiles in ${region})`,
      };
    } catch (err) {
      return {
        ok: false,
        provider,
        ...(model ? { model } : {}),
        status: 0,
        durationMs: Date.now() - startedAt,
        message: redactText(err instanceof Error ? err.message : 'Network error'),
      };
    }
  }

  const apiKey = resolveProviderKey(apiKeySource);
  if (!apiKey) {
    const keyNameMap: Record<Exclude<AiProvider, 'bedrock'>, string> = {
      gemini: 'GEMINI_API_KEY',
      alibaba: 'ALIBABA_API_KEY',
      bfl: 'BFL_API_KEY',
      recraft: 'RECRAFT_API_KEY',
      inworld: 'INWORLD_API_KEY',
    };
    return {
      ok: false,
      provider,
      ...(model ? { model } : {}),
      status: 0,
      durationMs: Date.now() - startedAt,
      message: `${keyNameMap[provider]} is missing from the deployed Amplify function environment.`,
    };
  }

  const cleanBase = baseUrl.replace(/\/+$/, '');
  try {
    if (provider === 'gemini') {
      const url = model
        ? `${cleanBase}/models/${encodeURIComponent(model)}:countTokens`
        : `${cleanBase}/models?pageSize=20`;
      const res = await fetch(url, {
        method: model ? 'POST' : 'GET',
        headers: {
          'x-goog-api-key': apiKey,
          ...(model ? { 'content-type': 'application/json' } : {}),
        },
        ...(model ? { body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }] }) } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: { message?: string }; models?: unknown[] };
      const durationMs = Date.now() - startedAt;
      if (!res.ok || data.error?.message) {
        return {
          ok: false,
          provider,
          ...(model ? { model } : {}),
          status: res.status,
          durationMs,
          message: redactText(data.error?.message || `Gemini returned HTTP ${res.status}`),
        };
      }
      return {
        ok: true,
        provider,
        ...(model ? { model } : {}),
        status: res.status,
        durationMs,
        message: model ? `${model} reachable` : `Authenticated (${data.models?.length ?? 0} models listed)`,
      };
    }

    if (provider === 'bfl') {
      const effectiveBase = cleanBase || 'https://api.eu.bfl.ai/v1';
      const res = await fetch(`${effectiveBase}/get_result?id=00000000-0000-0000-0000-000000000000`, {
        method: 'GET',
        headers: { 'x-key': apiKey },
      });
      const durationMs = Date.now() - startedAt;
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          provider,
          ...(model ? { model } : {}),
          status: res.status,
          durationMs,
          message: `BFL rejected BFL_API_KEY (HTTP ${res.status})`,
        };
      }
      if (res.status === 200 || res.status === 404 || res.status === 422) {
        return {
          ok: true,
          provider,
          ...(model ? { model } : {}),
          status: res.status,
          durationMs,
          message: model ? `${model} reachable (key accepted)` : 'Authenticated (BFL key accepted)',
        };
      }
      return {
        ok: false,
        provider,
        ...(model ? { model } : {}),
        status: res.status,
        durationMs,
        message: `BFL returned HTTP ${res.status}`,
      };
    }

    if (provider === 'recraft') {
      const effectiveBase = cleanBase || 'https://external.api.recraft.ai/v1';
      const res = await fetch(`${effectiveBase}/users/me`, {
        method: 'GET',
        headers: { authorization: `Bearer ${apiKey}` },
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      const durationMs = Date.now() - startedAt;
      if (!res.ok) {
        return {
          ok: false,
          provider,
          ...(model ? { model } : {}),
          status: res.status,
          durationMs,
          message: redactText(data.message || data.error || `Recraft returned HTTP ${res.status}`),
        };
      }
      return {
        ok: true,
        provider,
        ...(model ? { model } : {}),
        status: res.status,
        durationMs,
        message: model ? `${model} reachable` : 'Authenticated (Recraft)',
      };
    }

    if (provider === 'inworld') {
      const effectiveBase = cleanBase || 'https://api.inworld.ai';
      const res = await fetch(`${effectiveBase}/voices/v1/voices`, {
        method: 'GET',
        headers: { authorization: `Basic ${normalizeBasicAuthToken(apiKey)}` },
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; voices?: unknown[] };
      const durationMs = Date.now() - startedAt;
      if (!res.ok) {
        return {
          ok: false,
          provider,
          ...(model ? { model } : {}),
          status: res.status,
          durationMs,
          message: redactText(data.message || `Inworld returned HTTP ${res.status}`),
        };
      }
      return {
        ok: true,
        provider,
        ...(model ? { model } : {}),
        status: res.status,
        durationMs,
        message: model
          ? `${model} reachable (${data.voices?.length ?? 0} voices)`
          : `Authenticated (${data.voices?.length ?? 0} voices listed)`,
      };
    }

    const res = await fetch(`${cleanBase}/models`, {
      method: 'GET',
      headers: { authorization: `Bearer ${apiKey}` },
    });
    const data = (await res.json().catch(() => ({}))) as {
      data?: { id?: string }[];
      error?: { message?: string };
      message?: string;
    };
    const durationMs = Date.now() - startedAt;
    if (!res.ok || data.error?.message) {
      return {
        ok: false,
        provider,
        ...(model ? { model } : {}),
        status: res.status,
        durationMs,
        message: redactText(data.error?.message || data.message || `Alibaba returned HTTP ${res.status}`),
      };
    }
    const listed = Array.isArray(data.data) ? data.data.some((m) => m.id === model) : false;
    return {
      ok: true,
      provider,
      ...(model ? { model } : {}),
      status: res.status,
      durationMs,
      message: model
        ? listed
          ? `${model} reachable`
          : `Authenticated (key valid; ${model} uses multimodal endpoint)`
        : `Authenticated (${data.data?.length ?? 0} models listed)`,
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      ...(model ? { model } : {}),
      status: 0,
      durationMs: Date.now() - startedAt,
      message: redactText(err instanceof Error ? err.message : 'Network error'),
    };
  }
}

export function buildGeminiThinkingConfig(
  model: string,
  routing: Pick<ModelRoutingConfig, 'geminiThinkingBudget' | 'geminiThinkingLevel'>,
): Record<string, unknown> | undefined {
  const lower = model.toLowerCase();
  // Gemini 3.8+ and Gemini 4+ models use thinkingLevel ('LOW' | 'MEDIUM' | 'HIGH').
  // Never send 'MINIMAL' (unsupported on 3.8) and never mix it with thinkingBudget.
  if (/^gemini-(3\.[89]|4)/.test(lower) || lower.includes('gemini-3-pro')) {
    const level: GeminiThinkingLevel =
      routing.geminiThinkingLevel ??
      ((routing.geminiThinkingBudget ?? 0) === 0 ? 'LOW' : 'MEDIUM');
    return { thinkingLevel: level };
  }
  // Legacy Gemini 2.5 non-Pro models use numeric thinkingBudget.
  if (!lower.includes('-pro')) {
    const budget = routing.geminiThinkingBudget ?? 0;
    if (budget >= 0) return { thinkingBudget: budget };
  }
  return undefined;
}

export class GeminiProviderClient implements ProviderClient {
  private readonly apiKeySource: ApiKeySource;

  constructor(apiKey: ApiKeySource) {
    this.apiKeySource = apiKey;
  }

  async execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig, candidate?: RouteCandidate): Promise<ProviderGenerateResult> {
    const apiKey = resolveProviderKey(this.apiKeySource);
    if (!apiKey) throw new ProviderError('GEMINI_API_KEY is missing from the deployed Amplify function environment.', 0, false);
    const route = candidate ?? primaryCandidateForTask(req.task, routing);
    if (route.provider !== 'gemini') throw new ProviderError(`Task "${req.task}" is configured for ${route.provider}, not Gemini.`, 0, false);
    const model = route.model;
    if (!routing.allowedModels.includes(model)) throw new ProviderError(`Model "${model}" is not in the server allowlist.`, 0, false);

    if (req.task === 'outline' || req.task === 'story' || req.task === 'skill_compile' || req.task === 'explain' || req.task === 'safety') {
      return this.callChat(model, req, routing.geminiBaseUrl, apiKey, routing);
    }
    if (req.task === 'cover' || req.task === 'page_image' || req.task === 'spot_image') return this.callImage(model, req, routing.geminiBaseUrl, apiKey);
    if (req.task === 'tts') return this.callTts(model, req, routing.geminiBaseUrl, apiKey);
    if (req.task === 'stt') return this.callStt(model, req, routing.geminiBaseUrl, apiKey);
    throw new ProviderError(`Gemini does not support AI task: ${req.task}`, 0, false);
  }

  private async callChat(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
    apiKey: string,
    routing: Pick<ModelRoutingConfig, 'geminiThinkingBudget' | 'geminiThinkingLevel'>,
  ): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const messages = req.messages ?? [];
    const systemParts = messages.filter((m) => m.role === 'system' && m.content.trim()).map((m) => ({ text: m.content }));
    const contents = messages.filter((m) => m.role !== 'system').map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const thinkingConfig = buildGeminiThinkingConfig(model, routing);
    const generationConfig: Record<string, unknown> = {
      temperature: req.temperature ?? 0.8,
      maxOutputTokens: Math.min(16384, req.maxTokens ?? 4096),
      ...(req.jsonMode ? { responseMimeType: 'application/json' } : {}),
      ...(thinkingConfig ? { thinkingConfig } : {}),
    };
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        ...(systemParts.length ? { systemInstruction: { parts: systemParts } } : {}),
        contents,
        generationConfig,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; cachedContentTokenCount?: number; thoughtsTokenCount?: number };
      error?: { message?: string };
    };
    if (!res.ok || data.error?.message) {
      throw new ProviderError(
        geminiHttpError('chat', res.status, data.error?.message).message,
        res.status,
        geminiHttpError('chat', res.status, data.error?.message).retryable,
      );
    }
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join('');
    const candidatesTokens = Math.max(0, Number(data.usageMetadata?.candidatesTokenCount ?? 0));
    const thoughtsTokens = Math.max(0, Number(data.usageMetadata?.thoughtsTokenCount ?? 0));
    const finishReason = data.candidates?.[0]?.finishReason;
    return {
      model,
      inputTokens: Math.max(0, Number(data.usageMetadata?.promptTokenCount ?? 0)),
      outputTokens: candidatesTokens + thoughtsTokens,
      ...(thoughtsTokens > 0 ? { thoughtsTokens } : {}),
      cachedTokens: Math.max(0, Number(data.usageMetadata?.cachedContentTokenCount ?? 0)),
      ...(finishReason ? { finishReason } : {}),
      text,
    };
  }

  private async callImage(model: string, req: ProviderGenerateRequest, baseUrl: string, apiKey: string): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const promptText = req.negativePrompt
      ? `${req.prompt ?? ''}\n\nAvoid: ${req.negativePrompt}`
      : (req.prompt ?? '');
    const size = (req.size ?? '').trim();
    const aspectRatio =
      size === '1024*1536' || size === '768*1024'
        ? '3:4'
        : size === '1536*1024' || size === '1024*768'
          ? '4:3'
          : '1:1';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          imageConfig: { aspectRatio },
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; cachedContentTokenCount?: number };
      error?: { message?: string };
    };
    if (!res.ok || data.error?.message) {
      const classified = geminiHttpError('image', res.status, data.error?.message);
      throw new ProviderError(classified.message, res.status, classified.retryable);
    }
    const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data || p.inline_data?.data);
    const inline = part?.inlineData ?? part?.inline_data;
    if (!inline?.data) throw new ProviderError('Gemini image generation returned no image.', 0, true);
    const mimeType = (inline as { mimeType?: string; mime_type?: string }).mimeType ?? (inline as { mime_type?: string }).mime_type ?? 'image/png';
    return {
      model,
      inputTokens: Math.max(0, Number(data.usageMetadata?.promptTokenCount ?? 0)),
      outputTokens: Math.max(0, Number(data.usageMetadata?.candidatesTokenCount ?? 0)),
      cachedTokens: Math.max(0, Number(data.usageMetadata?.cachedContentTokenCount ?? 0)),
      imageBase64: inline.data,
      mimeType,
    };
  }

  private async callTts(model: string, req: ProviderGenerateRequest, baseUrl: string, apiKey: string): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: req.text ?? '' }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: sanitizeGeminiTtsVoice(req.voice) } } },
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }[] } }[];
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        cachedContentTokenCount?: number;
        candidatesTokensDetails?: Array<{ modality?: string; tokenCount?: number }>;
      };
      error?: { message?: string };
    };
    if (!res.ok || data.error?.message) {
      throw new ProviderError(
        geminiHttpError('TTS', res.status, data.error?.message).message,
        res.status,
        geminiHttpError('TTS', res.status, data.error?.message).retryable,
      );
    }
    const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data || p.inline_data?.data);
    const inline = part?.inlineData ?? part?.inline_data;
    if (!inline?.data) throw new ProviderError('Gemini TTS returned no audio.', 0, true);
    const promptTokens = Math.max(0, Number(data.usageMetadata?.promptTokenCount ?? 0));
    const candidatesTokens = Math.max(0, Number(data.usageMetadata?.candidatesTokenCount ?? 0));
    const cachedTokens = Math.max(0, Number(data.usageMetadata?.cachedContentTokenCount ?? 0));
    const audioDetails = (data.usageMetadata?.candidatesTokensDetails ?? []).filter(
      (d) => String(d.modality ?? '').toUpperCase() === 'AUDIO',
    );
    const audioTokens =
      audioDetails.length > 0
        ? audioDetails.reduce((sum, d) => sum + Math.max(0, Number(d.tokenCount ?? 0)), 0)
        : candidatesTokens;
    const textOutputTokens = Math.max(0, candidatesTokens - audioTokens);
    return {
      model,
      inputTokens: promptTokens,
      outputTokens: textOutputTokens,
      cachedTokens,
      ...(audioTokens > 0 ? { audioTokens } : {}),
      audioBase64: inline.data,
      mimeType: (inline as { mimeType?: string; mime_type?: string }).mimeType ?? (inline as { mime_type?: string }).mime_type,
    };
  }

  private async callStt(model: string, req: ProviderGenerateRequest, baseUrl: string, apiKey: string): Promise<ProviderGenerateResult> {
    const audioData = req.audioData ?? '';
    if (!audioData.startsWith('data:audio/') || audioData.length > MAX_AUDIO_DATA_URL_LENGTH) {
      throw new ProviderError('A supported microphone recording is required.', 0, false);
    }
    const match = /^data:(audio\/(?:webm|ogg|mp4)(?:;codecs=[a-z0-9.-]+)?);base64,([a-z0-9+/]+={0,2})$/i.exec(audioData);
    if (!match) throw new ProviderError('This microphone recording format is not supported.', 0, false);
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const prompt = req.language === 'ar'
      ? 'Transcribe this child’s spoken story idea accurately in Arabic. Return ONLY the clean spoken transcript as plain text with no labels or commentary.'
      : 'Transcribe this child’s spoken story idea accurately in English, preserving Arabic names or words naturally if spoken. Return ONLY the clean spoken transcript as plain text with no labels or commentary.';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: match[1].split(';')[0], data: match[2] } }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 512,
          ...(!model.toLowerCase().includes('-pro') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        cachedContentTokenCount?: number;
        thoughtsTokenCount?: number;
        promptTokensDetails?: Array<{ modality?: string; tokenCount?: number }>;
      };
      error?: { message?: string };
    };
    if (!res.ok || data.error?.message) {
      throw new ProviderError(
        geminiHttpError('STT', res.status, data.error?.message).message,
        res.status,
        geminiHttpError('STT', res.status, data.error?.message).retryable,
      );
    }
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join(' ')
      .replace(/^["'“”«»]+|["'“”«»]+$/g, '')
      .trim()
      .slice(0, 400);
    if (!text) throw new ProviderError('I couldn’t hear any words. Please try again or type your idea.', 0, false);
    const totalPromptTokens = Math.max(0, Number(data.usageMetadata?.promptTokenCount ?? 0));
    const audioTokens = (data.usageMetadata?.promptTokensDetails ?? [])
      .filter((d) => String(d.modality ?? '').toUpperCase() === 'AUDIO')
      .reduce((sum, d) => sum + Math.max(0, Number(d.tokenCount ?? 0)), 0);
    const textInputTokens = Math.max(0, totalPromptTokens - audioTokens);
    const outputTokens =
      Math.max(0, Number(data.usageMetadata?.candidatesTokenCount ?? 0)) +
      Math.max(0, Number(data.usageMetadata?.thoughtsTokenCount ?? 0));
    const cachedTokens = Math.max(0, Number(data.usageMetadata?.cachedContentTokenCount ?? 0));
    return {
      model,
      inputTokens: textInputTokens,
      outputTokens,
      cachedTokens,
      ...(audioTokens > 0 ? { audioTokens } : {}),
      text,
    };
  }
}

export function providerForTask(task: AiTaskType, routing: ModelRoutingConfig): AiProvider {
  const map: Record<AiTaskType, AiProvider> = {
    outline: routing.outlineProvider,
    story: routing.storyProvider,
    cover: routing.coverProvider,
    page_image: routing.pageImageProvider,
    spot_image: routing.pageSpotImageProvider,
    tts: routing.ttsProvider,
    stt: routing.sttProvider,
    skill_compile: routing.skillCompileProvider,
    explain: routing.skillCompileProvider,
    safety: routing.outlineProvider,
  };
  return map[task];
}

export type ExtraProviderClients = Partial<Record<Exclude<AiProvider, 'alibaba' | 'gemini'>, ProviderClient>>;

export class RoutedProviderClient implements ProviderClient {
  private readonly clients: Record<AiProvider, ProviderClient | undefined>;

  constructor(
    alibaba: ProviderClient,
    gemini: ProviderClient,
    extras: ExtraProviderClients = {},
  ) {
    this.clients = {
      alibaba,
      gemini,
      bedrock: extras.bedrock,
      bfl: extras.bfl,
      recraft: extras.recraft,
      inworld: extras.inworld,
    };
  }

  async execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig, candidate?: RouteCandidate): Promise<ProviderGenerateResult> {
    const route = candidate ?? primaryCandidateForTask(req.task, routing);
    const client = this.clients[route.provider];
    if (!client) {
      throw new ProviderError(`Provider "${route.provider}" is not configured on this server.`, 0, false);
    }
    return client.execute(req, routing, route);
  }
}

export class AlibabaProviderClient implements ProviderClient {
  private readonly apiKeySource: ApiKeySource;

  constructor(apiKey: ApiKeySource) {
    this.apiKeySource = apiKey;
  }

  async execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig, candidate?: RouteCandidate): Promise<ProviderGenerateResult> {
    const apiKey = resolveProviderKey(this.apiKeySource);
    if (!apiKey) {
      throw new ProviderError('ALIBABA_API_KEY is missing from the deployed Amplify function environment.', 0, false);
    }
    const route = candidate ?? primaryCandidateForTask(req.task, routing);
    if (route.provider !== 'alibaba') throw new ProviderError('Task "' + req.task + '" is configured for ' + route.provider + ', not Alibaba.', 0, false);
    const model = route.model;
    if (!routing.allowedModels.includes(model)) {
      throw new ProviderError(`Model "${model}" is not in the server allowlist.`, 0, false);
    }

    if (req.task === 'outline' || req.task === 'story' || req.task === 'skill_compile' || req.task === 'explain' || req.task === 'safety') {
      return this.callChat(model, req, routing.alibabaBaseUrl, apiKey);
    }
    if (req.task === 'cover' || req.task === 'page_image' || req.task === 'spot_image') {
      return this.callImage(model, req, routing.alibabaBaseUrl, apiKey);
    }
    if (req.task === 'tts') {
      return this.callTts(model, req, routing.alibabaBaseUrl, apiKey);
    }
    if (req.task === 'stt') {
      return this.callStt(model, req, routing.alibabaBaseUrl, apiKey);
    }
    throw new ProviderError(`Unsupported AI task: ${req.task}`, 0, false);
  }

  private async callChat(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
    apiKey: string,
  ): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const body: Record<string, unknown> = {
      model,
      messages: req.messages ?? [],
      temperature: req.temperature ?? (req.task === 'skill_compile' ? 0.2 : 0.75),
      max_tokens: Math.min(8192, req.maxTokens ?? 4096),
      ...(req.jsonMode ? { response_format: { type: 'json_object' } } : {}),
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      choices?: { message?: { content?: string } }[];
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      };
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new ProviderError(redactText(data.error?.message || `Upstream chat error (${res.status})`), res.status, isRetryableStatus(res.status));
    }

    const text = data.choices?.[0]?.message?.content ?? '';
    return {
      model,
      providerRequestId: data.id,
      inputTokens: Math.max(0, Number(data.usage?.prompt_tokens ?? 0)),
      outputTokens: Math.max(0, Number(data.usage?.completion_tokens ?? 0)),
      cachedTokens: Math.max(0, Number(data.usage?.prompt_tokens_details?.cached_tokens ?? 0)),
      text,
    };
  }

  private async callImage(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
    apiKey: string,
  ): Promise<ProviderGenerateResult> {
    const root = dashscopeRoot(baseUrl);
    const endpoint = `${root}/api/v1/services/aigc/multimodal-generation/generation`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: {
          messages: [
            {
              role: 'user',
              content: [{ text: req.prompt ?? '' }],
            },
          ],
        },
        parameters: {
          negative_prompt: req.negativePrompt ?? '',
          size: req.size ?? '1024*1024',
          prompt_extend: false,
          watermark: false,
        },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      request_id?: string;
      output?: {
        choices?: { message?: { content?: { image?: string }[] } }[];
      };
      message?: string;
    };

    if (!res.ok) {
      throw new ProviderError(redactText(data.message || `Upstream image error (${res.status})`), res.status, isRetryableStatus(res.status));
    }

    const imageUrl = data.output?.choices?.[0]?.message?.content?.find((c) => c.image)?.image;
    if (!imageUrl) {
      throw new ProviderError('Upstream image response did not contain an image URL.', 0, true);
    }

    return {
      model,
      providerRequestId: data.request_id,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      imageUrl,
    };
  }

  private async callTts(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
    apiKey: string,
  ): Promise<ProviderGenerateResult> {
    const slicedText = (req.text ?? '').slice(0, 4000);
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/audio/speech`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: slicedText,
        voice: sanitizeTtsVoice(req.voice),
        response_format: 'mp3',
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new ProviderError(redactText(errText || `Upstream TTS error (${res.status})`), res.status, isRetryableStatus(res.status));
    }

    const buf = Buffer.from(await res.arrayBuffer());
    return {
      model,
      providerRequestId: res.headers.get('x-request-id') ?? undefined,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      charCount: slicedText.length,
      audioBase64: buf.toString('base64'),
      mimeType: 'audio/mpeg',
    };
  }

  /** "Tell Bushi" transcription: the provider key stays server-side and the op consumes group quota. */
  private async callStt(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
    apiKey: string,
  ): Promise<ProviderGenerateResult> {
    const audioData = req.audioData ?? '';
    if (!audioData.startsWith('data:audio/') || audioData.length > MAX_AUDIO_DATA_URL_LENGTH) {
      throw new ProviderError('A supported microphone recording is required.', 0, false);
    }
    const format = audioData.includes('audio/webm') ? 'webm' : audioData.includes('audio/ogg') ? 'ogg' : 'mp4';
    const language = req.language === 'ar' ? 'ar' : 'en';
    const root = dashscopeRoot(baseUrl);
    const endpoint = `${root}/api/v1/services/aigc/multimodal-generation/generation`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: {
          messages: [
            { role: 'user', content: [{ type: 'input_audio', input_audio: { data: audioData } }] },
          ],
        },
        parameters: { format, language_hints: [language] },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      request_id?: string;
      output?: {
        text?: string;
        sentence?: { text?: string };
        choices?: { message?: { content?: string | { text?: string }[] } }[];
      };
      message?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (!res.ok) {
      throw new ProviderError(redactText(data.message || `Upstream transcription error (${res.status})`), res.status, isRetryableStatus(res.status));
    }
    const choiceContent = data.output?.choices?.[0]?.message?.content;
    const choiceText = Array.isArray(choiceContent)
      ? choiceContent.map((part) => part?.text ?? '').join(' ')
      : typeof choiceContent === 'string'
        ? choiceContent
        : '';
    const text = (choiceText || data.output?.text || data.output?.sentence?.text || '').trim().slice(0, 400);
    const audioTokens = Math.max(0, Number(data.usage?.input_tokens ?? 0));
    return {
      model,
      providerRequestId: data.request_id,
      inputTokens: 0,
      outputTokens: Math.max(0, Number(data.usage?.output_tokens ?? 0)),
      cachedTokens: 0,
      ...(audioTokens > 0 ? { audioTokens } : {}),
      text,
    };
  }
}

export class BedrockProviderClient implements ProviderClient {
  private readonly creds: BedrockCredentialsConfig;

  constructor(creds: BedrockCredentialsConfig = {}) {
    this.creds = creds;
  }

  async execute(
    req: ProviderGenerateRequest,
    routing: ModelRoutingConfig,
    candidate?: RouteCandidate,
  ): Promise<ProviderGenerateResult> {
    const bearer = resolveProviderKey(this.creds.bearerToken ?? '');
    const accessKeyId = resolveProviderKey(this.creds.accessKeyId ?? '');
    const secretAccessKey = resolveProviderKey(this.creds.secretAccessKey ?? '');
    const sessionToken = resolveProviderKey(this.creds.sessionToken ?? '');
    if (!bearer && (!accessKeyId || !secretAccessKey)) {
      throw new ProviderError(
        'AWS Bedrock credentials (BEDROCK_API_KEY or AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY) are missing from the deployed Amplify function environment.',
        0,
        false,
      );
    }

    const route = candidate ?? primaryCandidateForTask(req.task, routing);
    if (route.provider !== 'bedrock') {
      throw new ProviderError(`Task "${req.task}" is configured for ${route.provider}, not Bedrock.`, 0, false);
    }
    const model = route.model;
    if (!routing.allowedModels.includes(model)) {
      throw new ProviderError(`Model "${model}" is not in the server allowlist.`, 0, false);
    }
    if (
      req.task !== 'outline' &&
      req.task !== 'story' &&
      req.task !== 'skill_compile' &&
      req.task !== 'explain' &&
      req.task !== 'safety'
    ) {
      throw new ProviderError(`Bedrock does not support AI task: ${req.task}`, 0, false);
    }

    const region = validateAwsRegion(
      routing.bedrockRegion?.trim() || (this.creds.region ? resolveProviderKey(this.creds.region) : '') || 'eu-central-1',
    );
    const host = `bedrock-runtime.${region}.amazonaws.com`;
    const wirePath = `/model/${awsUriEncode(model, true)}/converse`;
    const endpoint = `https://${host}${wirePath}`;

    const rawMessages = req.messages ?? [];
    const system = rawMessages
      .filter((m) => m.role === 'system' && m.content.trim())
      .map((m) => ({ text: m.content }));
    const nonSystem: Array<{ role: 'user' | 'assistant'; content: Array<{ text: string }> }> = [];
    for (const msg of rawMessages) {
      if (msg.role === 'system') continue;
      const role: 'user' | 'assistant' = msg.role === 'assistant' ? 'assistant' : 'user';
      const last = nonSystem[nonSystem.length - 1];
      if (last && last.role === role) {
        last.content.push({ text: msg.content });
      } else {
        nonSystem.push({ role, content: [{ text: msg.content }] });
      }
    }
    if (nonSystem.length === 0) {
      nonSystem.push({ role: 'user', content: [{ text: req.prompt ?? 'Hello' }] });
    } else if (nonSystem[0].role !== 'user') {
      nonSystem.unshift({ role: 'user', content: [{ text: 'Continue' }] });
    }

    const bodyText = JSON.stringify({
      ...(system.length > 0 ? { system } : {}),
      messages: nonSystem,
      inferenceConfig: {
        maxTokens: Math.min(16384, req.maxTokens ?? 4096),
        temperature: req.temperature ?? (req.task === 'skill_compile' ? 0.2 : 0.75),
      },
    });

    const authHeaders = bearer
      ? { authorization: `Bearer ${bearer}` }
      : signAwsRequest({
          method: 'POST',
          host,
          wirePath,
          body: bodyText,
          service: 'bedrock',
          region,
          accessKeyId,
          secretAccessKey,
          sessionToken: sessionToken || undefined,
        });

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...authHeaders,
      },
      body: bodyText,
    });

    const data = (await res.json().catch(() => ({}))) as {
      output?: { message?: { content?: Array<{ text?: string }> } };
      usage?: {
        inputTokens?: number;
        outputTokens?: number;
        cacheReadInputTokens?: number;
        cacheWriteInputTokens?: number;
      };
      message?: string;
    };

    if (!res.ok) {
      throw new ProviderError(
        redactText(data.message || `Bedrock Converse error (${res.status})`),
        res.status,
        isTransientHttpStatus(res.status),
      );
    }

    const text = (data.output?.message?.content ?? [])
      .filter((block) => typeof block.text === 'string')
      .map((block) => block.text ?? '')
      .join('');

    const uncachedInputTokens = Math.max(0, Number(data.usage?.inputTokens ?? 0));
    const cachedTokens = Math.max(0, Number(data.usage?.cacheReadInputTokens ?? 0));
    const cacheWriteTokens = Math.max(0, Number(data.usage?.cacheWriteInputTokens ?? 0));
    return {
      model,
      providerRequestId: res.headers.get('x-amzn-requestid') ?? undefined,
      // Normalize to the shared ProviderGenerateResult invariant (inputTokens includes cachedTokens).
      inputTokens: uncachedInputTokens + cachedTokens,
      outputTokens: Math.max(0, Number(data.usage?.outputTokens ?? 0)),
      cachedTokens,
      ...(cacheWriteTokens > 0 ? { cacheWriteTokens } : {}),
      text,
    };
  }
}

export interface BflClientOptions {
  pollIntervalMs?: number;
  maxPollWaitMs?: number;
}

export class BflProviderClient implements ProviderClient {
  private readonly apiKeySource: ApiKeySource;
  private readonly pollIntervalMs: number;
  private readonly maxPollWaitMs: number;

  constructor(apiKey: ApiKeySource, options: BflClientOptions = {}) {
    this.apiKeySource = apiKey;
    this.pollIntervalMs = options.pollIntervalMs ?? 750;
    this.maxPollWaitMs = options.maxPollWaitMs ?? 45_000;
  }

  async execute(
    req: ProviderGenerateRequest,
    routing: ModelRoutingConfig,
    candidate?: RouteCandidate,
  ): Promise<ProviderGenerateResult> {
    const apiKey = resolveProviderKey(this.apiKeySource);
    if (!apiKey) {
      throw new ProviderError('BFL_API_KEY is missing from the deployed Amplify function environment.', 0, false);
    }
    const route = candidate ?? primaryCandidateForTask(req.task, routing);
    if (route.provider !== 'bfl') {
      throw new ProviderError(`Task "${req.task}" is configured for ${route.provider}, not BFL.`, 0, false);
    }
    const model = route.model;
    if (!routing.allowedModels.includes(model)) {
      throw new ProviderError(`Model "${model}" is not in the server allowlist.`, 0, false);
    }
    if (req.task !== 'cover' && req.task !== 'page_image' && req.task !== 'spot_image') {
      throw new ProviderError(`BFL does not support AI task: ${req.task}`, 0, false);
    }

    const baseUrl = (routing.bflBaseUrl?.trim() || 'https://api.eu.bfl.ai/v1').replace(/\/+$/, '');
    const promptText = req.negativePrompt
      ? `${req.prompt ?? ''}\n\nAvoid: ${req.negativePrompt}`
      : (req.prompt ?? '');
    const { width, height } = parseImageSize(req.size);
    const hasRefImage = Boolean(req.inputImage?.trim());
    const body: Record<string, unknown> = {
      prompt: promptText,
      width,
      height,
      output_format: 'jpeg',
      ...(hasRefImage ? { input_image: req.inputImage!.trim() } : {}),
    };

    const postRes = await fetch(`${baseUrl}/${encodeURIComponent(model)}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-key': apiKey,
      },
      body: JSON.stringify(body),
    });

    const postData = (await postRes.json().catch(() => ({}))) as {
      id?: string;
      polling_url?: string;
      status?: string;
      cost?: number | null;
      result?: { sample?: string };
      detail?: unknown;
      message?: string;
      error?: string;
    };

    if (!postRes.ok) {
      throw new ProviderError(
        redactText(postData.message || postData.error || `BFL image error (${postRes.status})`),
        postRes.status,
        isTransientHttpStatus(postRes.status),
      );
    }

    if (postData.status === 'Request Moderated' || postData.status === 'Content Moderated') {
      throw new ProviderError('BFL rejected the image prompt due to content moderation.', 422, false);
    }

    let sampleUrl = postData.status === 'Ready' ? postData.result?.sample : undefined;
    let bflCostCredits: number | undefined =
      typeof postData.cost === 'number' &&
      Number.isFinite(postData.cost) &&
      (postData.status === 'Ready' ? postData.cost >= 0 : postData.cost > 0)
        ? postData.cost
        : undefined;

    if (!sampleUrl) {
      const pollUrl = postData.polling_url || (postData.id ? `${baseUrl}/get_result?id=${encodeURIComponent(postData.id)}` : '');
      if (!pollUrl) {
        throw new ProviderError('BFL response did not include a polling URL or image result.', 0, true);
      }
      const deadline = Date.now() + this.maxPollWaitMs;
      while (Date.now() < deadline) {
        const waitMs = this.pollIntervalMs > 0 ? Math.min(this.pollIntervalMs, Math.max(0, deadline - Date.now())) : 1;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        if (Date.now() >= deadline) break;

        const pollRes = await fetch(pollUrl, {
          method: 'GET',
          headers: { 'x-key': apiKey },
        });
        const pollData = (await pollRes.json().catch(() => ({}))) as {
          status?: string;
          cost?: number | null;
          result?: { sample?: string };
          message?: string;
          error?: string;
        };
        if (!pollRes.ok) {
          throw new ProviderError(
            redactText(pollData.message || pollData.error || `BFL polling error (${pollRes.status})`),
            pollRes.status,
            isTransientHttpStatus(pollRes.status),
          );
        }
        if (
          typeof pollData.cost === 'number' &&
          Number.isFinite(pollData.cost) &&
          (pollData.status === 'Ready' ? pollData.cost >= 0 : pollData.cost > 0)
        ) {
          bflCostCredits = pollData.cost;
        }
        if (pollData.status === 'Ready' && pollData.result?.sample) {
          sampleUrl = pollData.result.sample;
          break;
        }
        if (pollData.status === 'Request Moderated' || pollData.status === 'Content Moderated') {
          throw new ProviderError('BFL rejected the image prompt due to content moderation.', 422, false);
        }
        if (pollData.status === 'Error' || pollData.status === 'Failed') {
          throw new ProviderError(
            redactText(pollData.error || pollData.message || 'BFL image generation failed.'),
            502,
            true,
          );
        }
      }
      if (!sampleUrl) {
        throw new ProviderError('BFL image generation timed out waiting for result.', 504, true);
      }
    }

    // BFL reports exact settled cost in credits where 1 credit = $0.01 USD.
    const providerReportedCostUsd =
      bflCostCredits !== undefined ? Math.round(bflCostCredits * 0.01 * 1_000_000) / 1_000_000 : undefined;

    // Download the signed delivery URL immediately without leaking x-key.
    const imgRes = await fetch(sampleUrl);
    if (!imgRes.ok) {
      throw new ProviderError(
        `Failed to download BFL generated image (${imgRes.status}).`,
        imgRes.status,
        isTransientHttpStatus(imgRes.status),
        providerReportedCostUsd,
      );
    }
    const headerMime = imgRes.headers.get('content-type')?.split(';')[0].trim() ?? '';
    const mimeType = headerMime.startsWith('image/') ? headerMime : 'image/jpeg';
    const base64Body = Buffer.from(await imgRes.arrayBuffer()).toString('base64');

    return {
      model,
      ...(postData.id ? { providerRequestId: postData.id } : {}),
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      ...(hasRefImage ? { refImageCount: 1 } : {}),
      ...(providerReportedCostUsd !== undefined ? { providerReportedCostUsd } : {}),
      imageBase64: `data:${mimeType};base64,${base64Body}`,
      mimeType,
    };
  }
}

export class RecraftProviderClient implements ProviderClient {
  private readonly apiKeySource: ApiKeySource;

  constructor(apiKey: ApiKeySource) {
    this.apiKeySource = apiKey;
  }

  async execute(
    req: ProviderGenerateRequest,
    routing: ModelRoutingConfig,
    candidate?: RouteCandidate,
  ): Promise<ProviderGenerateResult> {
    const apiKey = resolveProviderKey(this.apiKeySource);
    if (!apiKey) {
      throw new ProviderError('RECRAFT_API_KEY is missing from the deployed Amplify function environment.', 0, false);
    }
    const route = candidate ?? primaryCandidateForTask(req.task, routing);
    if (route.provider !== 'recraft') {
      throw new ProviderError(`Task "${req.task}" is configured for ${route.provider}, not Recraft.`, 0, false);
    }
    const model = route.model;
    if (!routing.allowedModels.includes(model)) {
      throw new ProviderError(`Model "${model}" is not in the server allowlist.`, 0, false);
    }
    if (req.task !== 'cover' && req.task !== 'page_image' && req.task !== 'spot_image') {
      throw new ProviderError(`Recraft does not support AI task: ${req.task}`, 0, false);
    }

    const baseUrl = (routing.recraftBaseUrl?.trim() || 'https://external.api.recraft.ai/v1').replace(/\/+$/, '');
    const promptText = req.negativePrompt
      ? `${req.prompt ?? ''}\n\nAvoid: ${req.negativePrompt}`
      : (req.prompt ?? '');
    const size = req.size?.trim() ? req.size.trim().replace('*', 'x') : undefined;

    const res = await fetch(`${baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        prompt: promptText,
        response_format: 'b64_json',
        ...(size ? { size } : {}),
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      data?: Array<{ b64_json?: string; url?: string; image_id?: string }>;
      credits?: number;
      message?: string;
      error?: string;
    };

    if (!res.ok) {
      throw new ProviderError(
        redactText(data.message || data.error || `Recraft image error (${res.status})`),
        res.status,
        isTransientHttpStatus(res.status),
      );
    }

    // Recraft reports exact API units deducted where 1,000 units = $1.00 USD ($0.001 / unit).
    const providerReportedCostUsd =
      typeof data.credits === 'number' && Number.isFinite(data.credits) && data.credits > 0
        ? Math.round(data.credits * 0.001 * 1_000_000) / 1_000_000
        : undefined;

    const item = data.data?.[0];
    let imageBase64 = '';
    let mimeType = 'image/png';
    if (item?.b64_json) {
      const dataUrlMatch = /^data:([^;]+);base64,(.+)$/i.exec(item.b64_json);
      if (dataUrlMatch) {
        mimeType = dataUrlMatch[1];
        imageBase64 = item.b64_json;
      } else {
        mimeType = detectImageMimeFromBase64(item.b64_json);
        imageBase64 = `data:${mimeType};base64,${item.b64_json}`;
      }
    } else if (item?.url) {
      const imgRes = await fetch(item.url);
      if (!imgRes.ok) {
        throw new ProviderError(
          `Failed to download Recraft generated image (${imgRes.status}).`,
          imgRes.status,
          isTransientHttpStatus(imgRes.status),
          providerReportedCostUsd,
        );
      }
      const headerMime = imgRes.headers.get('content-type')?.split(';')[0].trim() ?? '';
      mimeType = headerMime.startsWith('image/') ? headerMime : 'image/png';
      const b64 = Buffer.from(await imgRes.arrayBuffer()).toString('base64');
      imageBase64 = `data:${mimeType};base64,${b64}`;
    } else {
      throw new ProviderError('Recraft image generation returned no image.', 0, true, providerReportedCostUsd);
    }

    return {
      model,
      ...(item?.image_id ? { providerRequestId: item.image_id } : {}),
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      ...(providerReportedCostUsd !== undefined ? { providerReportedCostUsd } : {}),
      imageBase64,
      mimeType,
    };
  }
}

export class InworldTtsProviderClient implements ProviderClient {
  private readonly apiKeySource: ApiKeySource;

  constructor(apiKey: ApiKeySource) {
    this.apiKeySource = apiKey;
  }

  async execute(
    req: ProviderGenerateRequest,
    routing: ModelRoutingConfig,
    candidate?: RouteCandidate,
  ): Promise<ProviderGenerateResult> {
    const apiKey = resolveProviderKey(this.apiKeySource);
    if (!apiKey) {
      throw new ProviderError('INWORLD_API_KEY is missing from the deployed Amplify function environment.', 0, false);
    }
    const route = candidate ?? primaryCandidateForTask(req.task, routing);
    if (route.provider !== 'inworld') {
      throw new ProviderError(`Task "${req.task}" is configured for ${route.provider}, not Inworld.`, 0, false);
    }
    const model = route.model;
    if (!routing.allowedModels.includes(model)) {
      throw new ProviderError(`Model "${model}" is not in the server allowlist.`, 0, false);
    }
    if (req.task !== 'tts') {
      throw new ProviderError(`Inworld does not support AI task: ${req.task}`, 0, false);
    }

    const slicedText = (req.text ?? '').slice(0, 2000);
    const baseUrl = (routing.inworldBaseUrl?.trim() || 'https://api.inworld.ai').replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/tts/v1/voice`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Basic ${normalizeBasicAuthToken(apiKey)}`,
      },
      body: JSON.stringify({
        text: slicedText,
        voiceId: sanitizeInworldTtsVoice(req.voice),
        modelId: model,
        timestampType: 'WORD',
        audioConfig: {
          audioEncoding: 'MP3',
          sampleRateHertz: 24000,
        },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      audioContent?: string;
      usage?: {
        processedCharactersCount?: number;
        modelId?: string;
      };
      timestampInfo?: {
        wordAlignment?: {
          words?: unknown[];
          wordStartTimeSeconds?: unknown[];
          wordEndTimeSeconds?: unknown[];
        };
      };
      message?: string;
      error?: { message?: string };
    };

    if (!res.ok) {
      throw new ProviderError(
        redactText(data.error?.message || data.message || `Inworld TTS error (${res.status})`),
        res.status,
        isTransientHttpStatus(res.status),
      );
    }

    if (!data.audioContent) {
      throw new ProviderError('Inworld TTS returned no audio.', 0, true);
    }

    const alignment = data.timestampInfo?.wordAlignment;
    const wordTimestamps: WordTimestamp[] = [];
    if (
      alignment &&
      Array.isArray(alignment.words) &&
      Array.isArray(alignment.wordStartTimeSeconds) &&
      Array.isArray(alignment.wordEndTimeSeconds)
    ) {
      const count = Math.min(
        alignment.words.length,
        alignment.wordStartTimeSeconds.length,
        alignment.wordEndTimeSeconds.length,
      );
      for (let i = 0; i < count; i += 1) {
        const word = String(alignment.words[i] ?? '').trim();
        if (!word) continue;
        wordTimestamps.push({
          word,
          startSec: Number(alignment.wordStartTimeSeconds[i] ?? 0),
          endSec: Number(alignment.wordEndTimeSeconds[i] ?? 0),
        });
      }
    }

    const processedChars = data.usage?.processedCharactersCount;
    const charCount =
      typeof processedChars === 'number' && Number.isFinite(processedChars) && processedChars > 0
        ? Math.round(processedChars)
        : slicedText.length;

    return {
      model,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      ...(charCount !== undefined ? { charCount } : {}),
      audioBase64: data.audioContent,
      mimeType: 'audio/mpeg',
      ...(wordTimestamps.length > 0 ? { wordTimestamps } : {}),
    };
  }
}
