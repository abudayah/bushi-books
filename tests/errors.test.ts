import { describe, expect, it } from 'vitest';
import { translate } from '../src/renderer/i18n/core';
import { formatErrorForUser } from '../src/shared/errors';

const tEn = (key: Parameters<typeof translate>[1]) => translate('en', key);
const tAr = (key: Parameters<typeof translate>[1]) => translate('ar', key);

describe('formatErrorForUser', () => {
  it('returns raw technical details when developerMode is enabled', () => {
    const raw = 'All models failed — bushi-cloud: Cloud request failed (504).';
    expect(formatErrorForUser(new Error(raw), { developerMode: true, translate: tEn })).toBe(raw);
    expect(formatErrorForUser(raw, { developerMode: true, translate: tAr })).toBe(raw);
  });

  it('maps 504 / timeout errors to i18n error.timeout for non-developers', () => {
    const raw = 'All models failed — bushi-cloud: Cloud request failed (504).';
    expect(formatErrorForUser(raw, { developerMode: false, translate: tEn })).toBe(translate('en', 'error.timeout'));
    expect(formatErrorForUser(raw, { developerMode: false, translate: tAr })).toBe(translate('ar', 'error.timeout'));
  });

  it('maps common HTTP statuses (403, 404, 429, 500/502) and network errors to their i18n keys', () => {
    expect(formatErrorForUser('Cloud request failed (403).', { developerMode: false, translate: tEn })).toBe(
      translate('en', 'error.forbidden'),
    );
    expect(formatErrorForUser('Cloud request failed (404).', { developerMode: false, translate: tEn })).toBe(
      translate('en', 'error.notFound'),
    );
    expect(formatErrorForUser('HTTP 429 rate limit exceeded', { developerMode: false, translate: tEn })).toBe(
      translate('en', 'error.quota'),
    );
    expect(formatErrorForUser('Cloud request failed (500).', { developerMode: false, translate: tEn })).toBe(
      translate('en', 'error.server'),
    );
    expect(formatErrorForUser('fetch failed: ENOTFOUND api.example.com', { developerMode: false, translate: tEn })).toBe(
      translate('en', 'error.network'),
    );
  });

  it('strips Electron IPC wrappers while preserving already-friendly validation messages', () => {
    const wrapped = "Error invoking remote method 'cloud:activate': Error: Enter an activation code to continue.";
    expect(formatErrorForUser(wrapped, { developerMode: false, translate: tEn })).toBe(
      'Enter an activation code to continue.',
    );
  });

  it('maps wrapped 502 server errors to i18n error.server', () => {
    const wrapped = "Error invoking remote method 'voice:transcribe': Error: Cloud request failed (502).";
    expect(formatErrorForUser(wrapped, { developerMode: false, translate: tEn })).toBe(translate('en', 'error.server'));
  });
});
