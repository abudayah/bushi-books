import { redactText } from './crypto';
import type { AiProvider, AiTaskType, ModelRoutingConfig, RouteCandidate, RouteSlot, UsageRouteAttempt } from './types';
import { isModelCompatibleForSlot } from './modelRegistry';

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
  // TTS task fields
  text?: string;
  voice?: string;
  // Voice transcription ("Tell Bushi") fields
  audioData?: string;
  language?: string;
}

export interface ProviderGenerateResult {
  model: string;
  providerRequestId?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  text?: string;
  imageUrl?: string;
  imageBase64?: string;
  audioBase64?: string;
  mimeType?: string;
  routeAttempts?: UsageRouteAttempt[];
}

/** Provider failure carrying enough metadata for the router to decide whether a backup is worth trying. */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryable: boolean,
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
  tts: 'ttsProvider',
  stt: 'sttProvider',
  skillCompile: 'skillCompileProvider',
};

const SLOT_MODEL: Record<RouteSlot, keyof ModelRoutingConfig> = {
  outline: 'outlineModel',
  story: 'storyModel',
  cover: 'coverModel',
  pageImage: 'pageImageModel',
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
    if (!candidate || (candidate.provider !== 'alibaba' && candidate.provider !== 'gemini')) continue;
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
 * using zero-cost endpoints (`:countTokens` / `GET /models`). Never exposes API keys.
 */
export async function testProviderConnection(options: {
  provider: AiProvider;
  baseUrl: string;
  apiKeySource: ApiKeySource;
  model?: string;
}): Promise<ProviderTestResult> {
  const { provider, baseUrl, apiKeySource, model } = options;
  const startedAt = Date.now();
  const apiKey = resolveProviderKey(apiKeySource);
  if (!apiKey) {
    const keyName = provider === 'gemini' ? 'GEMINI_API_KEY' : 'ALIBABA_API_KEY';
    return {
      ok: false,
      provider,
      ...(model ? { model } : {}),
      status: 0,
      durationMs: Date.now() - startedAt,
      message: `${keyName} is missing from the deployed Amplify function environment.`,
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
      return this.callChat(model, req, routing.geminiBaseUrl, apiKey, routing.geminiThinkingBudget);
    }
    if (req.task === 'cover' || req.task === 'page_image') return this.callImage(model, req, routing.geminiBaseUrl, apiKey);
    if (req.task === 'tts') return this.callTts(model, req, routing.geminiBaseUrl, apiKey);
    if (req.task === 'stt') return this.callStt(model, req, routing.geminiBaseUrl, apiKey);
    throw new ProviderError(`Gemini does not support AI task: ${req.task}`, 0, false);
  }

  private async callChat(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
    apiKey: string,
    geminiThinkingBudget?: number,
  ): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const messages = req.messages ?? [];
    const systemParts = messages.filter((m) => m.role === 'system' && m.content.trim()).map((m) => ({ text: m.content }));
    const contents = messages.filter((m) => m.role !== 'system').map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const budget = geminiThinkingBudget ?? 0;
    const generationConfig: Record<string, unknown> = {
      temperature: req.temperature ?? 0.8,
      maxOutputTokens: Math.min(16384, req.maxTokens ?? 4096),
      ...(req.jsonMode ? { responseMimeType: 'application/json' } : {}),
      // Disable or cap thinking on non-Pro Gemini models unless set to -1 (dynamic).
      ...(!model.toLowerCase().includes('-pro') && budget >= 0 ? { thinkingConfig: { thinkingBudget: budget } } : {}),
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
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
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
    return {
      model,
      inputTokens: Math.max(0, Number(data.usageMetadata?.promptTokenCount ?? 0)),
      outputTokens: Math.max(0, Number(data.usageMetadata?.candidatesTokenCount ?? 0) + Number(data.usageMetadata?.thoughtsTokenCount ?? 0)),
      cachedTokens: Math.max(0, Number(data.usageMetadata?.cachedContentTokenCount ?? 0)),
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
    return { model, inputTokens: 0, outputTokens: 0, cachedTokens: 0, audioBase64: inline.data, mimeType: (inline as { mimeType?: string; mime_type?: string }).mimeType ?? (inline as { mime_type?: string }).mime_type };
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
        generationConfig: { temperature: 0, maxOutputTokens: 512 },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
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
    return { model, inputTokens: 0, outputTokens: 0, cachedTokens: 0, text };
  }
}

export function providerForTask(task: AiTaskType, routing: ModelRoutingConfig): AiProvider {
  const map: Record<AiTaskType, AiProvider> = {
    outline: routing.outlineProvider,
    story: routing.storyProvider,
    cover: routing.coverProvider,
    page_image: routing.pageImageProvider,
    tts: routing.ttsProvider,
    stt: routing.sttProvider,
    skill_compile: routing.skillCompileProvider,
    explain: routing.skillCompileProvider,
    safety: routing.outlineProvider,
  };
  return map[task];
}

export class RoutedProviderClient implements ProviderClient {
  constructor(
    private readonly alibaba: ProviderClient,
    private readonly gemini: ProviderClient,
  ) {}

  async execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig, candidate?: RouteCandidate): Promise<ProviderGenerateResult> {
    const route = candidate ?? primaryCandidateForTask(req.task, routing);
    return (route.provider === 'gemini' ? this.gemini : this.alibaba).execute(req, routing, route);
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
    if (req.task === 'cover' || req.task === 'page_image') {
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
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/audio/speech`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        input: (req.text ?? '').slice(0, 4000),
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
    return {
      model,
      providerRequestId: data.request_id,
      inputTokens: Math.max(0, Number(data.usage?.input_tokens ?? 0)),
      outputTokens: Math.max(0, Number(data.usage?.output_tokens ?? 0)),
      cachedTokens: 0,
      text,
    };
  }
}
