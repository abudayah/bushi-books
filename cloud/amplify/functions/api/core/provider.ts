import { redactText } from './crypto';
import type { AiProvider, AiTaskType, ModelRoutingConfig } from './types';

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

export class GeminiProviderClient implements ProviderClient {
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig): Promise<ProviderGenerateResult> {
    if (!this.apiKey) throw new Error('Server Gemini provider key is not configured.');
    const model = resolveModelForTask(req.task, routing);
    const provider = providerForTask(req.task, routing);
    if (provider !== 'gemini') throw new Error(`Task "${req.task}" is configured for ${provider}, not Gemini.`);

    if (req.task === 'outline' || req.task === 'story' || req.task === 'skill_compile' || req.task === 'explain' || req.task === 'safety') {
      return this.callChat(model, req, routing.geminiBaseUrl);
    }
    if (req.task === 'tts') return this.callTts(model, req, routing.geminiBaseUrl);
    if (req.task === 'stt') return this.callStt(model, req, routing.geminiBaseUrl);
    throw new Error(`Gemini does not support AI task: ${req.task}`);
  }

  private async callChat(model: string, req: ProviderGenerateRequest, baseUrl: string): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const messages = req.messages ?? [];
    const systemParts = messages.filter((m) => m.role === 'system' && m.content.trim()).map((m) => ({ text: m.content }));
    const contents = messages.filter((m) => m.role !== 'system').map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const generationConfig: Record<string, unknown> = {
      temperature: req.temperature ?? 0.8,
      maxOutputTokens: Math.min(16384, req.maxTokens ?? 4096),
      ...(req.jsonMode ? { responseMimeType: 'application/json' } : {}),
    };
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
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
      throw new Error(redactText(data.error?.message || `Gemini chat error (${res.status})`));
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

  private async callTts(model: string, req: ProviderGenerateRequest, baseUrl: string): Promise<ProviderGenerateResult> {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: req.text ?? '' }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: req.voice || 'Sulafat' } } },
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } }[] } }[];
      error?: { message?: string };
    };
    if (!res.ok || data.error?.message) {
      throw new Error(redactText(data.error?.message || `Gemini TTS error (${res.status})`));
    }
    const part = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data || p.inline_data?.data);
    const inline = part?.inlineData ?? part?.inline_data;
    if (!inline?.data) throw new Error('Gemini TTS returned no audio.');
    return { model, inputTokens: 0, outputTokens: 0, cachedTokens: 0, audioBase64: inline.data, mimeType: (inline as { mimeType?: string; mime_type?: string }).mimeType ?? (inline as { mime_type?: string }).mime_type };
  }

  private async callStt(model: string, req: ProviderGenerateRequest, baseUrl: string): Promise<ProviderGenerateResult> {
    const audioData = req.audioData ?? '';
    if (!audioData.startsWith('data:audio/') || audioData.length > MAX_AUDIO_DATA_URL_LENGTH) {
      throw new Error('A supported microphone recording is required.');
    }
    const match = /^data:(audio\/(?:webm|ogg|mp4)(?:;codecs=[a-z0-9.-]+)?);base64,([a-z0-9+/]+={0,2})$/i.exec(audioData);
    if (!match) throw new Error('This microphone recording format is not supported.');
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
    const prompt = req.language === 'ar'
      ? 'Transcribe this child’s spoken story idea accurately in Arabic. Return ONLY the clean spoken transcript as plain text with no labels or commentary.'
      : 'Transcribe this child’s spoken story idea accurately in English, preserving Arabic names or words naturally if spoken. Return ONLY the clean spoken transcript as plain text with no labels or commentary.';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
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
      throw new Error(redactText(data.error?.message || `Gemini STT error (${res.status})`));
    }
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join(' ')
      .replace(/^["'“”«»]+|["'“”«»]+$/g, '')
      .trim()
      .slice(0, 400);
    if (!text) throw new Error('I couldn’t hear any words. Please try again or type your idea.');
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

  async execute(req: ProviderGenerateRequest, routing: ModelRoutingConfig): Promise<ProviderGenerateResult> {
    return (providerForTask(req.task, routing) === 'gemini' ? this.gemini : this.alibaba).execute(req, routing);
  }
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
