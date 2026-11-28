import { describe, expect, it } from 'vitest';
import { DEFAULT_BASE_URL, REGION_PRESETS } from '../src/shared/catalog';
import { ConfigStore, normalizeConfig } from '../src/main/store/configStore';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('Alibaba endpoint default', () => {
  it('defaults to Singapore, which answers from outside China', () => {
    expect(DEFAULT_BASE_URL).toBe('https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1');
    expect(DEFAULT_BASE_URL).not.toContain('cn-beijing');
  });

  it('uses the Singapore default for a fresh config and for a blank base URL', () => {
    expect(normalizeConfig({}).api.baseUrl).toBe(DEFAULT_BASE_URL);
    expect(normalizeConfig({ api: { baseUrl: '   ' } }).api.baseUrl).toBe(DEFAULT_BASE_URL);
  });

  it('falls back to the default when a patch clears the base URL', () => {
    const root = mkdtempSync(join(tmpdir(), 'bushi-cfg-'));
    try {
      const store = new ConfigStore(root);
      const config = store.load();
      expect(store.applyApiPatch(config.api, { baseUrl: '' }).baseUrl).toBe(DEFAULT_BASE_URL);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('region presets', () => {
  it('offers Singapore, US East, Beijing and Frankfurt', () => {
    expect(REGION_PRESETS.map((p) => p.id)).toEqual(['sg', 'us', 'cn', 'eu']);
    expect(REGION_PRESETS.map((p) => p.label)).toEqual([
      'Singapore (Intl)',
      'US East',
      'Beijing (CN)',
      'Frankfurt (EU)',
    ]);
  });

  it('gives every preset a distinct compatible-mode URL, including the default', () => {
    const urls = REGION_PRESETS.map((p) => p.baseUrl);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain(DEFAULT_BASE_URL);
    for (const url of urls) {
      expect(url).toMatch(/^https:\/\/token-plan\.[a-z0-9-]+\.maas\.aliyuncs\.com\/compatible-mode\/v1$/);
    }
  });
});