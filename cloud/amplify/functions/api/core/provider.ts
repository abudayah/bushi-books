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

export class HybridProviderClient implements ProviderClient {
  private readonly alibabaApiKey: string;
  private readonly geminiApiKey: string;

  constructor(alibabaApiKey: string, geminiApiKey: string) {
    this.alibabaApiKey = alibabaApiKey;
    this.geminiApiKey = geminiApiKey;
  }

  async execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig): Promise<ProviderGenerateResult> {
    const model = resolveModelForTask(req.task, routing);
    const useAlibaba = req.task === 'cover' || req.task === 'page_image';
    const apiKey = useAlibaba ? this.alibabaApiKey : this.geminiApiKey;
    if (!apiKey) {
      throw new Error(useAlibaba ? 'Alibaba provider key is not configured.' : 'Google Gemini provider key is not configured.');
    }

    if (req.task === 'outline' || req.task === 'story' || req.task === 'skill_compile' || req.task === 'explain' || req.task === 'safety') {
      return this.callGeminiChat(model, req, routing.geminiBaseUrl);
    }
    if (req.task === 'cover' || req.task === 'page_image') {
      return this.callImage(model, req, routing.alibabaBaseUrl);
    }
    if (req.task === 'tts') {
      return this.callGeminiTts(model, req, routing.geminiBaseUrl);
    }
    if (req.task === 'stt') {
      return this.callGeminiStt(model, req, routing.geminiBaseUrl);
    }
    throw new Error(`Unsupported AI task: ${req.task}`);
  }

  private async callGeminiChat(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
  ): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const systemParts = (req.messages ?? [])
      .filter((m) => m.role === 'system' && m.content.trim())
      .map((m) => ({ text: m.content }));
    const contents = (req.messages ?? [])
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
    const generationConfig: Record<string, unknown> = {
      temperature: req.temperature ?? 0.75,
      maxOutputTokens: Math.min(16384, req.maxTokens ?? 4096),
      ...(req.jsonMode ? { responseMimeType: 'application/json' } : {}),
    };
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': this.geminiApiKey,
      },
      body: JSON.stringify({
        ...(systemParts.length > 0 ? { systemInstruction: { parts: systemParts } } : {}),
        contents,
        generationConfig,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      responseId?: string;
      candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        cachedContentTokenCount?: number;
        thoughtsTokenCount?: number;
      };
      error?: { message?: string };
    };
    if (!res.ok) {
      throw new Error(redactText(data.error?.message || `Gemini chat error (${res.status})`));
    }
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join('');
    if (!text.trim()) throw new Error(`${model} returned an empty answer.`);
    return {
      model,
      providerRequestId: data.responseId,
      inputTokens: Math.max(0, Number(data.usageMetadata?.promptTokenCount ?? 0)),
      outputTokens: Math.max(0, Number(data.usageMetadata?.candidatesTokenCount ?? 0)),
      cachedTokens: Math.max(0, Number(data.usageMetadata?.cachedContentTokenCount ?? 0)),
      text,
    };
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
        authorization: `Bearer ${this.alibabaApiKey}`,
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
        authorization: `Bearer ${this.alibabaApiKey}`,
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

  private async callGeminiTts(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
  ): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': this.geminiApiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: req.text ?? '' }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: req.voice ?? 'Sulafat' },
            },
          },
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      responseId?: string;
      candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }[] } }[];
      error?: { message?: string };
    };
    if (!res.ok) throw new Error(redactText(data.error?.message || `Gemini TTS error (${res.status})`));
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const audio = parts.find((part) => part.inlineData?.data || part.inline_data?.data);
    const base64 = audio?.inlineData?.data ?? audio?.inline_data?.data;
    const mimeType = audio?.inlineData?.mimeType ?? audio?.inline_data?.mime_type ?? 'audio/pcm;rate=24000';
    if (!base64) throw new Error(`${model} returned no audio.`);
    return {
      model,
      providerRequestId: data.responseId,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      audioBase64: base64,
      mimeType,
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
        authorization: `Bearer ${this.alibabaApiKey}`,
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

  /** "Tell Bushi" transcription via Gemini multimodal generateContent. */
  private async callGeminiStt(
    model: string,
    req: ProviderGenerateRequest,
    baseUrl: string,
  ): Promise<ProviderGenerateResult> {
    const audioData = req.audioData ?? '';
    if (!audioData.startsWith('data:audio/') || audioData.length > MAX_AUDIO_DATA_URL_LENGTH) {
      throw new Error('A supported microphone recording is required.');
    }
    const comma = audioData.indexOf(',');
    if (comma < 0) throw new Error('Invalid microphone recording.');
    const mimeType = audioData.slice(5, comma).split(';')[0] || 'audio/webm';
    const data = audioData.slice(comma + 1);
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': this.geminiApiKey,
      },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [
            { inlineData: { mimeType, data } },
            { text: req.language === 'ar' ? 'Transcribe this recording in Arabic. Return only the spoken words.' : 'Transcribe this recording in English. Return only the spoken words.' },
          ],
        }],
      }),
    });
    const payload = (await res.json().catch(() => ({}))) as {
      responseId?: string;
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; cachedContentTokenCount?: number };
      error?: { message?: string };
    };
    if (!res.ok) throw new Error(redactText(payload.error?.message || `Gemini transcription error (${res.status})`));
    const text = (payload.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join(' ').trim().slice(0, 400);
    if (!text) throw new Error(`${model} returned no transcription.`);
    return {
      model,
      providerRequestId: payload.responseId,
      inputTokens: Math.max(0, Number(payload.usageMetadata?.promptTokenCount ?? 0)),
      outputTokens: Math.max(0, Number(payload.usageMetadata?.candidatesTokenCount ?? 0)),
      cachedTokens: Math.max(0, Number(payload.usageMetadata?.cachedContentTokenCount ?? 0)),
      text,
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
        authorization: `Bearer ${this.alibabaApiKey}`,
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
