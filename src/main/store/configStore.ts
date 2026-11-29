import { join } from 'node:path';
import {
  DEFAULT_BASE_URL,
  DEFAULT_GEMINI_STORY_MODEL,
  DEFAULT_TTS_SPEED,
  DEFAULT_TTS_TONE,
  DEFAULT_TTS_VOICE,
} from '../../shared/catalog';
import { HARD_MAX_PAGES, MIN_PAGES } from '../../shared/limits';
import { normalizeTheme, normalizeUiLanguage } from '../../shared/themes';
import {
  TTS_SPEEDS,
  TTS_TONES,
  type ApiConfig,
  type AppConfig,
  type Limits,
  type SafeConfig,
  type TtsProvider,
  type TtsSpeed,
  type TtsTone,
} from '../../shared/types';
import type { ApiConfigPatch, AppPreferencesPatch, ConfigPatch } from '../../shared/ipc';
import { createDefaultPin } from '../security/pin';
import { readJson, writeJson } from './json';

export const CONFIG_VERSION = 2;

function trimUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed || fallback;
}

function normalizeGeminiStoryModel(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_GEMINI_STORY_MODEL;
  const trimmed = value.trim().replace(/^models\//, '');
  if (!trimmed || trimmed === 'auto') return DEFAULT_GEMINI_STORY_MODEL;
  return /^[a-zA-Z0-9._-]{2,80}$/.test(trimmed) ? trimmed : DEFAULT_GEMINI_STORY_MODEL;
}

function normalizeTtsProvider(value: unknown, hasGeminiKey: boolean): TtsProvider {
  if (value === 'gemini') return 'gemini';
  if (value === 'system') return 'system';
  return hasGeminiKey ? 'gemini' : 'system';
}

function normalizeTtsVoice(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_TTS_VOICE;
  const trimmed = value.trim();
  return /^[a-zA-Z][a-zA-Z0-9_-]{1,40}$/.test(trimmed) ? trimmed : DEFAULT_TTS_VOICE;
}

function normalizeTtsTone(value: unknown): TtsTone {
  return TTS_TONES.includes(value as TtsTone) ? (value as TtsTone) : DEFAULT_TTS_TONE;
}

function normalizeTtsSpeed(value: unknown): TtsSpeed {
  return TTS_SPEEDS.includes(value as TtsSpeed) ? (value as TtsSpeed) : DEFAULT_TTS_SPEED;
}

function normalizeTtsCustomDirection(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 240);
}

function normalizeApi(input: unknown): ApiConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<ApiConfig>;
  const timeout = Number(raw.timeoutMs);
  const geminiApiKey = typeof raw.geminiApiKey === 'string' ? raw.geminiApiKey.trim() : '';
  return {
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    baseUrl: trimUrl(raw.baseUrl, DEFAULT_BASE_URL),
    imageApiKey: typeof raw.imageApiKey === 'string' ? raw.imageApiKey.trim() : '',
    imageBaseUrl: typeof raw.imageBaseUrl === 'string' ? raw.imageBaseUrl.trim().replace(/\/+$/, '') : '',
    timeoutMs: Number.isFinite(timeout) ? Math.min(600000, Math.max(10000, Math.round(timeout))) : 180000,
    storyProvider: raw.storyProvider === 'gemini' ? 'gemini' : 'alibaba',
    geminiApiKey,
    geminiStoryModel: normalizeGeminiStoryModel(raw.geminiStoryModel),
    ttsProvider: normalizeTtsProvider(raw.ttsProvider, geminiApiKey.length > 0),
    ttsVoice: normalizeTtsVoice(raw.ttsVoice),
    ttsTone: normalizeTtsTone(raw.ttsTone),
    ttsCustomDirection: normalizeTtsCustomDirection(raw.ttsCustomDirection),
    ttsSpeed: normalizeTtsSpeed(raw.ttsSpeed),
  };
}

function normalizeLimits(input: unknown): Limits {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Limits>;
  const maxPages = Math.floor(Number(raw.maxPages));
  const daily = raw.dailyBookLimit;
  const dailyNum = Math.floor(Number(daily));
  return {
    maxPages: Number.isFinite(maxPages)
      ? Math.min(HARD_MAX_PAGES, Math.max(MIN_PAGES, maxPages))
      : HARD_MAX_PAGES,
    dailyBookLimit:
      daily === null || daily === undefined || !Number.isFinite(dailyNum) || dailyNum <= 0
        ? null
        : Math.min(200, dailyNum),
  };
}

export function defaultConfig(): AppConfig {
  return {
    version: CONFIG_VERSION,
    pin: createDefaultPin(),
    api: normalizeApi({}),
    limits: { maxPages: HARD_MAX_PAGES, dailyBookLimit: null },
    debugMode: false,
    theme: 'classic',
    uiLanguage: 'en',
  };
}

export function normalizeConfig(input: unknown): AppConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<AppConfig>;
  const pin =
    raw.pin && typeof raw.pin.hash === 'string' && typeof raw.pin.salt === 'string'
      ? { salt: raw.pin.salt, hash: raw.pin.hash, updatedAt: raw.pin.updatedAt ?? new Date().toISOString() }
      : createDefaultPin();
  return {
    version: CONFIG_VERSION,
    pin,
    api: normalizeApi(raw.api),
    limits: normalizeLimits(raw.limits),
    debugMode: raw.debugMode === true,
    theme: normalizeTheme(raw.theme),
    uiLanguage: normalizeUiLanguage(raw.uiLanguage),
  };
}

function keyHint(key: string): string {
  if (!key) return '';
  return key.length <= 6 ? '••••' : `••••${key.slice(-4)}`;
}

export function toSafeConfig(config: AppConfig): SafeConfig {
  const { pin, api, ...rest } = config;
  const geminiKey = api.geminiApiKey ?? '';
  return {
    ...rest,
    api: {
      baseUrl: api.baseUrl,
      imageBaseUrl: api.imageBaseUrl,
      timeoutMs: api.timeoutMs,
      storyProvider: api.storyProvider === 'gemini' ? 'gemini' : 'alibaba',
      geminiStoryModel: normalizeGeminiStoryModel(api.geminiStoryModel),
      ttsProvider: normalizeTtsProvider(api.ttsProvider, geminiKey.length > 0),
      ttsVoice: normalizeTtsVoice(api.ttsVoice),
      ttsTone: normalizeTtsTone(api.ttsTone),
      ttsCustomDirection: normalizeTtsCustomDirection(api.ttsCustomDirection),
      ttsSpeed: normalizeTtsSpeed(api.ttsSpeed),
      hasApiKey: api.apiKey.length > 0,
      hasImageApiKey: api.imageApiKey.length > 0,
      hasGeminiApiKey: geminiKey.length > 0,
      apiKeyHint: keyHint(api.apiKey),
      imageApiKeyHint: keyHint(api.imageApiKey),
      geminiApiKeyHint: keyHint(geminiKey),
    },
    pinUpdatedAt: pin.updatedAt,
  };
}

export class ConfigStore {
  private cache: AppConfig | null = null;

  constructor(private readonly root: string) {}

  get file(): string {
    return join(this.root, 'config.json');
  }

  load(): AppConfig {
    if (this.cache) return this.cache;
    const stored = readJson<AppConfig | null>(this.file, null);
    const config = stored ? normalizeConfig(stored) : defaultConfig();
    this.cache = config;
    if (!stored) writeJson(this.file, config);
    return config;
  }

  save(config: AppConfig): AppConfig {
    const normalized = normalizeConfig(config);
    this.cache = normalized;
    writeJson(this.file, normalized);
    return normalized;
  }

  applyApiPatch(api: ApiConfig, patch: ApiConfigPatch): ApiConfig {
    const next: ApiConfig = { ...api };
    const hadGeminiKey = (api.geminiApiKey ?? '').trim().length > 0;
    if (patch.apiKey !== undefined) next.apiKey = patch.apiKey.trim();
    if (patch.imageApiKey !== undefined) next.imageApiKey = patch.imageApiKey.trim();
    if (patch.geminiApiKey !== undefined) next.geminiApiKey = patch.geminiApiKey.trim();
    if (patch.storyProvider !== undefined) {
      next.storyProvider = patch.storyProvider === 'gemini' ? 'gemini' : 'alibaba';
    }
    if (patch.geminiStoryModel !== undefined) {
      next.geminiStoryModel = normalizeGeminiStoryModel(patch.geminiStoryModel);
    }
    if (patch.ttsProvider !== undefined) {
      next.ttsProvider = patch.ttsProvider === 'gemini' ? 'gemini' : 'system';
    } else if (!hadGeminiKey && (next.geminiApiKey ?? '').length > 0 && api.ttsProvider === 'system') {
      next.ttsProvider = 'gemini';
    }
    if (patch.ttsVoice !== undefined) next.ttsVoice = normalizeTtsVoice(patch.ttsVoice);
    if (patch.ttsTone !== undefined) next.ttsTone = normalizeTtsTone(patch.ttsTone);
    if (patch.ttsCustomDirection !== undefined) {
      next.ttsCustomDirection = normalizeTtsCustomDirection(patch.ttsCustomDirection);
    }
    if (patch.ttsSpeed !== undefined) next.ttsSpeed = normalizeTtsSpeed(patch.ttsSpeed);
    if (patch.baseUrl !== undefined) next.baseUrl = trimUrl(patch.baseUrl, DEFAULT_BASE_URL);
    if (patch.imageBaseUrl !== undefined) next.imageBaseUrl = patch.imageBaseUrl.trim().replace(/\/+$/, '');
    if (patch.timeoutMs !== undefined) next.timeoutMs = patch.timeoutMs;
    return normalizeApi(next);
  }

  update(patch: ConfigPatch): AppConfig {
    const current = this.load();
    return this.save({
      ...current,
      api: patch.api ? this.applyApiPatch(current.api, patch.api) : current.api,
      limits: patch.limits ? normalizeLimits(patch.limits) : current.limits,
      debugMode: patch.debugMode !== undefined ? patch.debugMode === true : current.debugMode,
      theme: patch.theme !== undefined ? normalizeTheme(patch.theme) : current.theme,
      uiLanguage: patch.uiLanguage !== undefined ? normalizeUiLanguage(patch.uiLanguage) : current.uiLanguage,
    });
  }

  updatePreferences(patch: AppPreferencesPatch): AppConfig {
    const current = this.load();
    return this.save({
      ...current,
      theme: patch.theme !== undefined ? normalizeTheme(patch.theme) : current.theme,
      uiLanguage: patch.uiLanguage !== undefined ? normalizeUiLanguage(patch.uiLanguage) : current.uiLanguage,
    });
  }
}