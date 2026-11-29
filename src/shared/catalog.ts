import type { ModelEntry, RoutingConfig, TtsSpeed, TtsTone, TtsVoice } from './types';

/** Singapore answers reliably from outside China; cn-beijing times out internationally. */
export const DEFAULT_BASE_URL = 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1';

/** Google AI Studio Gemini endpoints (Storyteller, Voice-to-Text & Expressive TTS). */
export const GEMINI_NATIVE_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
export const GEMINI_PRO_MODEL = 'gemini-2.5-pro';
export const GEMINI_FLASH_MODEL = 'gemini-2.5-flash';

export const GEMINI_TTS_PRIMARY_MODEL = 'gemini-3.8-flash-tts';
export const GEMINI_TTS_FALLBACK_MODEL = 'gemini-2.5-flash-preview-tts';
export const GEMINI_TTS_MODELS = [GEMINI_TTS_PRIMARY_MODEL, GEMINI_TTS_FALLBACK_MODEL] as const;

export const DEFAULT_GEMINI_STORY_MODEL = 'auto';
export const DEFAULT_TTS_VOICE: TtsVoice = 'Sulafat';
export const DEFAULT_TTS_TONE: TtsTone = 'warm-playful';
export const DEFAULT_TTS_SPEED: TtsSpeed = 'normal';

export interface GeminiStoryModelPreset {
  id: string;
  label: string;
}

export const GEMINI_STORY_MODEL_PRESETS: GeminiStoryModelPreset[] = [
  { id: 'auto', label: 'Auto (Recommended)' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
];

export interface TtsVoicePreset {
  id: TtsVoice;
  label: string;
  description: string;
}

export const GEMINI_TTS_VOICES: TtsVoicePreset[] = [
  { id: 'Sulafat', label: 'Sulafat', description: 'Warm Storyteller' },
  { id: 'Aoede', label: 'Aoede', description: 'Gentle & Melodic' },
  { id: 'Puck', label: 'Puck', description: 'Cheerful & Playful' },
  { id: 'Orus', label: 'Orus', description: 'Warm Classic Dad' },
  { id: 'Kore', label: 'Kore', description: 'Clear & Calm' },
  { id: 'Zephyr', label: 'Zephyr', description: 'Bright & Friendly' },
];

/** Filters discovered Gemini model IDs down to compatible text storytelling models. */
export function filterCompatibleGeminiStoryModels(models: string[]): string[] {
  const excluded = /(?:embedding|tts|imagen|veo|aqa|robotics|computer-use|native-audio|audio|live|lyria|bisheng|learnlm|vision)/i;
  return [...new Set(models.map((m) => m.replace(/^models\//, '').trim()))]
    .filter((id) => /^gemini-/i.test(id) && !excluded.test(id))
    .sort();
}

export const GEMINI_MODEL_CATALOG: ModelEntry[] = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', kind: 'text', enabled: true },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', kind: 'text', enabled: true },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', kind: 'text', enabled: true },
  { id: GEMINI_PRO_MODEL, label: 'Gemini 2.5 Pro', kind: 'text', enabled: true },
  { id: GEMINI_FLASH_MODEL, label: 'Gemini 2.5 Flash', kind: 'text', enabled: true },
  { id: GEMINI_TTS_PRIMARY_MODEL, label: 'Gemini 3.8 Flash TTS', kind: 'audio', enabled: true },
  { id: GEMINI_TTS_FALLBACK_MODEL, label: 'Gemini 2.5 Flash Preview TTS', kind: 'audio', enabled: true },
];

export interface RegionPreset {
  id: string;
  label: string;
  baseUrl: string;
}

export const REGION_PRESETS: RegionPreset[] = [
  { id: 'sg', label: 'Singapore (Intl)', baseUrl: DEFAULT_BASE_URL },
  {
    id: 'us',
    label: 'US East',
    baseUrl: 'https://token-plan.us-east-1.maas.aliyuncs.com/compatible-mode/v1',
  },
  {
    id: 'cn',
    label: 'Beijing (CN)',
    baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
  },
  {
    id: 'eu',
    label: 'Frankfurt (EU)',
    baseUrl: 'https://token-plan.eu-central-1.maas.aliyuncs.com/compatible-mode/v1',
  },
];

/**
 * Code-owned policy: the catalog, routing, steering commands and MCP servers ship with the app
 * and are updated through GitHub releases, not through Dad's settings screen.
 */
export const MODEL_CATALOG: ModelEntry[] = [
  { id: 'qwen4-max', label: 'Qwen4 Max', kind: 'text', enabled: true },
  { id: 'qwen3.8-max', label: 'Qwen3.8 Max', kind: 'text', enabled: true },
  { id: 'qwen3.8-flash', label: 'Qwen3.8 Flash', kind: 'text', enabled: true },
  { id: 'qwen3.7-plus', label: 'Qwen3.7 Plus', kind: 'text', enabled: true },
  { id: 'qwen3.7-max', label: 'Qwen3.7 Max', kind: 'text', enabled: true },
  { id: 'qwen3.6-flash', label: 'Qwen3.6 Flash', kind: 'text', enabled: true },
  { id: 'auto', label: 'Auto (Alibaba picks)', kind: 'text', enabled: true },
  { id: 'deepseek-v4.1-flash-1017', label: 'DeepSeek V4.1 Flash 1017', kind: 'text', enabled: true },
  { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', kind: 'text', enabled: true },
  { id: 'deepseek-v4-pro-0813', label: 'DeepSeek V4 Pro 0813', kind: 'text', enabled: true },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', kind: 'text', enabled: true },
  { id: 'deepseek-v4-flash-0731', label: 'DeepSeek V4 Flash 0731', kind: 'text', enabled: true },
  { id: 'glm-5.3', label: 'GLM 5.3', kind: 'text', enabled: true },
  { id: 'glm-5.2', label: 'GLM 5.2', kind: 'text', enabled: true },
  { id: 'qwen-image-3.0-pro', label: 'Qwen Image 3.0 Pro', kind: 'image', enabled: true },
  { id: 'wan2.7-image-pro', label: 'Wan 2.7 Image Pro', kind: 'image', enabled: true },
  { id: 'wan2.7-image', label: 'Wan 2.7 Image', kind: 'image', enabled: true },
  { id: 'qwen-audio-3.0-tts-plus', label: 'Qwen Audio 3.0 TTS Plus', kind: 'audio', enabled: true },
  { id: 'qwen-audio-3.0-asr-flash', label: 'Qwen Audio 3.0 ASR Flash', kind: 'audio', enabled: true },
  { id: 'qwen-audio-3.0-realtime-plus', label: 'Qwen Audio 3.0 Realtime Plus', kind: 'audio', enabled: true },
  { id: 'wan3.0-video', label: 'Wan 3.0 Video', kind: 'video', enabled: true },
  { id: 'happyhorse-1.1-r2v', label: 'HappyHorse 1.1 R2V', kind: 'video', enabled: true },
  { id: 'happyhorse-1.1-t2v', label: 'HappyHorse 1.1 T2V', kind: 'video', enabled: true },
  { id: 'happyhorse-1.1-i2v', label: 'HappyHorse 1.1 I2V', kind: 'video', enabled: true },
];

export const SMART_ROUTING: RoutingConfig = {
  outline: ['qwen3.8-flash', 'qwen4-max'],
  story: ['qwen4-max', 'qwen3.8-max', 'auto'],
  cover: ['wan2.7-image-pro', 'qwen-image-3.0-pro'],
  page: ['wan2.7-image', 'wan2.7-image-pro', 'qwen-image-3.0-pro'],
};

export const STEERING_COMMANDS = [
  {
    id: 'warm-ending',
    title: 'Always land a warm ending',
    text: 'Finish every book on a settled, grateful, cosy note so the child feels safe.',
    enabled: true,
  },
  {
    id: 'no-letters-in-art',
    title: 'No lettering inside illustrations',
    text: 'Illustration prompts must never ask for words, letters or speech-bubble text; the app renders all typography.',
    enabled: true,
  },
];

export const MCP_SERVERS = [
  { id: 'quran', name: 'Quran MCP', url: 'https://mcp.quran.ai', enabled: false },
  { id: 'tafsir', name: 'Tafsir MCP', url: 'https://mcp.tafsir.net/mcp', enabled: false },
];