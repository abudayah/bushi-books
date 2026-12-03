import { describe, expect, it } from 'vitest';
import { formatErrorForUser } from '../src/shared/errors';

describe('formatErrorForUser', () => {
  it('returns raw technical details when developerMode is enabled', () => {
    const raw = 'All models failed — bushi-cloud: Cloud request failed (504).';
    expect(formatErrorForUser(new Error(raw), { developerMode: true, lang: 'en' })).toBe(raw);
    expect(formatErrorForUser(raw, { developerMode: true, lang: 'ar' })).toBe(raw);
  });

  it('maps 504 / timeout errors to a friendly localized message for non-developers', () => {
    const raw = 'All models failed — bushi-cloud: Cloud request failed (504).';
    const en = formatErrorForUser(raw, { developerMode: false, lang: 'en' });
    const ar = formatErrorForUser(raw, { developerMode: false, lang: 'ar' });

    expect(en).not.toMatch(/504|bushi-cloud|All models failed|Cloud request failed/i);
    expect(en).toMatch(/too long/i);
    expect(ar).not.toMatch(/504|bushi-cloud|All models failed|Cloud request failed/i);
    expect(ar).toMatch(/بوشي/);
  });

  it('maps common HTTP statuses (403, 404, 429, 500/502) and network errors to distinct friendly messages', () => {
    expect(formatErrorForUser('Cloud request failed (403).', { developerMode: false, lang: 'en' })).toMatch(
      /permission/i,
    );
    expect(formatErrorForUser('Cloud request failed (404).', { developerMode: false, lang: 'en' })).toMatch(
      /could not find/i,
    );
    expect(formatErrorForUser('HTTP 429 rate limit exceeded', { developerMode: false, lang: 'en' })).toMatch(
      /short breather/i,
    );
    expect(formatErrorForUser('Cloud request failed (500).', { developerMode: false, lang: 'en' })).toMatch(
      /temporary snag/i,
    );
    expect(formatErrorForUser('fetch failed: ENOTFOUND api.example.com', { developerMode: false, lang: 'en' })).toMatch(
      /internet connection/i,
    );
  });

  it('strips Electron IPC wrappers while preserving already-friendly validation messages', () => {
    const wrapped = "Error invoking remote method 'cloud:activate': Error: Enter an activation code to continue.";
    expect(formatErrorForUser(wrapped, { developerMode: false, lang: 'en' })).toBe(
      'Enter an activation code to continue.',
    );
  });

  it('maps wrapped 502 server errors to the server-snag friendly message', () => {
    const wrapped = "Error invoking remote method 'voice:transcribe': Error: Cloud request failed (502).";
    const result = formatErrorForUser(wrapped, { developerMode: false, lang: 'en' });
    expect(result).not.toMatch(/502|Error invoking|Cloud request failed/i);
    expect(result).toMatch(/temporary snag/i);
  });
});
