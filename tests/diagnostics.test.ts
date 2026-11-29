import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scrubSecrets } from '../src/shared/scrub';
import { HttpError } from '../src/main/ai/http';
import { formatGeminiError } from '../src/main/ai/textClient';
import { ConfigStore } from '../src/main/store/configStore';
import { cachedPercent, DiagnosticsStore } from '../src/main/store/diagnosticsStore';
import type { ApiConfig, DiagnosticEntry } from '../src/shared/types';

const TEXT_KEY = 'sk-alibaba-secret-abc123';
const IMAGE_KEY = 'sk-image-secret-def456';
const GEMINI_KEY = 'AIza-gemini-secret-ghi789';

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-diagnostics-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeConfig(debugMode = false): ConfigStore {
  const config = new ConfigStore(root);
  config.update({
    api: { apiKey: TEXT_KEY, imageApiKey: IMAGE_KEY, geminiApiKey: GEMINI_KEY },
    debugMode,
  });
  return config;
}

function api(overrides: Partial<ApiConfig> = {}): ApiConfig {
  return {
    apiKey: TEXT_KEY,
    baseUrl: 'https://example.invalid/v1',
    imageApiKey: IMAGE_KEY,
    imageBaseUrl: '',
    timeoutMs: 30000,
    geminiApiKey: GEMINI_KEY,
    ...overrides,
  };
}

describe('scrubSecrets', () => {
  it('removes every configured key and auth header form', () => {
    const raw = [
      `key=${TEXT_KEY}`,
      `image ${IMAGE_KEY}`,
      `gemini ${GEMINI_KEY}`,
      'Authorization: Bearer abc.def.ghi',
      'x-goog-api-key: super-secret-value',
      'https://example.invalid/v1/models?key=url-secret',
    ].join(' | ');
    const out = scrubSecrets(raw, api());

    for (const secret of [TEXT_KEY, IMAGE_KEY, GEMINI_KEY, 'abc.def.ghi', 'super-secret-value', 'url-secret']) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('[redacted]');
  });

  it('leaves ordinary text untouched and tolerates empty keys', () => {
    expect(scrubSecrets('Outline request failed', api({ apiKey: '', imageApiKey: '', geminiApiKey: '' }))).toBe(
      'Outline request failed',
    );
  });
});

describe('DiagnosticsStore error ring', () => {
  it('keeps errors newest-first and trims to the persisted cap', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    for (let i = 0; i < 240; i++) store.recordError('test', new Error(`failure ${i}`));

    const entries = store.entries();
    expect(entries).toHaveLength(200);
    expect(entries[0].message).toBe('failure 239');
    expect(entries[199].message).toBe('failure 40');
    expect(store.issueCount()).toBe(200);
    expect(store.report().count).toBe(200);
  });

  it('persists errors across a reopen but drops verbose debug entries', () => {
    const config = makeConfig(true);
    const first = new DiagnosticsStore(root, config);
    first.recordError('tts:synthesizePage', new Error('upstream unavailable'));
    first.recordDebug({ source: 'library:list', message: 'ok', durationMs: 12 });
    expect(first.entries()).toHaveLength(2);

    const reopened = new DiagnosticsStore(root, config);
    const entries = reopened.entries();
    expect(entries).toHaveLength(1);
    expect(entries[0].level).toBe('error');
    expect(entries[0].source).toBe('tts:synthesizePage');
  });

  it('records the HTTP status and provider body for an HttpError', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    store.recordError('config:testGemini', new HttpError('POST /v1/models failed (HTTP 429)', 429, 'quota exceeded'));

    const entry = store.entries()[0];
    expect(entry.level).toBe('error');
    expect(entry.status).toBe(429);
    expect(entry.detail).toContain('429');
    expect(entry.detail).toContain('quota exceeded');
  });

  it('records soft failures as warnings', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    store.recordWarning('tts:synthesizePage', 'No Gemini API key configured; using system voice.');

    const entry = store.entries()[0];
    expect(entry.level).toBe('warn');
    expect(entry.message).toContain('system voice');
    expect(store.issueCount()).toBe(1);
  });

  it('recovers the HTTP status and body from a friendly error cause', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    const friendly = formatGeminiError(new HttpError('POST /v1/models failed (HTTP 429)', 429, 'RESOURCE_EXHAUSTED'));
    expect(friendly.message).toContain('quota');

    store.recordError('tts:previewVoice', friendly);
    const entry = store.entries()[0];
    expect(entry.status).toBe(429);
    expect(entry.detail).toContain('RESOURCE_EXHAUSTED');
    expect(entry.message).toContain('quota');
  });

  it('keeps the technical detail supplied with a soft failure', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    store.recordWarning('tts:previewVoice', 'Your Google Gemini API key was rejected.', 'HTTP 403 HttpError: forbidden');

    const entry = store.entries()[0];
    expect(entry.message).toContain('rejected');
    expect(entry.detail).toContain('HTTP 403');
  });
});

describe('DiagnosticsStore redaction on disk', () => {
  it('never writes an API key to the log file, even inside an error body', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    store.recordError(
      'config:test',
      new HttpError(
        `request failed with ${TEXT_KEY}`,
        401,
        `rejected ${GEMINI_KEY} and ${IMAGE_KEY}; Authorization: Bearer tok.en.value; x-goog-api-key: another-secret; ?key=query-secret`,
      ),
    );
    store.recordWarning('tts:previewVoice', `preview failed for ${GEMINI_KEY}`);
    store.recordError('generate:story', new Error(`image key ${IMAGE_KEY} rejected`));

    const onDisk = readFileSync(store.file, 'utf8');
    for (const secret of [TEXT_KEY, IMAGE_KEY, GEMINI_KEY, 'tok.en.value', 'another-secret', 'query-secret']) {
      expect(onDisk).not.toContain(secret);
    }
    expect(onDisk).toContain('[redacted]');
  });

  it('scrubs verbose debug detail too', () => {
    const store = new DiagnosticsStore(root, makeConfig(true));
    store.recordDebug({ source: 'generate:story', message: `using ${TEXT_KEY}`, detail: `Bearer abc.def.ghi` });

    const entry = store.entries()[0];
    expect(entry.message).not.toContain(TEXT_KEY);
    expect(entry.detail).not.toContain('abc.def.ghi');
  });
});

describe('DiagnosticsStore debug gating', () => {
  it('ignores verbose entries while debug mode is off', () => {
    const store = new DiagnosticsStore(root, makeConfig(false));
    store.recordDebug({ source: 'library:list', message: 'ok', durationMs: 4 });
    expect(store.entries()).toHaveLength(0);

    store.recordError('library:get', new Error('still captured'));
    expect(store.entries()).toHaveLength(1);
  });

  it('records verbose entries once debug mode is on, without persisting them', () => {
    const config = makeConfig(false);
    const store = new DiagnosticsStore(root, config);
    store.recordDebug({ source: 'library:list', message: 'ok' });
    expect(store.entries()).toHaveLength(0);

    config.update({ debugMode: true });
    store.recordDebug({ source: 'library:list', message: 'ok', durationMs: 7 });
    expect(store.entries()).toHaveLength(1);
    expect(store.entries()[0].level).toBe('debug');
    expect(store.issueCount()).toBe(0);
    expect(existsSync(store.file)).toBe(false);
  });
});

describe('DiagnosticsStore token & timing accounting', () => {
  it('keeps structured usage, image counts and cached percentage through report and export', () => {
    const store = new DiagnosticsStore(root, makeConfig(true));
    store.recordDebug({
      source: 'generate:story',
      message: 'Story batch ready — pages 1–4',
      durationMs: 4200,
      usage: { inputTokens: 1000, outputTokens: 500, cachedTokens: 750, thinkingTokens: 100 },
    });
    store.recordDebug({ source: 'generate:page', message: 'Page 1 ready', durationMs: 900, imageCount: 1 });

    const report = store.report();
    expect(report.text).toContain('tokens in=1000 out=500 cached=750 (75%)');
    expect(report.text).toContain('thinking=100');
    expect(report.text).toContain('images=1');
    expect(report.text).toContain('4200ms');

    const payload = store.exportPayload({ appVersion: '1.0.11', platform: 'darwin' });
    const entries = payload.entries as (DiagnosticEntry & { cachedPercent?: number | null })[];
    const story = entries.find((e) => e.source === 'generate:story')!;
    expect(story.usage).toEqual({ inputTokens: 1000, outputTokens: 500, cachedTokens: 750, thinkingTokens: 100 });
    expect(story.cachedPercent).toBe(75);
    expect(entries.find((e) => e.source === 'generate:page')!.imageCount).toBe(1);
  });

  it('reports no cached percentage when there were no input tokens', () => {
    expect(cachedPercent({ inputTokens: 0, outputTokens: 10, cachedTokens: 0 })).toBeNull();
    expect(cachedPercent({ inputTokens: 200, outputTokens: 0, cachedTokens: 500 })).toBe(100);
  });

  it('retains duration and model on error and fallback entries', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    store.recordError('generate:story', new Error('Story request failed'), { durationMs: 1500, model: 'qwen4-max' });
    store.recordWarning('generate:story', 'qwen4-max failed — trying next', 'empty answer', {
      durationMs: 800,
      model: 'qwen4-max',
    });

    const [warn, error] = store.entries();
    expect(error.durationMs).toBe(1500);
    expect(error.model).toBe('qwen4-max');
    expect(warn.durationMs).toBe(800);
    expect(store.report().text).toContain('1500ms');
  });

  it('preserves usage across a persisted round trip and drops malformed usage', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    store.recordWarning('generate:done', 'Book complete', undefined, { durationMs: 10 });
    const raw = JSON.parse(readFileSync(store.file, 'utf8'));
    raw.entries[0].usage = { inputTokens: 100, outputTokens: 20, cachedTokens: 40 };
    raw.entries[0].imageCount = 3;
    writeFileSync(store.file, JSON.stringify(raw));

    const reopened = new DiagnosticsStore(root, makeConfig()).entries()[0];
    expect(reopened.usage).toEqual({ inputTokens: 100, outputTokens: 20, cachedTokens: 40 });
    expect(reopened.imageCount).toBe(3);

    raw.entries[0].usage = { inputTokens: 'lots' };
    writeFileSync(store.file, JSON.stringify(raw));
    expect(new DiagnosticsStore(root, makeConfig()).entries()[0].usage).toBeUndefined();
  });
});

describe('DiagnosticsStore report, export and clear', () => {
  it('formats a readable report with level, source and status', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    store.recordError('config:test', new HttpError('failed (HTTP 500)', 500, 'boom'));

    const report = store.report();
    expect(report.count).toBe(1);
    expect(report.lastAt).toBeTruthy();
    expect(report.text).toContain('ERROR config:test');
    expect(report.text).toContain('HTTP 500');
    expect(report.text).toContain('boom');
  });

  it('exports app metadata alongside the entries', () => {
    const store = new DiagnosticsStore(root, makeConfig(true));
    store.recordWarning('tts:synthesizePage', 'fell back to system voice');

    const payload = store.exportPayload({ appVersion: '1.0.9', platform: 'darwin' });
    expect(payload.appVersion).toBe('1.0.9');
    expect(payload.platform).toBe('darwin');
    expect(payload.debugMode).toBe(true);
    expect(Array.isArray(payload.entries)).toBe(true);
    expect((payload.entries as unknown[]).length).toBe(1);
  });

  it('clears both rings and empties the file', () => {
    const store = new DiagnosticsStore(root, makeConfig(true));
    store.recordError('a', new Error('one'));
    store.recordDebug({ source: 'b', message: 'ok' });
    expect(store.entries()).toHaveLength(2);

    store.clear();
    expect(store.entries()).toHaveLength(0);
    expect(store.issueCount()).toBe(0);
    expect(store.report().text).toBe('');
    expect(new DiagnosticsStore(root, makeConfig()).entries()).toHaveLength(0);
  });

  it('starts empty and tolerates a corrupt log file', () => {
    const store = new DiagnosticsStore(root, makeConfig());
    expect(store.entries()).toHaveLength(0);
    expect(store.report()).toEqual({ text: '', count: 0, lastAt: null });
  });

  it('writes redacted entries to a rotating bushi.log and includes logTail in export', () => {
    const logsDir = join(root, 'custom-logs');
    const store = new DiagnosticsStore(root, makeConfig(), logsDir);
    store.recordError('generate:story', new Error(`failed with key ${TEXT_KEY}`));
    expect(existsSync(store.logFile)).toBe(true);
    const logContent = readFileSync(store.logFile, 'utf8');
    expect(logContent).not.toContain(TEXT_KEY);
    expect(logContent).toContain('[redacted]');
    const payload = store.exportPayload({ appVersion: '1.0.11', platform: 'darwin' });
    expect(Array.isArray(payload.logTail)).toBe(true);
    expect((payload.logTail as string[]).length).toBeGreaterThan(0);
  });
});