import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  DEFAULT_TTS_SPEED,
  DEFAULT_TTS_TONE,
  DEFAULT_TTS_VOICE,
  GEMINI_TTS_MODELS,
} from '../../shared/catalog';
import { assetUrl } from '../../shared/ipc';
import type {
  ApiConfig,
  BookLanguage,
  TtsPreviewResult,
  TtsSpeed,
  TtsSynthesizeResult,
  TtsTone,
} from '../../shared/types';
import type { LibraryStore } from '../store/libraryStore';
import type { CloudGenerateResult } from '../cloud/cloudClient';
import { errorDiagnosticDetail, httpJson } from './http';
import {
  formatCloudError,
  formatGeminiError,
  geminiGenerateContentEndpoint,
  isCloudTerminalError,
  isGeminiAuthError,
  parseCloudBase64,
  type CloudGenerateBridge,
} from './textClient';

export interface TtsPromptOptions {
  text: string;
  language: BookLanguage;
  tone: TtsTone;
  speed: TtsSpeed;
  customDirection?: string;
}

export interface NormalizedTtsAudio {
  buffer: Buffer;
  mimeType: string;
  extension: 'wav' | 'mp3';
}

export interface SynthesizedSpeech {
  buffer: Buffer;
  mimeType: string;
  extension: 'wav' | 'mp3';
  model: string;
  voice: string;
}

interface GeminiAudioPart {
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; mimeType?: string; data?: string };
}

interface GeminiTtsResponse {
  candidates?: {
    content?: {
      parts?: GeminiAudioPart[];
    };
  }[];
  error?: { message?: string; status?: string; code?: number };
}

const TONE_DIRECTIONS: Record<TtsTone, string> = {
  'warm-playful':
    'a warm, cheerful, playful children’s storybook narrator with gentle smiles and lively inflection',
  'calm-bedtime':
    'a soft, soothing, calm bedtime storyteller with reassuring warmth and unhurried gentleness',
  'dramatic-adventure':
    'an exciting, vivid adventure narrator with expressive wonder, suspenseful pauses, and bright energy',
  'expressive-theatre':
    'an animated, theatrical storybook performer with joyful character voices and rich expression',
};

const SPEED_DIRECTIONS: Record<TtsSpeed, string> = {
  slow: 'slow, gentle pace with clear, unhurried pauses between sentences',
  normal: 'comfortable, natural storybook reading pace',
  lively: 'upbeat, lively, energetic reading pace while staying crisp and clear for children',
};

export function parseSampleRateFromMimeType(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  if (!match) return 24000;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed < 8000 || parsed > 192000) return 24000;
  return Math.round(parsed);
}

function parseChannelsFromMimeType(mimeType?: string): number {
  if (!mimeType) return 1;
  const match = mimeType.match(/channels=(\d+)/i);
  if (!match) return 1;
  const parsed = Number(match[1]);
  return parsed === 2 ? 2 : 1;
}

function parseBitsPerSampleFromMimeType(mimeType?: string): number {
  if (!mimeType) return 16;
  const match = mimeType.match(/(?:audio\/L(\d+)|bits=(\d+))/i);
  const raw = match ? Number(match[1] ?? match[2]) : 16;
  return raw === 8 || raw === 16 || raw === 24 || raw === 32 ? raw : 16;
}

/** Prepends a standard 44-byte RIFF/WAV header to signed LE PCM bytes so Chromium <audio> plays reliably. */
export function wrapPcmAsWav(
  pcm: Buffer,
  sampleRate = 24000,
  channels = 1,
  bitsPerSample = 16,
): Buffer {
  const safeSampleRate = Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : 24000;
  const safeChannels = channels === 2 ? 2 : 1;
  const safeBits = bitsPerSample === 8 || bitsPerSample === 16 || bitsPerSample === 24 || bitsPerSample === 32 ? bitsPerSample : 16;
  const byteRate = safeSampleRate * safeChannels * (safeBits / 8);
  const blockAlign = safeChannels * (safeBits / 8);
  const dataSize = pcm.byteLength;

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // AudioFormat: 1 = PCM
  header.writeUInt16LE(safeChannels, 22);
  header.writeUInt32LE(safeSampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(safeBits, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcm]);
}

function isRiffWavBuffer(raw: Buffer): boolean {
  return (
    raw.byteLength >= 12 &&
    raw.toString('ascii', 0, 4) === 'RIFF' &&
    raw.toString('ascii', 8, 12) === 'WAVE'
  );
}

function isMp3Buffer(raw: Buffer): boolean {
  if (raw.byteLength < 3) return false;
  if (raw[0] === 0x49 && raw[1] === 0x44 && raw[2] === 0x33) return true; // ID3v2 tag
  return raw[0] === 0xff && (raw[1] & 0xe0) === 0xe0; // MPEG frame sync
}

/**
 * Normalizes Gemini/cloud TTS output:
 * - Passes through `audio/wav` and `audio/mpeg` (and RIFF/WAVE or MP3 magic-byte buffers) untouched.
 * - Wraps raw PCM (`audio/L16;codec=pcm;rate=...`, `audio/pcm`, etc.) in a 44-byte RIFF/WAV header.
 */
export function normalizeTtsAudio(raw: Buffer, mimeType?: string): NormalizedTtsAudio {
  const lower = (mimeType ?? '').trim().toLowerCase();
  if (/^audio\/(?:x-)?wav\b/.test(lower) || isRiffWavBuffer(raw)) {
    return { buffer: raw, mimeType: 'audio/wav', extension: 'wav' };
  }
  if (/^audio\/(?:mpeg|mp3)\b/.test(lower) || isMp3Buffer(raw)) {
    return { buffer: raw, mimeType: 'audio/mpeg', extension: 'mp3' };
  }
  const sampleRate = parseSampleRateFromMimeType(mimeType);
  const channels = parseChannelsFromMimeType(mimeType);
  const bitsPerSample = parseBitsPerSampleFromMimeType(mimeType);
  return {
    buffer: wrapPcmAsWav(raw, sampleRate, channels, bitsPerSample),
    mimeType: 'audio/wav',
    extension: 'wav',
  };
}

export function cleanSpeechText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Builds a clean, expressive reading instruction for Gemini TTS (EN & AR) without leaking markup or directions. */
export function buildTtsPrompt(options: TtsPromptOptions): string {
  const toneDesc = TONE_DIRECTIONS[options.tone] ?? TONE_DIRECTIONS[DEFAULT_TTS_TONE];
  const speedDesc = SPEED_DIRECTIONS[options.speed] ?? SPEED_DIRECTIONS[DEFAULT_TTS_SPEED];
  const custom = (options.customDirection ?? '').trim().replace(/\s+/g, ' ').slice(0, 240);
  const langLine =
    options.language === 'ar'
      ? 'Language: Arabic. Pronounce the Arabic story naturally and clearly with expressive children’s storytelling warmth.'
      : 'Language: English. Read clearly and naturally for children with warm storytelling expression.';
  const storyText = cleanSpeechText(options.text);

  const lines = [
    `Read the following children’s storybook text aloud as ${toneDesc}, using a ${speedDesc}.`,
    langLine,
    ...(custom ? [`Additional narrator direction: ${custom}`] : []),
    'Important: Speak ONLY the exact story text below. Do not read these instructions, labels, markdown symbols, or stage directions aloud, and do not add any extra words.',
    '',
    storyText,
  ];
  return lines.join('\n');
}

export function previewSampleText(language: BookLanguage): string {
  if (language === 'ar') {
    return 'في مساءٍ مضيءٍ بالنجوم، أضاءَ فانوسٌ صغيرٌ بلطفٍ وهمسَ قائلاً: هل أنتم مستعدون لمغامرةٍ جميلةٍ جديدة؟';
  }
  return 'Once upon a starry evening, a curious little lantern glowed softly and whispered, “Ready for a brand-new adventure?”';
}

export function ttsCacheHash(params: {
  voice: string;
  tone: TtsTone;
  customDirection: string;
  speed: TtsSpeed;
  model: string;
  language: BookLanguage;
  text: string;
}): string {
  const payload = JSON.stringify([
    params.voice,
    params.tone,
    params.customDirection.trim(),
    params.speed,
    params.model,
    params.language,
    cleanSpeechText(params.text),
  ]);
  return createHash('sha256').update(payload).digest('hex').slice(0, 12);
}

export function ttsCacheFileName(
  pageIndex: number,
  shortHash: string,
  extension: 'wav' | 'mp3' = 'wav',
): string {
  const safeIndex = Math.max(0, Math.floor(Number(pageIndex) || 0));
  return `page-${safeIndex}-${shortHash}.${extension}`;
}

function extractAudioPart(response: GeminiTtsResponse): { base64: string; mimeType?: string } | null {
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  for (const part of parts) {
    const inline = part.inlineData ?? part.inline_data;
    if (inline && typeof inline.data === 'string' && inline.data.trim().length > 0) {
      const mimeType =
        (inline as { mimeType?: string; mime_type?: string }).mimeType ??
        (inline as { mime_type?: string }).mime_type;
      return { base64: inline.data.trim(), mimeType };
    }
  }
  return null;
}

export const CLOUD_TTS_MODEL = 'cloud-tts';

/** Alibaba Qwen TTS voices; Gemini presets like Sulafat must never reach the cloud proxy. */
const ALIBABA_TTS_VOICES = new Set(['cherry', 'serena', 'ethan', 'chelsie']);

function cloudTtsVoice(voice: string): string | undefined {
  const trimmed = voice.trim();
  return ALIBABA_TTS_VOICES.has(trimmed.toLowerCase()) ? trimmed : undefined;
}

function extractCloudAudio(result: CloudGenerateResult): { base64: string; mimeType?: string } | null {
  const record = result as Record<string, unknown>;
  const mimeType =
    typeof record.mimeType === 'string'
      ? record.mimeType
      : typeof record.mime_type === 'string'
        ? record.mime_type
        : typeof record.audioMimeType === 'string'
          ? record.audioMimeType
          : undefined;
  const inline =
    typeof record.audioBase64 === 'string'
      ? record.audioBase64
      : typeof record.audio === 'string'
        ? record.audio
        : typeof record.data === 'string'
          ? record.data
          : null;
  if (inline && inline.trim()) {
    const parsed = parseCloudBase64(inline);
    return { base64: parsed.base64, mimeType: parsed.mimeType ?? mimeType };
  }
  const geminiPart = extractAudioPart(result as GeminiTtsResponse);
  if (geminiPart) return geminiPart;
  return null;
}

async function synthesizeCloudSpeech(
  cloud: CloudGenerateBridge,
  bookId: string | undefined,
  text: string,
  voice: string,
  idempotencyKey?: string,
): Promise<SynthesizedSpeech> {
  const alibabaVoice = cloudTtsVoice(voice);
  const result = await cloud.generate({
    task: 'tts',
    ...(bookId ? { bookId } : {}),
    text,
    // Keep supported Alibaba voice aliases normalized, while allowing Gemini voice IDs through.
    voice: alibabaVoice ?? voice,
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
  const audio = extractCloudAudio(result);
  if (!audio) throw new Error('The cloud read-aloud voice returned no audio.');
  const raw = Buffer.from(audio.base64, 'base64');
  if (raw.byteLength === 0) throw new Error('The cloud read-aloud voice returned empty audio.');
  const normalized = normalizeTtsAudio(raw, audio.mimeType);
  return {
    buffer: normalized.buffer,
    mimeType: normalized.mimeType,
    extension: normalized.extension,
    model: CLOUD_TTS_MODEL,
    voice,
  };
}

export async function synthesizeGeminiSpeech(
  api: ApiConfig,
  options: {
    text: string;
    language: BookLanguage;
    voice?: string;
    tone?: TtsTone;
    customDirection?: string;
    speed?: TtsSpeed;
    models?: readonly string[];
    signal?: AbortSignal;
    cloud?: CloudGenerateBridge | null;
    bookId?: string;
    idempotencyKey?: string;
  },
): Promise<SynthesizedSpeech> {
  const cloudActive = options.cloud?.isActivated() === true;
  const geminiKey = (api.geminiApiKey ?? '').trim();
  if (!cloudActive && !geminiKey) {
    throw new Error('No Google Gemini API key is configured. Ask Dad to add it in Settings → API & Endpoints.');
  }

  const text = cleanSpeechText(options.text);
  if (!text) {
    throw new Error('There is no text to read on this page.');
  }

  const voice = (options.voice ?? api.ttsVoice ?? DEFAULT_TTS_VOICE).trim() || DEFAULT_TTS_VOICE;
  if (cloudActive && options.cloud) {
    return synthesizeCloudSpeech(options.cloud, options.bookId, text, voice, options.idempotencyKey);
  }
  const tone: TtsTone = options.tone ?? api.ttsTone ?? DEFAULT_TTS_TONE;
  const speed: TtsSpeed = options.speed ?? api.ttsSpeed ?? DEFAULT_TTS_SPEED;
  const customDirection = (options.customDirection ?? api.ttsCustomDirection ?? '').trim();
  const prompt = buildTtsPrompt({
    text,
    language: options.language,
    tone,
    speed,
    customDirection,
  });

  const models = options.models && options.models.length > 0 ? [...options.models] : [...GEMINI_TTS_MODELS];
  const timeoutMs = Math.min(Math.max(api.timeoutMs || 60_000, 15_000), 90_000);
  const failures: string[] = [];

  for (const model of models) {
    try {
      const payload = await httpJson<GeminiTtsResponse>(
        geminiGenerateContentEndpoint(model),
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': geminiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: voice,
                  },
                },
              },
            },
          }),
        },
        { timeoutMs, signal: options.signal },
      );

      if (payload.error?.message) {
        throw formatGeminiError(new Error(payload.error.message), model);
      }

      const audioPart = extractAudioPart(payload);
      if (!audioPart) {
        throw new Error(`${model} did not return audio data.`);
      }

      const rawBuffer = Buffer.from(audioPart.base64, 'base64');
      if (rawBuffer.byteLength === 0) {
        throw new Error(`${model} returned empty audio.`);
      }

      const normalized = normalizeTtsAudio(rawBuffer, audioPart.mimeType);
      return {
        buffer: normalized.buffer,
        mimeType: normalized.mimeType,
        extension: normalized.extension,
        model,
        voice,
      };
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (isGeminiAuthError(error)) {
        throw formatGeminiError(error, model);
      }
      const formatted = formatGeminiError(error, model);
      failures.push(`${model}: ${formatted.message}`);
    }
  }

  throw new Error(`Expressive Read-Aloud failed — ${failures.join('; ')}`);
}

export async function synthesizeBookPageTts(
  api: ApiConfig,
  library: LibraryStore,
  req: {
    bookId: string;
    pageIndex: number;
    text: string;
    language: BookLanguage;
    signal?: AbortSignal;
    /** Local reading preferences; provider configuration is never the source of these. */
    voice?: string;
    speed?: TtsSpeed;
    idempotencyKey?: string;
  },
  cloud?: CloudGenerateBridge | null,
  authorization?: { isOnline: () => boolean; authorizeNetwork: () => void },
): Promise<TtsSynthesizeResult> {
  const cloudActive = cloud?.isActivated() === true;
  const voice = (req.voice ?? api.ttsVoice ?? DEFAULT_TTS_VOICE).trim() || DEFAULT_TTS_VOICE;
  const tone: TtsTone = api.ttsTone ?? DEFAULT_TTS_TONE;
  const speed: TtsSpeed = req.speed ?? api.ttsSpeed ?? DEFAULT_TTS_SPEED;
  const customDirection = (api.ttsCustomDirection ?? '').trim();
  const text = cleanSpeechText(req.text);
  const ttsIdempotencyKey = req.idempotencyKey?.trim() || `${req.bookId}:tts:${req.pageIndex}:${voice}:${createHash('sha256').update(text).digest('hex').slice(0, 12)}`;

  if (!text) {
    return {
      ok: false,
      audioUrl: null,
      mimeType: null,
      model: null,
      voice,
      cached: false,
      fallbackToSystem: false,
      message: 'No readable text on this page.',
    };
  }

  const geminiKey = (api.geminiApiKey ?? '').trim();
  if (!cloudActive && (api.ttsProvider === 'system' || !geminiKey)) {
    return {
      ok: false,
      audioUrl: null,
      mimeType: null,
      model: null,
      voice,
      cached: false,
      fallbackToSystem: true,
      message: !geminiKey ? 'No read-aloud voice configured; using system voice.' : 'System voice selected.',
    };
  }

  if (!library.get(req.bookId)) {
    throw new Error('That book is not in the library.');
  }

  // Check per-book local TTS cache across the routed TTS models (0 tokens on hit!).
  const cacheModels: readonly string[] = cloudActive ? [CLOUD_TTS_MODEL] : GEMINI_TTS_MODELS;
  for (const candidateModel of cacheModels) {
    const hash = ttsCacheHash({
      voice,
      tone,
      customDirection,
      speed,
      model: candidateModel,
      language: req.language,
      text,
    });
    for (const ext of ['wav', 'mp3'] as const) {
      const fileName = ttsCacheFileName(req.pageIndex, hash, ext);
      const relative = `tts-cache/${fileName}`;
      const fullPath = library.assetPath(req.bookId, relative);
      if (existsSync(fullPath)) {
        return {
          ok: true,
          audioUrl: assetUrl(req.bookId, relative),
          mimeType: ext === 'mp3' ? 'audio/mpeg' : 'audio/wav',
          model: candidateModel,
          voice,
          cached: true,
          fallbackToSystem: false,
        };
      }
    }
  }

  if (authorization && !authorization.isOnline()) {
    return {
      ok: false,
      audioUrl: null,
      mimeType: null,
      model: null,
      voice,
      cached: false,
      fallbackToSystem: true,
      message: 'This page is not cached and the device is offline; using system voice.',
    };
  }

  // Re-check the full online authorization only after a cache miss and before network synthesis.
  authorization?.authorizeNetwork();

  try {
    const result = await synthesizeGeminiSpeech(api, {
      text,
      language: req.language,
      voice,
      tone,
      customDirection,
      speed,
      signal: req.signal,
      cloud,
      bookId: req.bookId,
      idempotencyKey: ttsIdempotencyKey,
    });
    const hash = ttsCacheHash({
      voice: result.voice,
      tone,
      customDirection,
      speed,
      model: result.model,
      language: req.language,
      text,
    });
    const fileName = ttsCacheFileName(req.pageIndex, hash, result.extension);
    const relative = library.writeTtsCache(req.bookId, fileName, result.buffer);
    return {
      ok: true,
      audioUrl: assetUrl(req.bookId, relative),
      mimeType: result.mimeType,
      model: result.model,
      voice: result.voice,
      cached: false,
      fallbackToSystem: false,
    };
  } catch (error) {
    const friendly = isCloudTerminalError(error) ? formatCloudError(error) : null;
    return {
      ok: false,
      audioUrl: null,
      mimeType: null,
      model: null,
      voice,
      cached: false,
      fallbackToSystem: true,
      message: friendly ? friendly.message : error instanceof Error ? error.message : String(error),
      ...(errorDiagnosticDetail(error) ? { detail: errorDiagnosticDetail(error) } : {}),
    };
  }
}

export async function previewGeminiVoice(
  api: ApiConfig,
  options: {
    language: BookLanguage;
    voice?: string;
    tone?: TtsTone;
    customDirection?: string;
    speed?: TtsSpeed;
    signal?: AbortSignal;
    cloud?: CloudGenerateBridge | null;
  },
): Promise<TtsPreviewResult> {
  const voice = (options.voice ?? api.ttsVoice ?? DEFAULT_TTS_VOICE).trim() || DEFAULT_TTS_VOICE;
  try {
    const result = await synthesizeGeminiSpeech(api, {
      text: previewSampleText(options.language),
      language: options.language,
      voice,
      tone: options.tone ?? api.ttsTone ?? DEFAULT_TTS_TONE,
      customDirection: options.customDirection ?? api.ttsCustomDirection ?? '',
      speed: options.speed ?? api.ttsSpeed ?? DEFAULT_TTS_SPEED,
      signal: options.signal,
      cloud: options.cloud,
    });
    const audioDataUrl = `data:${result.mimeType};base64,${result.buffer.toString('base64')}`;
    return {
      ok: true,
      audioDataUrl,
      mimeType: result.mimeType,
      model: result.model,
      voice: result.voice,
      message: `Playing ${result.voice} via ${result.model}.`,
    };
  } catch (error) {
    const friendly = isCloudTerminalError(error) ? formatCloudError(error) : null;
    return {
      ok: false,
      audioDataUrl: null,
      mimeType: null,
      model: null,
      voice,
      message: friendly ? friendly.message : error instanceof Error ? error.message : String(error),
      ...(errorDiagnosticDetail(error) ? { detail: errorDiagnosticDetail(error) } : {}),
    };
  }
}
