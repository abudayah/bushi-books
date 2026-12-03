export type UserErrorKey =
  | 'error.timeout'
  | 'error.forbidden'
  | 'error.notFound'
  | 'error.quota'
  | 'error.revoked'
  | 'error.safety'
  | 'error.server'
  | 'error.network'
  | 'error.generic';

export interface FormatUserErrorOptions {
  developerMode: boolean;
  translate: (key: UserErrorKey) => string;
  /** Stable error category when known (e.g., from generation or cloud errors). */
  errorCode?: UserErrorKey | null;
}

const IPC_PREFIX = /^Error invoking remote method '[^']+':\s*(?:[A-Za-z]*Error:\s*)?/;

const TIMEOUT_PATTERN = /\(\s*504\s*\)|\b504\b|\bETIMEDOUT\b|\btimed?\s*out\b|\btook too long\b|\bAbortError\b/i;
const NETWORK_PATTERN =
  /\b(?:fetch failed|failed to fetch|network request failed|network error|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|socket hang up|offline)\b/i;
const REVOKED_PATTERN = /\baccess for this device was revoked\b|\bdevice was revoked\b/i;
const FORBIDDEN_PATTERN = /\(\s*40[13]\s*\)|\bHTTP\s*40[13]\b|\bunauthorized\b|\bforbidden\b/i;
const NOT_FOUND_PATTERN = /\(\s*404\s*\)|\bHTTP\s*404\b/i;
const QUOTA_PATTERN =
  /\(\s*429\s*\)|\b429\b|\bquota\b|\brate limit\b|\btoo many requests\b|\bdaily cloud book limit\b|\bused \d+ of \d+ books today\b/i;
const SERVER_ERROR_PATTERN = /\(\s*50[023]\s*\)|\bHTTP\s*50[023]\b|\b50[023]\b|\binternal_error\b|\bprovider_error\b/i;

const GENERIC_TECHNICAL_PATTERNS = [
  /^All models failed\b/i,
  /\bCloud request failed\b/i,
  /\bBushi Cloud\b/i,
  /\bHTTP\s*[45]\d\d\b/i,
  /\(\s*[45]\d\d\s*\)/,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError)\b/,
  /\b(?:invalid_json|unexpected token|JSON\.parse)\b/i,
  /\b(?:bushi-cloud|gemini-|qwen|wan2|bedrock|claude-|recraft|inworld|flux-)\S*/i,
  /\bat\s+\S+\s+\([^)]+:\d+:\d+\)/,
];

function rawErrorText(error: unknown): string {
  if (typeof error === 'string') return error.trim();
  if (error instanceof Error) return error.message.trim();
  if (error === null || error === undefined) return '';
  return String(error).trim();
}

/**
 * Classifies an error string into a localized `UserErrorKey`, or returns `null`
 * if the text is already a clean, human-readable message (e.g. form validation).
 */
export function classifyTechnicalError(text: string): UserErrorKey | null {
  if (TIMEOUT_PATTERN.test(text)) return 'error.timeout';
  if (REVOKED_PATTERN.test(text)) return 'error.revoked';
  if (FORBIDDEN_PATTERN.test(text)) return 'error.forbidden';
  if (NOT_FOUND_PATTERN.test(text)) return 'error.notFound';
  if (QUOTA_PATTERN.test(text)) return 'error.quota';
  if (SERVER_ERROR_PATTERN.test(text)) return 'error.server';
  if (NETWORK_PATTERN.test(text)) return 'error.network';
  if (GENERIC_TECHNICAL_PATTERNS.some((pattern) => pattern.test(text))) return 'error.generic';
  return null;
}

/**
 * Formats an error for display in the app UI using the i18n dictionary.
 *
 * - In Developer Mode, returns the full technical message unchanged.
 * - For normal users, resolves any explicit `errorCode` directly through i18n;
 *   otherwise strips Electron IPC wrappers and maps common HTTP/network/provider
 *   issues to their localized `error.*` message.
 */
export function formatErrorForUser(error: unknown, options: FormatUserErrorOptions): string {
  const raw = rawErrorText(error);
  if (options.developerMode) return raw || options.translate('error.generic');
  if (options.errorCode) return options.translate(options.errorCode);
  if (!raw) return options.translate('error.generic');

  const cleaned = raw.replace(IPC_PREFIX, '').trim();
  if (!cleaned) return options.translate('error.generic');

  const key = classifyTechnicalError(cleaned);
  return key ? options.translate(key) : cleaned;
}
