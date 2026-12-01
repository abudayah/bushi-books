import { APP_THEMES, COLOR_MODES, UI_LANGUAGES, type AppTheme, type ColorMode, type ResolvedColorMode, type UiLanguage } from './types';

export interface ThemeMeta {
  id: AppTheme;
  /** Preview palette swatches: [canvas, subtle, primary, accent, ink] */
  swatches: readonly [string, string, string, string, string];
}

/** Minimalist default; the five accent themes remain available per reader. */
export const DEFAULT_THEME: AppTheme = 'monochrome';

export const THEME_DEFINITIONS: readonly ThemeMeta[] = [
  {
    id: 'monochrome',
    swatches: ['#FAFAFA', '#EFEFEF', '#18181B', '#A1A1AA', '#09090B'],
  },
  {
    id: 'classic',
    swatches: ['#FAF5FF', '#F1E8FF', '#8B5CF6', '#FFD147', '#2D1B4E'],
  },
  {
    id: 'ocean',
    swatches: ['#F0F9FF', '#E0F2FE', '#0284C7', '#5EEAD4', '#0F3554'],
  },
  {
    id: 'forest',
    swatches: ['#F4FAF3', '#E3F2E1', '#15803D', '#F5C969', '#1E3A29'],
  },
  {
    id: 'sunset',
    swatches: ['#FFF7F2', '#FFE4D6', '#D94862', '#FFCF5C', '#4A1D2E'],
  },
  {
    id: 'lavender',
    swatches: ['#F5F0FF', '#EDE4FF', '#7C3AED', '#F5B8E8', '#362159'],
  },
] as const;

export function normalizeTheme(input: unknown): AppTheme {
  return APP_THEMES.includes(input as AppTheme) ? (input as AppTheme) : DEFAULT_THEME;
}

export function normalizeColorMode(input: unknown): ColorMode {
  return COLOR_MODES.includes(input as ColorMode) ? (input as ColorMode) : 'system';
}

export function resolveColorMode(mode: ColorMode, systemDark: boolean): ResolvedColorMode {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  return systemDark ? 'dark' : 'light';
}

export function normalizeUiLanguage(input: unknown): UiLanguage {
  return UI_LANGUAGES.includes(input as UiLanguage) ? (input as UiLanguage) : 'en';
}