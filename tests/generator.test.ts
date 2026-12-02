import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BookGenerator } from '../src/main/ai/generator';
import { ConfigStore } from '../src/main/store/configStore';
import { LibraryStore } from '../src/main/store/libraryStore';
import { ProfileStore } from '../src/main/store/profileStore';
import { DiagnosticsStore } from '../src/main/store/diagnosticsStore';
import { StateStore } from '../src/main/store/stateStore';
import { loadSkills } from '../src/main/skills';
import type { GenerationProgress, GenerateRequest } from '../src/shared/types';
import { fileURLToPath } from 'node:url';

let root = '';
let events: GenerationProgress[] = [];
let generator: BookGenerator;
let profiles: ProfileStore;
let library: LibraryStore;
let config: ConfigStore;
let profileId = '';

const request = (overrides: Partial<GenerateRequest> = {}): GenerateRequest => ({
  profileId,
  title: 'The Sleepy Moon',
  idea: '',
  format: 'chapter',
  genre: 'bedtime',
  language: 'en',
  pageCount: 8,
  age: 7,
  ...overrides,
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-gen-'));
  events = [];
  config = new ConfigStore(root);
  profiles = new ProfileStore(root);
  library = new LibraryStore(root);
  profileId = profiles.create({ name: 'Layla', age: 6, avatar: '🦊' }).id;
  generator = new BookGenerator({
    config,
    skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
    library,
    profiles,
    state: new StateStore(root),
    diagnostics: new DiagnosticsStore(root, config),
    emit: (progress) => events.push(progress),
  });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 120));

describe('BookGenerator lifecycle', () => {
  it('requires a real profile and invents a placeholder title when blank', () => {
    expect(() => generator.start(request({ profileId: 'nobody' }))).toThrow(/reader profile/);
    const { bookId } = generator.start(request({ title: '   ' }));
    expect(library.get(bookId)?.title).toBe('A story for you');
  });

  it('hard-caps the page count at 25 and uses the profile name as author', () => {
    const { bookId } = generator.start(request({ pageCount: 90 }));
    const book = library.get(bookId)!;
    expect(book.pageCount).toBe(25);
    expect(book.author).toBe('Layla');
  });

  it('honours Dad’s lower page ceiling', () => {
    config.update({ limits: { maxPages: 6, dailyBookLimit: null } });
    const { bookId } = generator.start(request({ pageCount: 20 }));
    expect(library.get(bookId)!.pageCount).toBe(6);
  });

  it('saves the book shell immediately so progress is never lost', () => {
    const { bookId } = generator.start(request());
    expect(library.get(bookId)).not.toBeNull();
    expect(events[0].phase).toBe('queued');
  });

  it('fails gracefully with a friendly message when no API key is set', async () => {
    const { bookId } = generator.start(request());
    await settle();
    const last = events[events.length - 1];
    expect(last.phase).toBe('error');
    expect(last.error).toMatch(/Ask Dad to add it in Settings/);
    expect(library.get(bookId)!.status).toBe('failed');
  });

  it('enforces the optional daily book limit', () => {
    config.update({ limits: { maxPages: 25, dailyBookLimit: 1 } });
    generator.start(request());
    expect(() => generator.start(request())).toThrow(/limit/);
  });

  it('reports unknown jobs as not cancellable', () => {
    expect(generator.cancel('job_does_not_exist')).toBe(false);
  });

  it('rejects regenerating a book or page that does not exist', async () => {
    await expect(generator.regenerate('missing', null)).rejects.toThrow(/not in the library/);
    const { bookId } = generator.start(request());
    await expect(generator.regenerate(bookId, 99)).rejects.toThrow(/already|finish/i);
    await settle();
    await expect(generator.regenerate(bookId, 99)).rejects.toThrow(/page does not exist/);
  });
});

describe('Retry keeps the prompts and the paid outline', () => {
  it('re-runs the same book id without creating a second library entry', async () => {
    const { bookId } = generator.start(request({ idea: 'a lantern that whispers', title: 'The Whispering Lantern' }));
    await settle();
    expect(library.get(bookId)!.status).toBe('failed');

    events = [];
    const retried = generator.retry(bookId);
    expect(retried.bookId).toBe(bookId);
    expect(retried.jobId).not.toBe('');
    expect(library.list().filter((b) => b.id === bookId)).toHaveLength(1);
    expect(library.get(bookId)!.idea).toBe('a lantern that whispers');
    expect(events[0].phase).toBe('queued');
    await settle();
  });

  it('does not consume another daily book slot', async () => {
    config.update({ limits: { maxPages: 25, dailyBookLimit: 1 } });
    const { bookId } = generator.start(request());
    await settle();
    expect(() => generator.start(request())).toThrow(/limit/);
    expect(() => generator.retry(bookId)).not.toThrow();
    await settle();
  });

  it('refuses unknown, bundled, finished and already-running books', async () => {
    expect(() => generator.retry('missing')).toThrow(/not in the library/);

    const { bookId } = generator.start(request());
    expect(() => generator.retry(bookId)).toThrow(/already being written/);
    await settle();

    library.save({ ...library.get(bookId)!, status: 'complete' });
    expect(() => generator.retry(bookId)).toThrow(/already finished/);

    library.save({ ...library.get(bookId)!, status: 'failed', bundled: true });
    expect(() => generator.retry(bookId)).toThrow(/Starter books/);
  });

  it('reuses saved beats instead of paying for a second outline', async () => {
    config.update({ api: { apiKey: 'sk-test' } });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => { throw new Error('fetch failed'); }) as typeof fetch;
    const { bookId } = generator.start(request());
    await settle();
    const failed = library.get(bookId)!;
    library.save({
      ...failed,
      status: 'failed',
      outline: 'A lantern learns to share its light.',
      beats: [
        { title: 'Page 1', beat: 'The lantern wakes.' },
        { title: 'Page 2', beat: 'It meets a moth.' },
      ],
    });

    events = [];
    generator.retry(bookId);
    await settle();
    const titles = events.flatMap((e) => e.debugLog.map((d) => d.title));
    expect(titles).toContain('Reusing the saved outline');
    expect(titles).not.toContain('Outline & Style Bible request');
    globalThis.fetch = originalFetch;
  });

  it('falls back to a fresh outline when the saved plan is missing', async () => {
    config.update({ api: { apiKey: 'sk-test' } });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => { throw new Error('fetch failed'); }) as typeof fetch;
    const { bookId } = generator.start(request());
    await settle();
    events = [];
    generator.retry(bookId);
    await settle();
    const titles = events.flatMap((e) => e.debugLog.map((d) => d.title));
    expect(titles).not.toContain('Reusing the saved outline');
    expect(titles).toContain('Single-pass story planner request');
    globalThis.fetch = originalFetch;
  });

  it('blames the connection, not the API key, when every model fails at the network level', async () => {
    config.update({ api: { apiKey: 'sk-test' } });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => { throw new Error('fetch failed'); }) as typeof fetch;
    const { bookId } = generator.start(request());
    await settle();
    const last = events[events.length - 1];
    expect(last.phase).toBe('error');
    expect(last.error).toMatch(/internet connection dropped/i);
    expect(last.error).toMatch(/Retry/);
    expect(last.error).not.toMatch(/API key/);
    expect(library.get(bookId)!.status).toBe('failed');
    globalThis.fetch = originalFetch;
  });

  it('keeps beats through a save/load round trip and drops malformed ones', () => {
    const { bookId } = generator.start(request());
    const book = library.get(bookId)!;
    library.save({ ...book, beats: [{ title: 'P1', beat: 'Wake up', layout: 'top-banner' }] });
    expect(library.get(bookId)!.beats).toEqual([{ title: 'P1', beat: 'Wake up', layout: 'top-banner' }]);

    library.save({ ...library.get(bookId)!, beats: [{ title: 'P1' } as never] });
    expect(library.get(bookId)!.beats).toBeUndefined();
  });
});