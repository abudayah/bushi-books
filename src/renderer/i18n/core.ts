import type { UiLanguage } from '../../shared/types';
import { ar } from './ar';
import { en, type TranslationKey } from './en';

export type { TranslationKey };

export const dictionaries: Record<UiLanguage, Record<TranslationKey, string>> = {
  en,
  ar,
};

export function isRtlLanguage(lang: UiLanguage): boolean {
  return lang === 'ar';
}

export function getDirection(lang: UiLanguage): 'rtl' | 'ltr' {
  return isRtlLanguage(lang) ? 'rtl' : 'ltr';
}

export function translate(
  lang: UiLanguage,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const dict = dictionaries[lang] ?? dictionaries.en;
  let value = dict[key] ?? dictionaries.en[key] ?? key;
  if (params) {
    for (const [paramKey, paramValue] of Object.entries(params)) {
      value = value.split(`{${paramKey}}`).join(String(paramValue));
    }
  }
  return value;
}
