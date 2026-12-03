import { GEMINI_FLASH_MODEL, GEMINI_NATIVE_BASE_URL } from '../../shared/catalog';
import {
  resolveGeminiThinkingBudget,
  resolveStoryProvider,
  type GeminiThinkingTask,
  type StoryRouteContext,
} from '../../shared/routing';
import type { ApiConfig, GeminiTestResult, StoryProvider, TokenUsage } from '../../shared/types';
import {
  CloudQuotaError,
  CloudRevokedError,
  type CloudClient,
  type CloudGenerateResult,
} from '../cloud/cloudClient';
import { extractJson, HttpError, httpJson } from './http';

/** Structural slice of CloudClient so the AI clients stay injectable in tests. */
export type CloudGenerateBridge = Pick<CloudClient, 'isActivated' | 'generate'> & Partial<Pick<CloudClient, 'enqueueEvent'>>;

export function isCloudTerminalError(error: unknown): error is CloudQuotaError | CloudRevokedError {
  return error instanceof CloudQuotaError || error instanceof CloudRevokedError;
}

/** Quota/revocation failures must never be retried against another model or buried in fallback lists. */
export function formatCloudError(error: unknown): Error {
  if (error instanceof CloudQuotaError) {
    const quota = error.quota;
    const counts = quota
      ? `You have used ${quota.books.used} of ${quota.books.limit} books today.`
      : 'The daily cloud book limit has been reached.';
    const detail = error.message ? ` ${error.message}` : '';
    return new Error(`${counts}${detail}`.trim(), { cause: error });
  }
  if (error instanceof CloudRevokedError) {
    return new Error(
      'Cloud access for this device was revoked. Ask Dad or your teacher to activate Bushi Books again with a new code.',
      { cause: error },
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}

/** Accepts raw base64 or a data URL; returns the payload and any embedded mime type. */
export function parseCloudBase64(value: string): { base64: string; mimeType?: string } {
  const trimmed = value.trim();
  const dataUrl = /^data:([^;,]+)?(;[^,]*)?,(.*)$/is.exec(trimmed);
  if (dataUrl) {
    return { base64: dataUrl[3].trim(), ...(dataUrl[1] ? { mimeType: dataUrl[1] } : {}) };
  }
  return { base64: trimmed };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OpenAiUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

interface ChatCompletion {
  choices?: { message?: { content?: string }; text?: string }[];
  usage?: OpenAiUsage;
  error?: { message?: string };
}

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  cachedContentTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

export interface GeminiGenerateContentResponse {
  candidates?: {
    content?: {
      parts?: { text?: string; thought?: boolean }[];
    };
  }[];
  usageMetadata?: GeminiUsageMetadata;
  error?: { message?: string; status?: string; code?: number };
}

export interface TextCallOptions {
  signal?: AbortSignal;
  temperature?: number;
  maxTokens?: number;
  provider?: StoryProvider;
  jsonMode?: boolean;
  thinkingBudget?: number;
  thinkingTask?: GeminiThinkingTask;
  routeContext?: StoryRouteContext;
  retries?: number;
  onUsage?: (usage: TokenUsage) => void;
  /** When activated, outline/story calls go through the cloud proxy instead of a local provider key. */
  cloud?: CloudGenerateBridge | null;
  cloudTask?: 'outline' | 'story' | 'explain' | 'safety';
  bookId?: string;
  idempotencyKey?: string;
}

export function chatEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

export function geminiGenerateContentEndpoint(model: string): string {
  return `${GEMINI_NATIVE_BASE_URL}/models/${encodeURIComponent(model)}:generateContent`;
}

export function parseGeminiUsage(meta?: GeminiUsageMetadata | null): TokenUsage | null {
  if (!meta) return null;
  const inputTokens = Math.max(0, Math.floor(Number(meta.promptTokenCount) || 0));
  const candidateTokens = Math.max(0, Math.floor(Number(meta.candidatesTokenCount) || 0));
  const thinkingTokens = Math.max(0, Math.floor(Number(meta.thoughtsTokenCount) || 0));
  const cachedTokens = Math.max(0, Math.floor(Number(meta.cachedContentTokenCount) || 0));
  const outputTokens = candidateTokens + thinkingTokens;
  if (inputTokens === 0 && outputTokens === 0 && cachedTokens === 0) return null;
  return { inputTokens, outputTokens, cachedTokens, thinkingTokens };
}

export function parseOpenAiUsage(usage?: OpenAiUsage | null): TokenUsage | null {
  if (!usage) return null;
  const inputTokens = Math.max(0, Math.floor(Number(usage.prompt_tokens) || 0));
  const outputTokens = Math.max(0, Math.floor(Number(usage.completion_tokens) || 0));
  const cachedTokens = Math.max(0, Math.floor(Number(usage.prompt_tokens_details?.cached_tokens) || 0));
  if (inputTokens === 0 && outputTokens === 0 && cachedTokens === 0) return null;
  return { inputTokens, outputTokens, cachedTokens };
}

function buildGeminiRequestBody(
  model: string,
  messages: ChatMessage[],
  options: TextCallOptions,
): Record<string, unknown> {
  const systemParts = messages
    .filter((m) => m.role === 'system' && m.content.trim())
    .map((m) => ({ text: m.content }));
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const supportsThinkingBudget = /^gemini-/i.test(model) || options.thinkingBudget !== undefined;
  const thinkingBudget = supportsThinkingBudget
    ? options.thinkingBudget !== undefined
      ? (/gemini-2\.5-pro/i.test(model) ? Math.max(128, Math.floor(options.thinkingBudget)) : Math.max(0, Math.floor(options.thinkingBudget)))
      : resolveGeminiThinkingBudget(
          model,
          options.thinkingTask ?? (options.jsonMode ? 'story' : 'word'),
          options.routeContext,
        )
    : 0;

  const baseMaxTokens = options.maxTokens ?? 4096;
  const maxOutputTokens = Math.min(16384, baseMaxTokens + (thinkingBudget > 0 ? thinkingBudget : 0));

  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature ?? 0.8,
    maxOutputTokens,
    ...(supportsThinkingBudget
      ? {
          thinkingConfig: /^gemini-(3\\.[89]|4)/i.test(model)
            ? { thinkingLevel: 'LOW' }
            : { thinkingBudget },
        }
      : {}),
  };
  if (options.jsonMode) {
    generationConfig.responseMimeType = 'application/json';
  }

  return {
    ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
    contents,
    generationConfig,
  };
}

function isGeminiAuthText(text: string): boolean {
  return /api[_\s-]*key|invalid.*key|permission|unauthenticated/i.test(text);
}

function isGeminiQuotaText(text: string): boolean {
  return /quota|rate[_\s-]*limit|resource[_\s-]*exhausted|too many requests/i.test(text);
}

export function isGeminiAuthError(error: unknown): boolean {
  if (error instanceof HttpError) {
    return error.status === 401 || error.status === 403 || (error.status === 400 && isGeminiAuthText(error.body));
  }
  return error instanceof Error && isGeminiAuthText(error.message);
}

export function isGeminiQuotaError(error: unknown): boolean {
  if (error instanceof HttpError) {
    return error.status === 429 || isGeminiQuotaText(error.body);
  }
  return error instanceof Error && isGeminiQuotaText(error.message);
}

export function formatGeminiError(error: unknown, model?: string): Error {
  if (error instanceof HttpError) {
    const body = error.body || '';
    // Keep the HttpError as `cause` so diagnostics can still report the real status and body.
    const friendly = (message: string): Error => new Error(message, { cause: error });
    if (error.status === 401 || error.status === 403 || (error.status === 400 && isGeminiAuthText(body))) {
      return friendly(
        'Your Google Gemini API key was rejected. Ask Dad to check or test the key in Settings → API & Endpoints.',
      );
    }
    if (error.status === 429 || isGeminiQuotaText(body)) {
      return friendly(
        `Google Gemini quota or rate limit was reached${model ? ` for ${model}` : ''}. Wait a moment or ask Dad to check Google AI Studio quota in Settings.`,
      );
    }
    if (error.status === 404 || /not[_\s-]*found|model.*unavailable|does not exist/i.test(body)) {
      return friendly(`Google Gemini model${model ? ` (${model})` : ''} is currently unavailable.`);
    }
    if (error.status >= 500) {
      return friendly(`Google Gemini is temporarily busy (HTTP ${error.status}). Please try again in a moment.`);
    }
    if (error.status === 0) {
      if (/timed out|cancelled/i.test(error.message)) {
        return friendly('Google Gemini took too long to reply or the request was cancelled.');
      }
      return friendly('Could not reach Google Gemini. Check your internet connection and try again.');
    }
    return friendly(`Google Gemini request failed (HTTP ${error.status}). Please check your key and try again.`);
  }
  if (error instanceof Error) {
    if (isGeminiAuthText(error.message)) {
      return new Error(
        'Your Google Gemini API key was rejected. Ask Dad to check or test the key in Settings → API & Endpoints.',
      );
    }
    if (isGeminiQuotaText(error.message)) {
      return new Error(
        `Google Gemini quota or rate limit was reached${model ? ` for ${model}` : ''}. Wait a moment or ask Dad to check Google AI Studio quota in Settings.`,
      );
    }
    return error;
  }
  return new Error(String(error));
}

function cloudTextContent(result: CloudGenerateResult): string {
  const record = result as Record<string, unknown>;
  if (typeof record.content === 'string') return record.content;
  if (typeof record.text === 'string') return record.text;
  const choices = record.choices as ChatCompletion['choices'];
  const first = choices?.[0];
  if (first?.message?.content || first?.text) return first.message?.content ?? first.text ?? '';
  const candidates = (record as GeminiGenerateContentResponse).candidates;
  const parts = candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text ?? '')
    .join('');
}

/** The cloud proxy reports token counts top-level, alongside any nested provider usage. */
function parseCloudTopLevelUsage(result: CloudGenerateResult): TokenUsage | null {
  const record = result as Record<string, unknown>;
  const inputTokens = Math.max(0, Math.floor(Number(record.inputTokens) || 0));
  const outputTokens = Math.max(0, Math.floor(Number(record.outputTokens) || 0));
  const cachedTokens = Math.max(0, Math.floor(Number(record.cachedTokens) || 0));
  if (inputTokens === 0 && outputTokens === 0 && cachedTokens === 0) return null;
  return { inputTokens, outputTokens, cachedTokens };
}

async function chatViaCloud(
  cloud: CloudGenerateBridge,
  messages: ChatMessage[],
  options: TextCallOptions,
): Promise<string> {
  const result = await cloud.generate({
    task: options.cloudTask ?? 'story',
    ...(options.bookId ? { bookId: options.bookId } : {}),
    messages,
    temperature: options.temperature ?? 0.8,
    maxTokens: options.maxTokens ?? 4096,
    ...(options.jsonMode ? { jsonMode: true } : {}),
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
  });
  const usage =
    parseOpenAiUsage(result.usage as OpenAiUsage | undefined) ??
    parseGeminiUsage((result as GeminiGenerateContentResponse).usageMetadata) ??
    parseCloudTopLevelUsage(result);
  if (usage) options.onUsage?.(usage);
  const content = cloudTextContent(result);
  if (!content.trim()) throw new Error('The cloud story model returned an empty answer.');
  return content;
}

export async function chat(
  api: ApiConfig,
  model: string,
  messages: ChatMessage[],
  options: TextCallOptions = {},
): Promise<string> {
  if (options.cloud?.isActivated()) {
    return chatViaCloud(options.cloud, messages, options);
  }
  const provider = options.provider ?? resolveStoryProvider(api);
  if (provider === 'gemini') {
    const geminiKey = (api.geminiApiKey ?? '').trim();
    if (!geminiKey) {
      throw new Error('No Google Gemini API key is configured. Ask Dad to add it in Settings → API & Endpoints.');
    }
    const body = buildGeminiRequestBody(model, messages, options);
    let data: GeminiGenerateContentResponse;
    try {
      data = await httpJson<GeminiGenerateContentResponse>(
        geminiGenerateContentEndpoint(model),
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': geminiKey,
          },
          body: JSON.stringify(body),
        },
        { timeoutMs: api.timeoutMs, signal: options.signal, retries: options.retries },
      );
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw formatGeminiError(error, model);
    }
    if (data.error?.message) throw formatGeminiError(new Error(data.error.message), model);
    const usage = parseGeminiUsage(data.usageMetadata);
    if (usage) options.onUsage?.(usage);
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const content = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join('');
    if (!content.trim()) throw new Error(`${model} returned an empty answer.`);
    return content;
  }

  if (!api.apiKey) throw new Error('No Alibaba API key is configured. Dad can add it in Settings.');
  const body: Record<string, unknown> = {
    model,
    messages,
    temperature: options.temperature ?? 0.8,
    max_tokens: options.maxTokens ?? 4096,
  };
  const data = await httpJson<ChatCompletion>(
    chatEndpoint(api.baseUrl),
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${api.apiKey}`,
      },
      body: JSON.stringify(body),
    },
    { timeoutMs: api.timeoutMs, signal: options.signal },
  );
  if (data.error?.message) throw new Error(data.error.message);
  const usage = parseOpenAiUsage(data.usage);
  if (usage) options.onUsage?.(usage);
  const content = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? '';
  if (!content.trim()) throw new Error(`${model} returned an empty answer.`);
  return content;
}

export interface JsonCallOptions<T> extends TextCallOptions {
  /** Optional runtime schema validator; triggers one repair retry on failure. */
  validate?: (value: unknown) => value is T;
  /** Disable the automatic one-shot repair retry if needed. */
  repairRetry?: boolean;
}

export async function chatJson<T>(
  api: ApiConfig,
  model: string,
  messages: ChatMessage[],
  options: JsonCallOptions<T> = {},
): Promise<T> {
  const parseAndValidate = (raw: string): T => {
    const parsed = extractJson<unknown>(raw);
    if (options.validate && !options.validate(parsed)) {
      throw new Error('The model returned JSON that did not match the expected schema.');
    }
    return parsed as T;
  };

  const content = await chat(api, model, messages, { ...options, jsonMode: true });
  try {
    return parseAndValidate(content);
  } catch (firstError) {
    if (options.repairRetry === false || options.signal?.aborted) {
      throw firstError;
    }
    const repairMessages: ChatMessage[] = [
      ...messages,
      { role: 'assistant', content: content.slice(0, 4000) },
      {
        role: 'user',
        content:
          'Your previous response was not valid JSON matching the required schema. Return ONLY a single valid JSON object matching the exact schema, with no markdown fences and no commentary.',
      },
    ];
    const repaired = await chat(api, model, repairMessages, {
      ...options,
      temperature: 0,
      jsonMode: true,
    });
    return parseAndValidate(repaired);
  }
}

interface ModelList {
  data?: { id?: string }[];
  models?: { name?: string }[];
}

export async function listModels(api: ApiConfig, signal?: AbortSignal): Promise<string[]> {
  const data = await httpJson<ModelList>(
    `${api.baseUrl.replace(/\/+$/, '')}/models`,
    { method: 'GET', headers: { authorization: `Bearer ${api.apiKey}` } },
    { timeoutMs: Math.min(api.timeoutMs, 30000), signal },
  );
  return (data.data ?? []).map((m) => m.id ?? '').filter(Boolean);
}

export async function listGeminiModels(api: ApiConfig, signal?: AbortSignal): Promise<string[]> {
  const geminiKey = (api.geminiApiKey ?? '').trim();
  const data = await httpJson<ModelList>(
    `${GEMINI_NATIVE_BASE_URL}/models`,
    { method: 'GET', headers: { 'x-goog-api-key': geminiKey } },
    { timeoutMs: Math.min(api.timeoutMs, 30000), signal },
  );
  const rawNames = [
    ...(data.models ?? []).map((m) => m.name ?? ''),
    ...(data.data ?? []).map((m) => m.id ?? ''),
  ];
  return [...new Set(rawNames.map((name) => name.replace(/^models\//, '')).filter(Boolean))];
}

export async function testGeminiConnection(
  api: ApiConfig,
  signal?: AbortSignal,
): Promise<GeminiTestResult> {
  const geminiKey = (api.geminiApiKey ?? '').trim();
  if (!geminiKey) {
    return { ok: false, message: 'Add a Google Gemini API key first.', models: [] };
  }
  try {
    const models = await listGeminiModels(api, signal);
    return {
      ok: true,
      message: `Connected to Google Gemini. ${models.length} model(s) visible.`,
      models,
    };
  } catch (error) {
    if (isGeminiAuthError(error) || isGeminiQuotaError(error) || (error instanceof HttpError && error.status === 0)) {
      return {
        ok: false,
        message: formatGeminiError(error).message,
        models: [],
      };
    }
    try {
      const answer = await chat(
        api,
        GEMINI_FLASH_MODEL,
        [{ role: 'user', content: 'Reply with the single word: ready' }],
        { maxTokens: 32, temperature: 0, provider: 'gemini', thinkingTask: 'ping', signal },
      );
      return {
        ok: true,
        message: `Google Gemini works (${answer.trim().slice(0, 40)}).`,
        models: [GEMINI_FLASH_MODEL],
      };
    } catch (pingError) {
      return {
        ok: false,
        message: formatGeminiError(pingError, GEMINI_FLASH_MODEL).message,
        models: [],
      };
    }
  }
}