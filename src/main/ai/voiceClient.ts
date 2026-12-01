import type { BookLanguage } from '../../shared/types';
import type { CloudGenerateBridge } from './textClient';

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

/**
 * "Tell Bushi" transcription is proxied: the provider key, model choice and quota all live
 * server-side, so no recording is ever sent straight from the device to a provider.
 */
export async function transcribeVoice(
  cloud: CloudGenerateBridge,
  audioData: string,
  language: BookLanguage,
): Promise<{ text: string }> {
  parseAudioDataUrl(audioData);
  const result = await cloud.generate({ task: 'stt', audioData, language });
  const text = typeof result.text === 'string' ? result.text.trim().slice(0, 400) : '';
  if (!text) throw new Error('I couldn’t hear any words. Please try again or type your idea.');
  return { text };
}