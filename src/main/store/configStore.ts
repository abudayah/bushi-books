import { join } from 'node:path';
import { DEFAULT_BASE_URL } from '../../shared/catalog';
import { HARD_MAX_PAGES, MIN_PAGES } from '../../shared/limits';
import { normalizeTheme, normalizeUiLanguage } from '../../shared/themes';
import type { ApiConfig, AppConfig, Limits, SafeConfig } from '../../shared/types';
import type { ApiConfigPatch, AppPreferencesPatch, ConfigPatch } from '../../shared/ipc';
import { createDefaultPin } from '../security/pin';
import { readJson, writeJson } from './json';

export const CONFIG_VERSION = 2;

function trimUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().replace(/\/+$/, '');
  return trimmed || fallback;
}

function normalizeApi(input: unknown): ApiConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<ApiConfig>;
  const timeout = Number(raw.timeoutMs);
  return {
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
    baseUrl: trimUrl(raw.baseUrl, DEFAULT_BASE_URL),
    imageApiKey: typeof raw.imageApiKey === 'string' ? raw.imageApiKey.trim() : '',
    imageBaseUrl: typeof raw.imageBaseUrl === 'string' ? raw.imageBaseUrl.trim().replace(/\/+$/, '') : '',
    timeoutMs: Number.isFinite(timeout) ? Math.min(600000, Math.max(10000, Math.round(timeout))) : 180000,
    storyProvider: raw.storyProvider === 'gemini' ? 'gemini' : 'alibaba',
    geminiApiKey: typeof raw.geminiApiKey === 'string' ? raw.geminiApiKey.trim() : '',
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
    if (patch.apiKey !== undefined) next.apiKey = patch.apiKey.trim();
    if (patch.imageApiKey !== undefined) next.imageApiKey = patch.imageApiKey.trim();
    if (patch.geminiApiKey !== undefined) next.geminiApiKey = patch.geminiApiKey.trim();
    if (patch.storyProvider !== undefined) {
      next.storyProvider = patch.storyProvider === 'gemini' ? 'gemini' : 'alibaba';
    }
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