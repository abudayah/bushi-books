import type { AgeTier, BookThemePresetId } from './types';

export interface BookThemeDefinition {
  id: BookThemePresetId;
  label: string;
  cssVars: Record<string, string>;
  fontStack: string;
  arabicFontStack: string;
  textureClass: string;
  motif: 'stars' | 'leaves' | 'lantern' | 'burst' | 'rules' | 'waves';
}

export const BOOK_THEME_PRESETS: Record<BookThemePresetId, BookThemeDefinition> = {
  'sunlit-meadow': {
    id: 'sunlit-meadow',
    label: 'Sunlit Meadow',
    cssVars: {
      '--book-bg-canvas': '#fffdf5',
      '--book-bg-dramatic': '#fef3c7',
      '--book-bg-quiet': '#f0fdf4',
      '--book-ink': '#25351f',
      '--book-accent': '#d97706',
    },
    fontStack: "'Fredoka', 'Nunito', ui-rounded, system-ui, sans-serif",
    arabicFontStack: "'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', sans-serif",
    textureClass: 'book-theme-texture-paper',
    motif: 'leaves',
  },
  'midnight-lantern': {
    id: 'midnight-lantern',
    label: 'Midnight Lantern',
    cssVars: {
      '--book-bg-canvas': '#101827',
      '--book-bg-dramatic': '#172554',
      '--book-bg-quiet': '#18212f',
      '--book-ink': '#f8fafc',
      '--book-accent': '#fbbf24',
    },
    fontStack: "'Fredoka', 'Nunito', ui-rounded, system-ui, sans-serif",
    arabicFontStack: "'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', sans-serif",
    textureClass: 'book-theme-texture-stars',
    motif: 'lantern',
  },
  'pop-art': {
    id: 'pop-art',
    label: 'Pop Art',
    cssVars: {
      '--book-bg-canvas': '#fff7ed',
      '--book-bg-dramatic': '#fce7f3',
      '--book-bg-quiet': '#ecfeff',
      '--book-ink': '#18181b',
      '--book-accent': '#db2777',
    },
    fontStack: "'Fredoka', 'Nunito', ui-rounded, system-ui, sans-serif",
    arabicFontStack: "'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', sans-serif",
    textureClass: 'book-theme-texture-dots',
    motif: 'burst',
  },
  'paper-and-ink': {
    id: 'paper-and-ink',
    label: 'Paper & Ink',
    cssVars: {
      '--book-bg-canvas': '#f7f4ec',
      '--book-bg-dramatic': '#e7e1d2',
      '--book-bg-quiet': '#fbfaf6',
      '--book-ink': '#292524',
      '--book-accent': '#57534e',
    },
    fontStack: "'Iowan Old Style', 'Palatino Linotype', Georgia, serif",
    arabicFontStack: "'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', serif",
    textureClass: 'book-theme-texture-paper',
    motif: 'rules',
  },
  oceanic: {
    id: 'oceanic',
    label: 'Oceanic',
    cssVars: {
      '--book-bg-canvas': '#f0fdfa',
      '--book-bg-dramatic': '#cffafe',
      '--book-bg-quiet': '#eff6ff',
      '--book-ink': '#123047',
      '--book-accent': '#0891b2',
    },
    fontStack: "'Fredoka', 'Nunito', ui-rounded, system-ui, sans-serif",
    arabicFontStack: "'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', sans-serif",
    textureClass: 'book-theme-texture-waves',
    motif: 'waves',
  },
};

export const BOOK_THEME_IDS = Object.keys(BOOK_THEME_PRESETS) as BookThemePresetId[];

export function ageToTier(age: number): AgeTier {
  if (age <= 4) return '1-4';
  if (age <= 8) return '5-8';
  return '9+';
}

export function defaultBookThemePreset(ageTier: AgeTier): BookThemePresetId {
  if (ageTier === '1-4') return 'sunlit-meadow';
  if (ageTier === '5-8') return 'oceanic';
  return 'paper-and-ink';
}

export function resolveBookTheme(
  theme: { presetId: BookThemePresetId; ageTier: AgeTier } | undefined,
  age: number,
): BookThemeDefinition {
  const presetId = theme?.presetId ?? defaultBookThemePreset(theme?.ageTier ?? ageToTier(age));
  return BOOK_THEME_PRESETS[presetId] ?? BOOK_THEME_PRESETS['paper-and-ink'];
}

export function bookThemeStyle(theme: BookThemeDefinition): Record<string, string> {
  return {
    ...theme.cssVars,
    '--book-font': theme.fontStack,
    '--book-font-arabic': theme.arabicFontStack,
  };
}

export function themeMotifSvg(
  theme: BookThemeDefinition,
  variant: 'small' | 'large' = 'small',
): string {
  const size = variant === 'large' ? 120 : 64;
  const stroke = theme.cssVars['--book-accent'];
  switch (theme.motif) {
    case 'lantern':
      return `<svg viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true" class="book-theme-motif"><path d="M44 18h32l6 12-6 8v38l8 14H36l8-14V38l-6-8 6-12Z" fill="none" stroke="${stroke}" stroke-width="4"/><path d="M48 48h24M48 60h24" stroke="${stroke}" stroke-width="3" stroke-linecap="round"/></svg>`;
    case 'burst':
      return `<svg viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true" class="book-theme-motif"><path d="m60 8 8 34 24-24-12 33 34-8-28 20 28 20-34-8 12 33-24-24-8 34-8-34-24 24 12-33-34 8 28-20-28-20 34 8-12-33 24 24Z" fill="none" stroke="${stroke}" stroke-width="3" stroke-linejoin="round"/></svg>`;
    case 'rules':
      return `<svg viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true" class="book-theme-motif"><path d="M14 30h92M14 60h92M14 90h92" stroke="${stroke}" stroke-width="3"/><circle cx="28" cy="18" r="3" fill="${stroke}"/><circle cx="92" cy="102" r="3" fill="${stroke}"/></svg>`;
    case 'waves':
      return `<svg viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true" class="book-theme-motif"><path d="M8 34c18-18 36 18 52 0s34 18 52 0M8 60c18-18 36 18 52 0s34 18 52 0M8 86c18-18 36 18 52 0s34 18 52 0" fill="none" stroke="${stroke}" stroke-width="4" stroke-linecap="round"/></svg>`;
    case 'leaves':
      return `<svg viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true" class="book-theme-motif"><path d="M60 104V24M60 58C42 50 28 34 26 16c18 2 34 16 34 42M60 76c18-8 32-22 34-40-18 2-34 16-34 42" fill="none" stroke="${stroke}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'stars':
    default:
      return `<svg viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true" class="book-theme-motif"><path d="M60 10 67 46l31-16-16 30 28 20-34-7-7 37-7-37-34 7 28-20-16-30 31 16Z" fill="none" stroke="${stroke}" stroke-width="3" stroke-linejoin="round"/></svg>`;
  }
}
