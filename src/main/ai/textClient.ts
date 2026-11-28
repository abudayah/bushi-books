import type { ApiConfig } from '../../shared/types';
import { extractJson, httpJson } from './http';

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
}

export function chatEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

export async function chat(
  api: ApiConfig,
  model: string,
  messages: ChatMessage[],
  options: TextCallOptions = {},
): Promise<string> {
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
  const content = await chat(api, model, messages, options);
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