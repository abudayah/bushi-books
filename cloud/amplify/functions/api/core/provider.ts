import { redactText } from './crypto';
import type { AiTaskType, ModelRoutingConfig } from './types';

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
}

export interface ProviderClient {
  execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig): Promise<ProviderGenerateResult>;
}

const ALIBABA_TTS_VOICES = ['Cherry', 'Serena', 'Ethan', 'Chelsie'] as const;
const MAX_AUDIO_DATA_URL_LENGTH = 14 * 1024 * 1024;

function sanitizeTtsVoice(voice?: string): string {
  if (!voice) return 'Cherry';
  const normalized = voice.trim().toLowerCase();
  return ALIBABA_TTS_VOICES.find((v) => v.toLowerCase() === normalized) ?? 'Cherry';
}

export function resolveModelForTask(task: AiTaskType, routing: ModelRoutingConfig): string {
  const map: Record<AiTaskType, string> = {
    outline: routing.outlineModel,
    story: routing.storyModel,
    cover: routing.coverModel,
    page_image: routing.pageImageModel,
    tts: routing.ttsModel,
    stt: routing.sttModel,
    skill_compile: routing.skillCompileModel,
    explain: routing.skillCompileModel,
    safety: routing.outlineModel,
  };
  const chosen = map[task];
  if (!routing.allowedModels.includes(chosen)) {
    throw new Error(`Model "${chosen}" is not in the server allowlist.`);
  }
  return chosen;
}

function dashscopeRoot(baseUrl: string): string {
  return baseUrl
    .replace(/\/+$/, '')
    .replace(/\/compatible-mode\/v1$/, '')
    .replace(/\/v1$/, '');
}

export class AlibabaProviderClient implements ProviderClient {
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig): Promise<ProviderGenerateResult> {
    if (!this.apiKey) {
      throw new Error('Server provider key is not configured.');
    }
    const model = resolveModelForTask(req.task, routing);

    if (req.task === 'outline' || req.task === 'story' || req.task === 'skill_compile' || req.task === 'explain' || req.task === 'safety') {
      return this.callChat(model, req, routing.alibabaBaseUrl);
    }
    if (req.task === 'cover' || req.task === 'page_image') {
      return this.callImage(model, req, routing.alibabaBaseUrl);
    }
    if (req.task === 'tts') {
      return this.callTts(model, req, routing.alibabaBaseUrl);
    }
    if (req.task === 'stt') {
      return this.callStt(model, req, routing.alibabaBaseUrl);
    }
    throw new Error(`Unsupported AI task: ${req.task}`);
  }

  private async callChat(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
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
        authorization: `Bearer ${this.apiKey}`,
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
      throw new Error(redactText(data.error?.message || `Upstream chat error (${res.status})`));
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
  ): Promise<ProviderGenerateResult> {
    const root = dashscopeRoot(baseUrl);
    const endpoint = `${root}/api/v1/services/aigc/multimodal-generation/generation`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey}`,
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
      throw new Error(redactText(data.message || `Upstream image error (${res.status})`));
    }

    const imageUrl = data.output?.choices?.[0]?.message?.content?.find((c) => c.image)?.image;
    if (!imageUrl) {
      throw new Error('Upstream image response did not contain an image URL.');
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
  ): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/audio/speech`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey}`,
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
      throw new Error(redactText(errText || `Upstream TTS error (${res.status})`));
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
  ): Promise<ProviderGenerateResult> {
    const audioData = req.audioData ?? '';
    if (!audioData.startsWith('data:audio/') || audioData.length > MAX_AUDIO_DATA_URL_LENGTH) {
      throw new Error('A supported microphone recording is required.');
    }
    const format = audioData.includes('audio/webm') ? 'webm' : audioData.includes('audio/ogg') ? 'ogg' : 'mp4';
    const language = req.language === 'ar' ? 'ar' : 'en';
    const root = dashscopeRoot(baseUrl);
    const endpoint = `${root}/api/v1/services/aigc/multimodal-generation/generation`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey}`,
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
      throw new Error(redactText(data.message || `Upstream transcription error (${res.status})`));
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
