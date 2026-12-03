import { ASPECT_DIMENSIONS, sizeForAspect } from '../../shared/limits';
import type { ApiConfig, ImageAspect } from '../../shared/types';
import type { CloudGenerateResult } from '../cloud/cloudClient';
import { HttpError, httpBuffer, httpJson } from './http';
import { createCoverThumbnail, downscaleImageForPdf, loadNativeImage, type NativeImage, type NativeImageModule } from './imageCodec';
import { parseCloudBase64, type CloudGenerateBridge } from './textClient';

export { ASPECT_DIMENSIONS, createCoverThumbnail, downscaleImageForPdf, sizeForAspect, type NativeImage, type NativeImageModule };

export type ImageTransportName = 'openai' | 'dashscope-multimodal' | 'dashscope-text2image' | 'cloud';

export interface GeneratedImage {
  buffer: Buffer;
  ext: 'png' | 'jpg' | 'webp';
  model: string;
  transport: ImageTransportName;
}

export const DEFAULT_NEGATIVE_PROMPT =
  'text, letters, words, Arabic script, English text, numbers, signs, labels, writing, typography, watermark, signature, speech bubbles, captions, borders, frames, immodest clothing, prophets, religious figures';

export interface ImageCallOptions {
  signal?: AbortSignal;
  size?: string;
  aspect?: ImageAspect;
  negativePrompt?: string;
  /** When activated, cover/page images go through the cloud proxy instead of a local provider key. */
  cloud?: CloudGenerateBridge | null;
  cloudTask?: 'cover' | 'page_image' | 'spot_image';
  bookId?: string;
  /** Illustration retry, so the server can apply the regeneration entitlement. */
  regenerate?: boolean;
  idempotencyKey?: string;
}

export function imageApiKey(api: ApiConfig): string {
  return api.imageApiKey || api.apiKey;
}

const PIXEL_SIZES: Record<string, string> = { '1K': '1024x1024', '2K': '2048x2048', '4K': '4096x4096' };

/** DashScope tiers ("1K") and W*H sizes -> OpenAI-compatible WxH pixels. */
export function pixelSize(size: string): string {
  const trimmed = size.trim();
  const tier = PIXEL_SIZES[trimmed.toUpperCase()];
  if (tier) return tier;
  if (/^\d+\*\d+$/.test(trimmed)) return trimmed.replace('*', 'x');
  return trimmed;
}

/** Normalizes WxH -> W*H for DashScope native endpoints while preserving tiers like "1K". */
export function dashscopeSize(size: string): string {
  const trimmed = size.trim();
  if (/^\d+[xX]\d+$/.test(trimmed)) return trimmed.replace(/[xX]/, '*');
  return trimmed;
}

/** Safe fallback enum sizes for OpenAI-compatible image models that reject arbitrary WxH dimensions. */
export function fallbackOpenAiSize(size: string): string {
  const match = /^(\d+)[xX*](\d+)$/.exec(size.trim());
  if (!match) return '1024x1024';
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (w === h) return '1024x1024';
  if (w < h) return size === '1024x1792' ? '1024x1024' : '1024x1792';
  return size === '1792x1024' ? '1024x1024' : '1792x1024';
}

function isSizeRejection(error: unknown): boolean {
  if (error instanceof HttpError && error.status === 400) {
    return /size|dimension|resolution|invalidparameter/i.test(`${error.message} ${error.body}`);
  }
  if (error instanceof Error) {
    return /size|dimension|resolution|invalidparameter/i.test(error.message);
  }
  return false;
}

function resolvedSize(options: ImageCallOptions, fallback: string): string {
  if (options.size) return options.size;
  if (options.aspect) return sizeForAspect(options.aspect, 'dashscope');
  return fallback;
}

/** 2K PNGs make a 4-page PDF ~36 MB; a quality-88 JPEG keeps the whole book in a few MB. */
export function compressImage(image: GeneratedImage, codec: NativeImageModule | null = loadNativeImage()): GeneratedImage {
  if (image.ext === 'jpg') return image;
  if (!codec) return image;
  try {
    const decoded = codec.createFromBuffer(image.buffer);
    if (decoded.isEmpty()) return image;
    const jpeg = decoded.toJPEG(88);
    if (jpeg.length === 0 || jpeg.length >= image.buffer.length) return image;
    return { ...image, buffer: jpeg, ext: 'jpg' };
  } catch {
    return image;
  }
}

export function imageBaseUrl(api: ApiConfig): string {
  return (api.imageBaseUrl || api.baseUrl).replace(/\/+$/, '');
}

/** compatible-mode/v1 -> native DashScope root, so both API families work from one setting. */
export function dashscopeRoot(baseUrl: string): string {
  return baseUrl
    .replace(/\/+$/, '')
    .replace(/\/compatible-mode\/v1$/, '')
    .replace(/\/v1$/, '');
}

/** A custom image endpoint that is not Alibaba's own is assumed to be OpenAI-compatible. */
export function hasCustomImageEndpoint(api: ApiConfig): boolean {
  if (!api.imageBaseUrl) return false;
  return !/(dashscope|maas\.aliyuncs|aliyuncs\.com)/i.test(api.imageBaseUrl);
}

/**
 * Alibaba's wan2.7-image*, wan2.7-image and qwen-image-3.0-pro all answer on the synchronous
 * multimodal-generation endpoint, so that is tried first. OpenAI /images/generations is only
 * a secondary path for a custom non-DashScope endpoint.
 */
export function transportOrder(api: ApiConfig, model: string): Exclude<ImageTransportName, 'cloud'>[] {
  const order: Exclude<ImageTransportName, 'cloud'>[] = ['dashscope-multimodal'];
  if (hasCustomImageEndpoint(api)) order.unshift('openai');
  if (/^wan/i.test(model)) order.push('dashscope-text2image');
  if (!hasCustomImageEndpoint(api)) order.push('openai');
  return order;
}

function extFromUrl(url: string): 'png' | 'jpg' | 'webp' {
  const clean = url.split('?')[0].toLowerCase();
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'jpg';
  if (clean.endsWith('.webp')) return 'webp';
  return 'png';
}

function extFromBase64(data: Buffer): 'png' | 'jpg' | 'webp' {
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8) return 'jpg';
  if (data.length > 12 && data.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return 'png';
}

interface OpenAiImageResponse {
  data?: { b64_json?: string; url?: string }[];
  error?: { message?: string };
}

async function requestOpenAi(
  api: ApiConfig,
  model: string,
  prompt: string,
  size: string,
  signal?: AbortSignal,
): Promise<GeneratedImage> {
  const data = await httpJson<OpenAiImageResponse>(
    `${imageBaseUrl(api)}/images/generations`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${imageApiKey(api)}`,
      },
      body: JSON.stringify({ model, prompt, n: 1, size, response_format: 'b64_json' }),
    },
    { timeoutMs: api.timeoutMs, signal },
  );
  if (data.error?.message) throw new Error(data.error.message);
  const first = data.data?.[0];
  if (first?.b64_json) {
    const buffer = Buffer.from(first.b64_json, 'base64');
    return { buffer, ext: extFromBase64(buffer), model, transport: 'openai' };
  }
  if (first?.url) {
    const buffer = await httpBuffer(first.url, { timeoutMs: api.timeoutMs, signal });
    return { buffer, ext: extFromUrl(first.url), model, transport: 'openai' };
  }
  throw new Error('The image endpoint returned no image.');
}

async function viaOpenAi(
  api: ApiConfig,
  model: string,
  prompt: string,
  options: ImageCallOptions,
): Promise<GeneratedImage> {
  const initialSize = pixelSize(resolvedSize(options, '1K'));
  try {
    return await requestOpenAi(api, model, prompt, initialSize, options.signal);
  } catch (error) {
    if (options.signal?.aborted || !isSizeRejection(error)) throw error;
    const fallback = fallbackOpenAiSize(initialSize);
    if (fallback === initialSize) throw error;
    try {
      return await requestOpenAi(api, model, prompt, fallback, options.signal);
    } catch (secondError) {
      if (options.signal?.aborted || !isSizeRejection(secondError) || fallback === '1024x1024') throw secondError;
      return await requestOpenAi(api, model, prompt, '1024x1024', options.signal);
    }
  }
}

interface MultimodalResponse {
  output?: {
    choices?: { message?: { content?: { image?: string; text?: string }[] } }[];
    results?: { url?: string }[];
  };
  code?: string;
  message?: string;
}

async function requestDashscopeMultimodal(
  api: ApiConfig,
  model: string,
  prompt: string,
  size: string,
  negativePrompt: string,
  signal?: AbortSignal,
): Promise<GeneratedImage> {
  const data = await httpJson<MultimodalResponse>(
    `${dashscopeRoot(imageBaseUrl(api))}/api/v1/services/aigc/multimodal-generation/generation`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${imageApiKey(api)}`,
      },
      body: JSON.stringify({
        model,
        input: { messages: [{ role: 'user', content: [{ text: prompt }] }] },
        parameters: { size, n: 1, watermark: false, negative_prompt: negativePrompt },
      }),
    },
    { timeoutMs: api.timeoutMs, signal, retries: 1 },
  );
  if (data.code) throw new Error(`${data.code}: ${data.message ?? 'image generation failed'}`);
  const url =
    data.output?.choices?.[0]?.message?.content?.find((c) => typeof c.image === 'string')?.image ??
    data.output?.results?.[0]?.url;
  if (!url) throw new Error('DashScope returned no image URL.');
  const buffer = await httpBuffer(url, { timeoutMs: api.timeoutMs, signal });
  return { buffer, ext: extFromUrl(url), model, transport: 'dashscope-multimodal' };
}

async function viaDashscopeMultimodal(
  api: ApiConfig,
  model: string,
  prompt: string,
  options: ImageCallOptions,
): Promise<GeneratedImage> {
  const initialSize = dashscopeSize(resolvedSize(options, '1K'));
  const negativePrompt = options.negativePrompt ?? DEFAULT_NEGATIVE_PROMPT;
  try {
    return await requestDashscopeMultimodal(api, model, prompt, initialSize, negativePrompt, options.signal);
  } catch (error) {
    if (options.signal?.aborted || !isSizeRejection(error) || initialSize === '1K') throw error;
    return await requestDashscopeMultimodal(api, model, prompt, '1K', negativePrompt, options.signal);
  }
}

interface TaskCreateResponse {
  output?: { task_id?: string; task_status?: string };
  code?: string;
  message?: string;
}

interface TaskPollResponse {
  output?: {
    task_status?: string;
    results?: { url?: string; message?: string }[];
    message?: string;
  };
}

async function viaDashscopeText2Image(
  api: ApiConfig,
  model: string,
  prompt: string,
  options: ImageCallOptions,
): Promise<GeneratedImage> {
  const root = dashscopeRoot(imageBaseUrl(api));
  const size = pixelSize(resolvedSize(options, '1K')).replace('x', '*');
  const created = await httpJson<TaskCreateResponse>(
    `${root}/api/v1/services/aigc/text2image/image-synthesis`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${imageApiKey(api)}`,
        'X-DashScope-Async': 'enable',
      },
      body: JSON.stringify({
        model,
        input: { prompt },
        parameters: {
          size,
          n: 1,
          prompt_extend: true,
          watermark: false,
          negative_prompt: options.negativePrompt ?? DEFAULT_NEGATIVE_PROMPT,
        },
      }),
    },
    { timeoutMs: api.timeoutMs, signal: options.signal, retries: 1 },
  );
  if (created.code) throw new Error(`${created.code}: ${created.message ?? 'image task failed'}`);
  const taskId = created.output?.task_id;
  if (!taskId) throw new Error('DashScope did not return an image task id.');

  const deadline = Date.now() + api.timeoutMs;
  for (;;) {
    if (options.signal?.aborted) throw new HttpError('Image generation cancelled.', 0, '');
    if (Date.now() > deadline) throw new HttpError('Image task timed out.', 0, '');
    await delay(2000, options.signal);
    const poll = await httpJson<TaskPollResponse>(
      `${root}/api/v1/tasks/${taskId}`,
      { method: 'GET', headers: { authorization: `Bearer ${imageApiKey(api)}` } },
      { timeoutMs: Math.min(api.timeoutMs, 30000), signal: options.signal },
    );
    const status = poll.output?.task_status;
    if (status === 'SUCCEEDED') {
      const url = poll.output?.results?.find((r) => typeof r.url === 'string')?.url;
      if (!url) throw new Error('DashScope image task finished without an image.');
      const buffer = await httpBuffer(url, { timeoutMs: api.timeoutMs, signal: options.signal });
      return { buffer, ext: extFromUrl(url), model, transport: 'dashscope-text2image' };
    }
    if (status === 'FAILED' || status === 'CANCELED' || status === 'UNKNOWN') {
      throw new Error(poll.output?.message ?? `Image task ${status ?? 'failed'}.`);
    }
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HttpError('Image generation cancelled.', 0, ''));
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const RUNNERS: Record<
  Exclude<ImageTransportName, 'cloud'>,
  (api: ApiConfig, model: string, prompt: string, options: ImageCallOptions) => Promise<GeneratedImage>
> = {
  openai: viaOpenAi,
  'dashscope-multimodal': viaDashscopeMultimodal,
  'dashscope-text2image': viaDashscopeText2Image,
};

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

async function cloudImageBuffer(
  result: CloudGenerateResult,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ buffer: Buffer; ext: 'png' | 'jpg' | 'webp' }> {
  const record = result as Record<string, unknown>;
  const data = Array.isArray(record.data) ? (record.data[0] as Record<string, unknown> | undefined) : undefined;
  const output = record.output as MultimodalResponse['output'];
  const inline = firstString(record.b64_json, record.imageBase64, record.b64, data?.b64_json, record.image);
  if (inline && !/^https?:\/\//i.test(inline)) {
    const buffer = Buffer.from(parseCloudBase64(inline).base64, 'base64');
    if (buffer.byteLength === 0) throw new Error('The cloud image endpoint returned empty image data.');
    return { buffer, ext: extFromBase64(buffer) };
  }
  const url = firstString(
    record.url,
    record.imageUrl,
    data?.url,
    data?.imageUrl,
    inline,
    output?.choices?.[0]?.message?.content?.find((c) => typeof c.image === 'string')?.image,
    output?.results?.[0]?.url,
  );
  if (url) {
    const buffer = await httpBuffer(url, { timeoutMs, signal });
    return { buffer, ext: extFromBase64(buffer) };
  }
  throw new Error('The cloud image endpoint returned no image.');
}

async function generateImageViaCloud(
  cloud: CloudGenerateBridge,
  api: ApiConfig,
  model: string,
  prompt: string,
  options: ImageCallOptions,
): Promise<GeneratedImage> {
  const result = await cloud.generate({
    task: options.cloudTask ?? 'page_image',
    ...(options.bookId ? { bookId: options.bookId } : {}),
    prompt,
    negativePrompt: options.negativePrompt ?? DEFAULT_NEGATIVE_PROMPT,
    size: resolvedSize(options, '1K'),
    ...(options.regenerate ? { regenerate: true } : {}),
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
  });
  const image = await cloudImageBuffer(result, api.timeoutMs, options.signal);
  const resolvedModel = firstString(result.model) ?? model;
  return compressImage({ buffer: image.buffer, ext: image.ext, model: resolvedModel, transport: 'cloud' });
}

/** Tries the OpenAI-compatible endpoint, then the DashScope native APIs, before giving up. */
export async function generateImage(
  api: ApiConfig,
  model: string,
  prompt: string,
  options: ImageCallOptions = {},
): Promise<GeneratedImage> {
  if (options.cloud?.isActivated()) {
    return generateImageViaCloud(options.cloud, api, model, prompt, options);
  }
  if (!imageApiKey(api)) throw new Error('No image API key is configured.');
  const failures: string[] = [];
  for (const transport of transportOrder(api, model)) {
    try {
      return compressImage(await RUNNERS[transport](api, model, prompt, options));
    } catch (error) {
      if (options.signal?.aborted) throw error;
      failures.push(`${transport}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error(`Image generation failed — ${failures.join('; ')}`);
}