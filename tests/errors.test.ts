import { describe, expect, it } from 'vitest';
import { translate } from '../src/renderer/i18n/core';
import { formatErrorForUser } from '../src/shared/errors';

const tEn = (key: Parameters<typeof translate>[1]) => translate('en', key);
const tAr = (key: Parameters<typeof translate>[1]) => translate('ar', key);

describe('formatErrorForUser', () => {
  it('returns raw technical details when developerMode is enabled (even when errorCode is present)', () => {
    const raw = 'All models failed — bushi-cloud: Cloud request failed (504).';
    expect(formatErrorForUser(new Error(raw), { developerMode: true, translate: tEn, errorCode: 'error.timeout' })).toBe(
      raw,
    );
    expect(formatErrorForUser(raw, { developerMode: true, translate: tAr, errorCode: 'error.timeout' })).toBe(raw);
  });

  it('resolves explicit errorCode directly through i18n when developerMode is off', () => {
    expect(
      formatErrorForUser('Bushi couldn’t finish the story right now. Please try again in a moment.', {
        developerMode: false,
        translate: tAr,
        errorCode: 'error.server',
      }),
    ).toBe(translate('ar', 'error.server'));

    expect(
      formatErrorForUser('You have used 5 of 5 books today.', {
        developerMode: false,
        translate: tAr,
        errorCode: 'error.quota',
      }),
    ).toBe(translate('ar', 'error.quota'));

    expect(
      formatErrorForUser('Cloud access for this device was revoked.', {
        developerMode: false,
        translate: tAr,
        errorCode: 'error.revoked',
      }),
    ).toBe(translate('ar', 'error.revoked'));

    expect(
      formatErrorForUser('Safety check rejected idea', {
        developerMode: false,
        translate: tAr,
        errorCode: 'error.safety',
      }),
    ).toBe(translate('ar', 'error.safety'));
  });

  it('maps 504 / timeout errors to i18n error.timeout for non-developers', () => {
    const raw = 'All models failed — bushi-cloud: Cloud request failed (504).';
    expect(formatErrorForUser(raw, { developerMode: false, translate: tEn })).toBe(translate('en', 'error.timeout'));
    expect(formatErrorForUser(raw, { developerMode: false, translate: tAr })).toBe(translate('ar', 'error.timeout'));
  });

  it('maps plain network and timeout strings directly without needing a technical prefix', () => {
    for (const networkInput of ['offline', 'Network request failed', 'Failed to fetch']) {
      expect(formatErrorForUser(networkInput, { developerMode: false, translate: tEn })).toBe(
        translate('en', 'error.network'),
      );
      expect(formatErrorForUser(networkInput, { developerMode: false, translate: tAr })).toBe(
        translate('ar', 'error.network'),
      );
    }

    expect(formatErrorForUser('Request timed out', { developerMode: false, translate: tEn })).toBe(
      translate('en', 'error.timeout'),
    );
    expect(formatErrorForUser('Request timed out', { developerMode: false, translate: tAr })).toBe(
      translate('ar', 'error.timeout'),
    );
  });

  it('maps common HTTP statuses (403, 404, 429, 500/502) and cloud quota/revocation messages to i18n keys', () => {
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
    expect(formatErrorForUser('You have used 3 of 3 books today.', { developerMode: false, translate: tAr })).toBe(
      translate('ar', 'error.quota'),
    );
    expect(
      formatErrorForUser('Cloud access for this device was revoked.', { developerMode: false, translate: tAr }),
    ).toBe(translate('ar', 'error.revoked'));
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
