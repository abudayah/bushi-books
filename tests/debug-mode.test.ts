import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BookGenerator } from '../src/main/ai/generator';
import { chatJson } from '../src/main/ai/textClient';
import { generateImage } from '../src/main/ai/imageClient';
import { ConfigStore, defaultConfig, normalizeConfig, toSafeConfig } from '../src/main/store/configStore';
import { LibraryStore } from '../src/main/store/libraryStore';
import { ProfileStore } from '../src/main/store/profileStore';
import { DiagnosticsStore } from '../src/main/store/diagnosticsStore';
import { StateStore } from '../src/main/store/stateStore';
import { loadSkills } from '../src/main/skills';
import type { GenerateRequest, GenerationProgress } from '../src/shared/types';

vi.mock('../src/main/ai/textClient', () => ({ chatJson: vi.fn() }));
vi.mock('../src/main/ai/imageClient', () => ({ generateImage: vi.fn() }));

const chatJsonMock = chatJson as unknown as Mock;
const generateImageMock = generateImage as unknown as Mock;

const TEXT_KEY = 'sk-test-secret-key-123456';
const IMAGE_KEY = 'sk-image-secret-987654';

const outlineResponse = {
  outline: 'A gentle bedtime arc about a sleepy moon.',
  bible: {
    setting: 'a rooftop under a blanket of stars',
    style: 'warm crayon storybook',
    palette: ['#A855F7', '#F5C451'],
    characters: [{ name: 'Layla', description: 'a curious girl in a soft yellow headscarf' }],
  },
  pages: [
    { title: 'The Yawn', beat: 'the moon yawns' },
    { title: 'The Ladder', beat: 'Layla climbs a ladder of light' },
    { title: 'The Pillow', beat: 'the moon finds a cloud pillow' },
    { title: 'Goodnight', beat: 'everyone sleeps warmly' },
  ],
};

const storyResponse = {
  pages: outlineResponse.pages.map((page) => ({
    title: page.title,
    text: `${page.beat} — and the stars hum a soft lullaby.`,
    illustration: page.beat,
  })),
};

let root = '';
let events: GenerationProgress[] = [];
let generator: BookGenerator;
let config: ConfigStore;
let library: LibraryStore;
let diagnostics: DiagnosticsStore;
let profileId = '';

const request = (overrides: Partial<GenerateRequest> = {}): GenerateRequest => ({
  profileId,
  title: 'The Sleepy Moon',
  idea: '',
  format: 'chapter',
  genre: 'bedtime',
  language: 'en',
  pageCount: 4,
  age: 7,
  ...overrides,
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-debug-'));
  events = [];
  config = new ConfigStore(root);
  const profiles = new ProfileStore(root);
  library = new LibraryStore(root);
  profileId = profiles.create({ name: 'Layla', age: 6, avatar: '🦊' }).id;
  diagnostics = new DiagnosticsStore(root, config);
  generator = new BookGenerator({
    config,
    skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
    library,
    profiles,
    state: new StateStore(root),
    diagnostics,
    emit: (progress) => events.push(progress),
    safetyCheck: false,
  });
  config.update({ api: { apiKey: TEXT_KEY, imageApiKey: IMAGE_KEY } });
  chatJsonMock.mockReset();
  generateImageMock.mockReset();
  generateImageMock.mockImplementation(async (_api: unknown, model: string) => ({
    buffer: Buffer.from('fake-image-bytes'),
    ext: 'png',
    model,
    transport: 'dashscope-multimodal',
  }));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function settle(): Promise<GenerationProgress> {
  for (let i = 0; i < 400; i += 1) {
    const last = events[events.length - 1];
    if (last && (last.phase === 'done' || last.phase === 'error' || last.phase === 'cancelled')) return last;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('generation never settled');
}

describe('debugMode setting', () => {
  it('defaults to false everywhere', () => {
    expect(defaultConfig().debugMode).toBe(false);
    expect(new ConfigStore(root).load().debugMode).toBe(false);
    expect(normalizeConfig({}).debugMode).toBe(false);
  });

  it('persists through ConfigStore and survives a reopen', () => {
    const store = new ConfigStore(root);
    store.update({ debugMode: true });
    expect(store.load().debugMode).toBe(true);
    expect(new ConfigStore(root).load().debugMode).toBe(true);
    store.update({ debugMode: false });
    expect(new ConfigStore(root).load().debugMode).toBe(false);
  });

  it('keeps debugMode when an unrelated patch is applied', () => {
    const store = new ConfigStore(root);
    store.update({ debugMode: true });
    store.update({ limits: { maxPages: 10, dailyBookLimit: null } });
    expect(store.load().debugMode).toBe(true);
  });

  it('exposes debugMode to the renderer via SafeConfig', () => {
    const store = new ConfigStore(root);
    store.update({ debugMode: true });
    expect(toSafeConfig(store.load()).debugMode).toBe(true);
  });

  it('coerces non-boolean stored values back to false', () => {
    expect(normalizeConfig({ debugMode: 'yes' }).debugMode).toBe(false);
    expect(normalizeConfig({ debugMode: 1 }).debugMode).toBe(false);
    expect(normalizeConfig({ debugMode: true }).debugMode).toBe(true);
  });
});

describe('generator debug telemetry', () => {
  it('emits activeModel and a full debugLog across every stage, with zero secrets', async () => {
    let call = 0;
    chatJsonMock.mockImplementation(async () => {
      call += 1;
      return call === 1 ? outlineResponse : storyResponse;
    });

    generator.start(request());
    const last = await settle();
    expect(last.phase).toBe('done');
    expect(last.activeModel).toBeNull();
    expect(events.some((event) => event.activeModel !== null)).toBe(true);

    const log = last.debugLog;
    expect(log.length).toBeGreaterThan(0);
    for (const entry of log) {
      expect(entry.id).toBeTruthy();
      expect(entry.at).toBeTruthy();
      expect(entry.title).toBeTruthy();
      expect(['start', 'ok', 'fallback', 'error']).toContain(entry.status);
    }

    expect(log.some((e) => e.title === 'Skills & steering commands loaded')).toBe(true);
    for (const phase of ['outline', 'story', 'cover', 'page'] as const) {
      expect(log.some((e) => e.phase === phase && e.status === 'start')).toBe(true);
      expect(log.some((e) => e.phase === phase && e.status === 'ok')).toBe(true);
    }
    expect(log.filter((e) => e.phase === 'page' && e.status === 'start')).toHaveLength(4);

    const outlineOk = log.find((e) => e.phase === 'outline' && e.status === 'ok' && e.title.includes('Style Bible'))!;
    expect(outlineOk.model).toBe('qwen3.8-flash');
    expect(outlineOk.durationMs).toBeGreaterThanOrEqual(0);
    expect(outlineOk.detail).toContain('Layla');
    expect(outlineOk.detail).toContain('rooftop');

    const coverStart = log.find((e) => e.phase === 'cover' && e.status === 'start')!;
    expect(coverStart.detail).toContain('prompt:');
    const coverOk = log.find((e) => e.phase === 'cover' && e.status === 'ok')!;
    expect(coverOk.transport).toBe('dashscope-multimodal');
    expect(coverOk.detail).toContain('bytes');

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain(TEXT_KEY);
    expect(serialized).not.toContain(IMAGE_KEY);
    expect(serialized).not.toContain('Bearer sk-');
  });

  it('logs which model failed, why, and the next model tried — with secrets redacted', async () => {
    let call = 0;
    chatJsonMock.mockImplementation(async () => {
      call += 1;
      if (call === 1) throw new Error(`HTTP 401 invalid key ${TEXT_KEY} (authorization: Bearer ${TEXT_KEY})`);
      return call === 2 ? outlineResponse : storyResponse;
    });

    generator.start(request());
    const last = await settle();
    expect(last.phase).toBe('done');

    const fallback = last.debugLog.find((e) => e.status === 'fallback')!;
    expect(fallback.phase).toBe('outline');
    expect(fallback.model).toBe('qwen3.8-flash');
    expect(fallback.title).toContain('qwen4-max');
    expect(fallback.detail).toContain('[redacted]');
    expect(fallback.detail).not.toContain(TEXT_KEY);

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain(TEXT_KEY);
    expect(serialized).not.toContain(IMAGE_KEY);
    expect(serialized).not.toContain('Bearer sk-');
  });

  it('logs an error entry when every model fails', async () => {
    chatJsonMock.mockRejectedValue(new Error('total outage'));
    generator.start(request());
    const last = await settle();
    expect(last.phase).toBe('error');
    expect(last.debugLog.some((e) => e.status === 'error' && e.title === 'Generation failed')).toBe(true);
    expect(JSON.stringify(events)).not.toContain(TEXT_KEY);
  });

  it('logs a placeholder fallback when image generation fails', async () => {
    let call = 0;
    chatJsonMock.mockImplementation(async () => {
      call += 1;
      return call === 1 ? outlineResponse : storyResponse;
    });
    generateImageMock.mockRejectedValue(new Error('image endpoint down'));

    generator.start(request());
    const last = await settle();
    expect(last.phase).toBe('done');
    expect(last.debugLog.some((e) => e.status === 'error' && e.title.includes('placeholder'))).toBe(true);
    expect(library.get(last.bookId)!.cover.source).toBe('placeholder');
    expect(JSON.stringify(events)).not.toContain(TEXT_KEY);
  });
});
describe('token & timing accounting reaches diagnostics', () => {
  it('reports the tokens a failed attempt already spent', async () => {
    config.update({ debugMode: true });
    let call = 0;
    chatJsonMock.mockImplementation(async (_api: unknown, _model: string, _messages: unknown, options: any) => {
      call += 1;
      if (call === 1) {
        options?.onUsage?.({ inputTokens: 1200, outputTokens: 800, cachedTokens: 600 });
        return outlineResponse;
      }
      throw new Error('fetch failed');
    });

    generator.start(request());
    const last = await settle();
    expect(last.phase).toBe('error');

    const summary = diagnostics.entries().find((e) => e.message === 'Failed — spend so far');
    expect(summary).toBeTruthy();
    expect(summary!.usage).toEqual({ inputTokens: 1200, outputTokens: 800, cachedTokens: 600, thinkingTokens: 0 });
    expect(summary!.durationMs).toBeGreaterThanOrEqual(0);

    const exported = diagnostics.exportPayload({ appVersion: '1.0.11', platform: 'darwin' });
    const entries = exported.entries as { message: string; cachedPercent?: number | null }[];
    expect(entries.find((e) => e.message === 'Failed — spend so far')!.cachedPercent).toBe(50);
  });

  it('carries total time, image count and book totals on a completed book', async () => {
    config.update({ debugMode: true });
    let call = 0;
    chatJsonMock.mockImplementation(async (_api: unknown, _model: string, _messages: unknown, options: any) => {
      call += 1;
      options?.onUsage?.({ inputTokens: 100, outputTokens: 50, cachedTokens: 25 });
      return call === 1 ? outlineResponse : storyResponse;
    });

    generator.start(request());
    const last = await settle();
    expect(last.phase).toBe('done');

    const done = diagnostics.entries().find((e) => e.message === 'Book complete')!;
    expect(done.durationMs).toBeGreaterThanOrEqual(0);
    expect(done.imageCount).toBe(5);
    expect(done.usage!.inputTokens).toBeGreaterThan(0);

    const imageEntries = diagnostics.entries().filter((e) => e.imageCount === 1);
    expect(imageEntries).toHaveLength(5);
    for (const entry of imageEntries) expect(entry.durationMs).toBeGreaterThanOrEqual(0);
  });
});
