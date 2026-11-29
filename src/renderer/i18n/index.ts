import { useCallback } from 'react';
import type { UiLanguage } from '../../shared/types';
import { useApp } from '../state/AppContext';
import {
  dictionaries,
  getDirection,
  isRtlLanguage,
  translate,
  type TranslationKey,
} from './core';

export { dictionaries, getDirection, isRtlLanguage, translate };
export type { TranslationKey };

export function useI18n() {
  const { config } = useApp();
  const lang: UiLanguage = config?.uiLanguage === 'ar' ? 'ar' : 'en';
  const dir = getDirection(lang);
  const isRtl = isRtlLanguage(lang);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) => translate(lang, key, params),
    [lang],
  );

  return { lang, dir, isRtl, t };
}
