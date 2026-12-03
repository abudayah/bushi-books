export type UserErrorKey =
  | 'error.timeout'
  | 'error.forbidden'
  | 'error.notFound'
  | 'error.quota'
  | 'error.server'
  | 'error.network'
  | 'error.generic';

export interface FormatUserErrorOptions {
  developerMode: boolean;
  translate: (key: UserErrorKey) => string;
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

function rawErrorText(error: unknown): string {
  if (typeof error === 'string') return error.trim();
  if (error instanceof Error) return error.message.trim();
  if (error === null || error === undefined) return '';
  return String(error).trim();
}

/**
 * Classifies a technical error into an i18n `UserErrorKey`, or returns `null`
 * if the text is already a clean, human-readable message.
 */
export function classifyTechnicalError(text: string): UserErrorKey | null {
  if (!TECHNICAL_PATTERNS.some((pattern) => pattern.test(text))) return null;
  if (TIMEOUT_PATTERN.test(text)) return 'error.timeout';
  if (FORBIDDEN_PATTERN.test(text)) return 'error.forbidden';
  if (NOT_FOUND_PATTERN.test(text)) return 'error.notFound';
  if (QUOTA_PATTERN.test(text)) return 'error.quota';
  if (SERVER_ERROR_PATTERN.test(text)) return 'error.server';
  if (NETWORK_PATTERN.test(text)) return 'error.network';
  return 'error.generic';
}

/**
 * Formats an error for display in the app UI using the i18n dictionary.
 *
 * - In Developer Mode, returns the full technical message unchanged.
 * - For normal users, strips Electron IPC wrappers and maps common
 *   HTTP/network/provider issues (401/403, 404, 429, 500/502/503, 504,
 *   offline) to their localized i18n `error.*` message.
 */
export function formatErrorForUser(error: unknown, options: FormatUserErrorOptions): string {
  const raw = rawErrorText(error);
  if (!raw) return options.translate('error.generic');
  if (options.developerMode) return raw;

  const cleaned = raw.replace(IPC_PREFIX, '').trim();
  if (!cleaned) return options.translate('error.generic');

  const key = classifyTechnicalError(cleaned);
  return key ? options.translate(key) : cleaned;
}
