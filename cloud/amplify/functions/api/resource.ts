import { defineFunction, secret } from '@aws-amplify/backend';

/**
 * Single minimal HTTP API Lambda for Bushi Books:
 * - Activation & revocable installation tokens
 * - Versioned server-managed config (models, built-in skills, Kitab & Sunnah pack)
 * - Gemini writing/voice + Alibaba image AI proxy with UTC daily quota enforcement & token usage tracking
 * - Plain-text -> structured custom skill compiler + research logging
 * - Offline-queued telemetry ingestion & owner-only Admin APIs
 */
export const apiFunction = defineFunction({
  name: 'bushi-books-api',
  entry: './handler.ts',
  runtime: 22,
  timeoutSeconds: 120,
  memoryMB: 512,
  environment: {
    ALIBABA_API_KEY: secret('ALIBABA_API_KEY'),
    ALIBABA_BASE_URL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    GEMINI_API_KEY: secret('GEMINI_API_KEY'),
    GEMINI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta',
    DEFAULT_DAILY_BOOK_LIMIT: '10',
  },
});
