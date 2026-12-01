import type { ApiConfig } from './types';

/** Diagnostics and debug output must never carry API keys or Authorization headers. */
export function scrubSecrets(text: string, api: ApiConfig): string {
  let out = text;
  for (const key of [api.apiKey, api.imageApiKey, api.geminiApiKey]) {
    if (key) out = out.split(key).join('[redacted]');
  }
  return out
    .replace(/bearer\s+[^\s'"]+/gi, 'Bearer [redacted]')
    .replace(/(x-goog-api-key:\s*)[^\s'"]+/gi, '$1[redacted]')
    .replace(/([?&]key=)[^&\s'"]+/gi, '$1[redacted]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]')
    .replace(/bb_inst_[A-Za-z0-9_-]+/g, '[redacted-token]')
    .replace(/BUSHI-[A-Za-z0-9-]+/gi, '[redacted-code]');
}