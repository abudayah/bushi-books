import { GEMINI_FLASH_MODEL, MODEL_CATALOG } from '../../shared/catalog';
import { resolveGeminiThinkingBudget, resolveStoryProvider } from '../../shared/routing';
import type { ApiConfig, BookLanguage } from '../../shared/types';
import { httpJson } from './http';
import {
  formatGeminiError,
  geminiGenerateContentEndpoint,
  type GeminiGenerateContentResponse,
} from './textClient';

export interface ParsedAudioPayload {
  dataUrl: string;
  mimeType: string;
  base64: string;
  format: 'webm' | 'ogg' | 'mp4';
}

const MAX_DATA_URL_LENGTH = 14 * 1024 * 1024;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const AUDIO_DATA_URL_RE = /^data:(audio\/(?:webm|ogg|mp4)(?:;codecs=[a-z0-9.-]+)?);base64,([a-z0-9+/]+={0,2})$/i;

export function parseAudioDataUrl(audioData: string): ParsedAudioPayload {
  if (typeof audioData !== 'string' || audioData.length > MAX_DATA_URL_LENGTH) {
    throw new Error('That recording is too large. Please try a shorter one.');
  }
  const match = audioData.match(AUDIO_DATA_URL_RE);
  if (!match) throw new Error('This microphone recording format is not supported.');
  const base64 = match[2];
  if (Buffer.byteLength(base64, 'base64') > MAX_AUDIO_BYTES) {
    throw new Error('That recording is too large. Please try a shorter one.');
  }
  const rawMime = match[1].toLowerCase();
  const mimeType = rawMime.split(';')[0];
  const format: 'webm' | 'ogg' | 'mp4' = mimeType.includes('webm')
    ? 'webm'
    : mimeType.includes('ogg')
      ? 'ogg'
      : 'mp4';
  return { dataUrl: audioData, mimeType, base64, format };
}

export function voiceTranscriptionPrompt(language: BookLanguage): string {
  if (language === 'ar') {
    return 'Transcribe this child’s spoken story idea accurately in Arabic. Return ONLY the clean spoken transcript in Arabic script with no quotation marks, labels, timestamps, translations, or commentary. If there is no clear speech, return an empty string.';
  }
  return 'Transcribe this child’s spoken story idea accurately in English (preserving any Arabic names or words naturally if spoken). Return ONLY the clean spoken transcript as plain text with no quotation marks, labels, timestamps, or commentary. If there is no clear speech, return an empty string.';
}

export async function transcribeWithGemini(
  api: ApiConfig,
  audioData: string,
  language: BookLanguage,
  signal?: AbortSignal,
): Promise<{ text: string }> {
  const geminiKey = (api.geminiApiKey ?? '').trim();
  if (!geminiKey) {
    throw new Error('Dad needs to add the Google Gemini API key in Settings first.');
  }
  const audio = parseAudioDataUrl(audioData);
  const timeoutMs = Math.min(Math.max(api.timeoutMs, 15_000), 90_000);
  const thinkingBudget = resolveGeminiThinkingBudget(GEMINI_FLASH_MODEL, 'voice');

  let payload: GeminiGenerateContentResponse;
  try {
    payload = await httpJson<GeminiGenerateContentResponse>(
      geminiGenerateContentEndpoint(GEMINI_FLASH_MODEL),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': geminiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: voiceTranscriptionPrompt(language) },
                { inlineData: { mimeType: audio.mimeType, data: audio.base64 } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 512,
            thinkingConfig: { thinkingBudget },
          },
        }),
      },
      { timeoutMs, signal },
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    throw formatGeminiError(error, GEMINI_FLASH_MODEL);
  }

  if (payload.error?.message) {
    throw formatGeminiError(new Error(payload.error.message), GEMINI_FLASH_MODEL);
  }

  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text ?? '')
    .join(' ')
    .replace(/^["'“”«»]+|["'“”«»]+$/g, '')
    .trim()
    .slice(0, 400);

  if (!text) throw new Error('I couldn’t hear any words. Please try again or type your idea.');
  return { text };
}

export async function transcribeWithAlibaba(
  api: ApiConfig,
  audioData: string,
  language: BookLanguage,
  signal?: AbortSignal,
): Promise<{ text: string }> {
  if (!api.apiKey) {
    throw new Error('Dad needs to add the Alibaba API key in Settings first.');
  }
  const audio = parseAudioDataUrl(audioData);

  const model = MODEL_CATALOG.find((entry) => entry.id === 'qwen-audio-3.0-asr-flash' && entry.enabled);
  if (!model) throw new Error('Voice transcription is not available right now.');

  const endpoint = new URL(
    '/api/v1/services/aigc/multimodal-generation/generation',
    api.baseUrl,
  ).toString();
  const timeoutSignal = AbortSignal.timeout(Math.min(Math.max(api.timeoutMs, 15_000), 90_000));
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${api.apiKey}`,
      'Content-Type': 'application/json',
    },
    signal: combinedSignal,
    body: JSON.stringify({
      model: model.id,
      input: {
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'input_audio',
                input_audio: { data: audio.dataUrl },
              },
            ],
          },
        ],
      },
      parameters: { format: audio.format, language_hints: [language === 'ar' ? 'ar' : 'en'] },
    }),
  });

  if (!response.ok) {
    throw new Error(`Voice transcription failed (HTTP ${response.status}). Please try again or type your idea.`);
  }
  const payload = (await response.json()) as {
    output?: {
      text?: string;
      sentence?: { text?: string };
      choices?: { message?: { content?: string | { text?: string }[] } }[];
    };
  };
  const choiceContent = payload.output?.choices?.[0]?.message?.content;
  const choiceText = Array.isArray(choiceContent)
    ? choiceContent.map((part) => part?.text ?? '').join(' ')
    : typeof choiceContent === 'string'
      ? choiceContent
      : '';
  const text = (choiceText || payload.output?.text || payload.output?.sentence?.text || '').trim().slice(0, 400);
  if (!text) throw new Error('I couldn’t hear any words. Please try again or type your idea.');
  return { text };
}

export async function transcribeVoice(
  api: ApiConfig,
  audioData: string,
  language: BookLanguage,
  signal?: AbortSignal,
): Promise<{ text: string }> {
  const provider = resolveStoryProvider(api);
  if (provider === 'gemini') {
    return transcribeWithGemini(api, audioData, language, signal);
  }
  return transcribeWithAlibaba(api, audioData, language, signal);
}
