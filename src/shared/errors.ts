import type { UiLanguage } from './types';

export interface FormatUserErrorOptions {
  developerMode: boolean;
  lang?: UiLanguage;
}

const IPC_PREFIX = /^Error invoking remote method '[^']+':\s*(?:[A-Za-z]*Error:\s*)?/;

const TECHNICAL_PATTERNS = [
  /^All models failed\b/i,
  /\bCloud request failed\b/i,
  /\bBushi Cloud\b/i,
  /\bHTTP\s*[45]\d\d\b/i,
  /\(\s*[45]\d\d\s*\)/,
  /\b(?:fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ETIMEDOUT|socket hang up)\b/i,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|AbortError)\b/,
  /\b(?:provider_error|internal_error|invalid_json|unexpected token|JSON\.parse)\b/i,
  /\b(?:bushi-cloud|gemini-|qwen|wan2|bedrock|claude-|recraft|inworld|flux-)\S*/i,
  /\bat\s+\S+\s+\([^)]+:\d+:\d+\)/,
];

const TIMEOUT_PATTERN = /\(\s*504\s*\)|\b504\b|\bETIMEDOUT\b|\btimed?\s*out\b|\btook too long\b|\bAbortError\b/i;
const FORBIDDEN_PATTERN = /\(\s*40[13]\s*\)|\bHTTP\s*40[13]\b|\bunauthorized\b|\bforbidden\b/i;
const NOT_FOUND_PATTERN = /\(\s*404\s*\)|\bHTTP\s*404\b/i;
const QUOTA_PATTERN = /\(\s*429\s*\)|\b429\b|\bquota\b|\brate limit\b|\btoo many requests\b/i;
const SERVER_ERROR_PATTERN = /\(\s*50[023]\s*\)|\bHTTP\s*50[023]\b|\b50[023]\b|\binternal_error\b|\bprovider_error\b/i;
const NETWORK_PATTERN = /\b(?:fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|socket hang up|network|offline)\b/i;

type ErrorKind = 'timeout' | 'forbidden' | 'notFound' | 'quota' | 'server' | 'network' | 'generic';

const COPY: Record<UiLanguage, Record<ErrorKind, string>> = {
  en: {
    timeout: 'Bushi took a little too long this time. Please try again in a moment.',
    forbidden: 'This device does not have permission to do that right now. Please check your activation or ask a parent.',
    notFound: 'We could not find what you were looking for. Please try again.',
    quota: 'Bushi is taking a short breather right now. Please try again in a little while.',
    server: 'Bushi ran into a temporary snag on our end. Please try again in a moment.',
    network: 'The internet connection slipped away. Check your connection and try again.',
    generic: 'Something hiccupped on our end. Please try again in a moment.',
  },
  ar: {
    timeout: 'استغرق بوشي وقتاً أطول من المعتاد هذه المرة. يرجى المحاولة مرة أخرى بعد لحظات.',
    forbidden: 'لا يملك هذا الجهاز صلاحية تنفيذ ذلك الآن. يرجى التحقق من التفعيل أو سؤال أحد الوالدين.',
    notFound: 'لم نتمكن من العثور على ما تبحث عنه. يرجى المحاولة مرة أخرى.',
    quota: 'يأخذ بوشي استراحة قصيرة الآن. يرجى المحاولة مرة أخرى بعد قليل.',
    server: 'واجه بوشي مشكلة مؤقتة لدينا. يرجى المحاولة مرة أخرى بعد لحظات.',
    network: 'انقطع الاتصال بالإنترنت. تحقق من اتصالك وحاول مرة أخرى.',
    generic: 'حدث خلل بسيط لدينا. يرجى المحاولة مرة أخرى بعد لحظات.',
  },
};

function rawErrorText(error: unknown): string {
  if (typeof error === 'string') return error.trim();
  if (error instanceof Error) return error.message.trim();
  if (error === null || error === undefined) return '';
  return String(error).trim();
}

/**
 * Formats an error for display in the app UI.
 *
 * - In Developer Mode, returns the full technical message unchanged.
 * - For normal users (kids/parents), strips Electron IPC wrappers and maps
 *   common HTTP/network/provider issues (401/403, 404, 429, 500/502/503, 504,
 *   offline) to one clear, localized friendly message each.
 */
export function formatErrorForUser(error: unknown, options: FormatUserErrorOptions): string {
  const raw = rawErrorText(error);
  const lang: UiLanguage = options.lang === 'ar' ? 'ar' : 'en';
  const copy = COPY[lang];

  if (!raw) return copy.generic;
  if (options.developerMode) return raw;

  const cleaned = raw.replace(IPC_PREFIX, '').trim();
  if (!cleaned) return copy.generic;

  const looksTechnical = TECHNICAL_PATTERNS.some((pattern) => pattern.test(cleaned));
  if (!looksTechnical) return cleaned;

  if (TIMEOUT_PATTERN.test(cleaned)) return copy.timeout;
  if (FORBIDDEN_PATTERN.test(cleaned)) return copy.forbidden;
  if (NOT_FOUND_PATTERN.test(cleaned)) return copy.notFound;
  if (QUOTA_PATTERN.test(cleaned)) return copy.quota;
  if (SERVER_ERROR_PATTERN.test(cleaned)) return copy.server;
  if (NETWORK_PATTERN.test(cleaned)) return copy.network;
  return copy.generic;
}
