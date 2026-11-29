import { GEMINI_BASE_URL, GEMINI_FLASH_MODEL } from '../../shared/catalog';
import { resolveStoryProvider } from '../../shared/routing';
import type { ApiConfig, GeminiTestResult, StoryProvider } from '../../shared/types';
import { extractJson, HttpError, httpJson } from './http';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatCompletion {
  choices?: { message?: { content?: string }; text?: string }[];
  error?: { message?: string };
}

export interface TextCallOptions {
  signal?: AbortSignal;
  temperature?: number;
  maxTokens?: number;
  provider?: StoryProvider;
  jsonMode?: boolean;
}

export function chatEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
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
    if (error.status === 401 || error.status === 403 || (error.status === 400 && isGeminiAuthText(body))) {
      return new Error(
        'Your Google Gemini API key was rejected. Ask Dad to check or test the key in Settings → API & Endpoints.',
      );
    }
    if (error.status === 429 || isGeminiQuotaText(body)) {
      return new Error(
        `Google Gemini quota or rate limit was reached${model ? ` for ${model}` : ''}. Wait a moment or ask Dad to check Google AI Studio quota in Settings.`,
      );
    }
    if (error.status === 404 || /not[_\s-]*found|model.*unavailable|does not exist/i.test(body)) {
      return new Error(`Google Gemini model${model ? ` (${model})` : ''} is currently unavailable.`);
    }
    if (error.status >= 500) {
      return new Error(`Google Gemini is temporarily busy (HTTP ${error.status}). Please try again in a moment.`);
    }
    if (error.status === 0) {
      if (/timed out|cancelled/i.test(error.message)) {
        return new Error('Google Gemini took too long to reply or the request was cancelled.');
      }
      return new Error('Could not reach Google Gemini. Check your internet connection and try again.');
    }
    return new Error(`Google Gemini request failed (HTTP ${error.status}). Please check your key and try again.`);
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

export async function chat(
  api: ApiConfig,
  model: string,
  messages: ChatMessage[],
  options: TextCallOptions = {},
): Promise<string> {
  const provider = options.provider ?? resolveStoryProvider(api);
  if (provider === 'gemini') {
    const geminiKey = (api.geminiApiKey ?? '').trim();
    if (!geminiKey) {
      throw new Error('No Google Gemini API key is configured. Ask Dad to add it in Settings → API & Endpoints.');
    }
    const body: Record<string, unknown> = {
      model,
      messages,
      temperature: options.temperature ?? 0.8,
      max_tokens: options.jsonMode ? Math.max(options.maxTokens ?? 4096, 8192) : (options.maxTokens ?? 4096),
    };
    if (options.jsonMode) {
      body.response_format = { type: 'json_object' };
    }
    let data: ChatCompletion;
    try {
      data = await httpJson<ChatCompletion>(
        chatEndpoint(GEMINI_BASE_URL),
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${geminiKey}`,
          },
          body: JSON.stringify(body),
        },
        { timeoutMs: api.timeoutMs, signal: options.signal },
      );
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw formatGeminiError(error, model);
    }
    if (data.error?.message) throw formatGeminiError(new Error(data.error.message), model);
    const content = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? '';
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
  const content = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? '';
  if (!content.trim()) throw new Error(`${model} returned an empty answer.`);
  return content;
}

export async function chatJson<T>(
  api: ApiConfig,
  model: string,
  messages: ChatMessage[],
  options: TextCallOptions = {},
): Promise<T> {
  const content = await chat(api, model, messages, { ...options, jsonMode: true });
  return extractJson<T>(content);
}

interface ModelList {
  data?: { id?: string }[];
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
    `${GEMINI_BASE_URL}/models`,
    { method: 'GET', headers: { authorization: `Bearer ${geminiKey}` } },
    { timeoutMs: Math.min(api.timeoutMs, 30000), signal },
  );
  return (data.data ?? [])
    .map((m) => (m.id ?? '').replace(/^models\//, ''))
    .filter(Boolean);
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
        { maxTokens: 32, temperature: 0, provider: 'gemini', signal },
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