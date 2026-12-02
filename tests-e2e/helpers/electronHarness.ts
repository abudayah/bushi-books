import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { LibraryStore } from '../../src/main/store/libraryStore';
import type { Book, BookImage, BookLanguage } from '../../src/shared/types';

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const CLOUD_BASE = 'https://cloud.e2e.example.com';
export const INSTALL_TOKEN = 'bb_inst_e2e_test_token';

/** Valid 1x1 PNG image so extFromBase64 detects 'png' and LibraryStore persists assets cleanly. */
export const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
export const PNG_1X1_ALT_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export interface CapabilitiesMap {
  canGenerateStories: boolean;
  canTranscribeVoice: boolean;
  canGenerateImages: boolean;
  canRegenerateImages: boolean;
  canUseReadAloud: boolean;
  canPreviewVoices: boolean;
  developerModeEnabled: boolean;
}

export const ALL_CAPABILITIES: CapabilitiesMap = {
  canGenerateStories: true,
  canTranscribeVoice: true,
  canGenerateImages: true,
  canRegenerateImages: true,
  canUseReadAloud: true,
  canPreviewVoices: true,
  developerModeEnabled: false,
};

export interface RecordedCloudCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

export interface MockCloudOptions {
  capabilities?: Partial<CapabilitiesMap>;
  failFeedbackStatus?: number;
  failFeedbackTimes?: number;
  imageBase64Sequence?: string[];
}

export function createTempUserData(prefix = 'bushi-e2e-'): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return {
    dir,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => (map.has(key) ? (map.get(key) ?? null) : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
}

export function createThrowingStorage() {
  return {
    getItem: (_key: string): string | null => {
      throw new Error('SecurityError: storage disabled');
    },
    setItem: (_key: string, _value: string): void => {
      throw new Error('SecurityError: storage disabled');
    },
  };
}

export function makeBookFixture(overrides: Partial<Book> = {}): Book {
  const id = overrides.id ?? 'book-e2e-1';
  const language: BookLanguage = overrides.language ?? 'en';
  const pages = overrides.pages ?? [
    {
      index: 1,
      title: language === 'ar' ? 'الصفحة الأولى' : 'Page One',
      text: language === 'ar' ? 'كان يا ما كان في غابة مشمسة.' : 'Once upon a time in a sunlit meadow.',
      panels: [],
      image: {
        file: 'assets/page-01.png',
        prompt: 'A friendly fox under a lantern tree',
        source: 'ai',
        model: 'wan2.6-image',
        aspect: '1:1',
      },
    },
    {
      index: 2,
      title: language === 'ar' ? 'الصفحة الثانية' : 'Page Two',
      text: language === 'ar' ? 'وجد الثعلب مفتاحاً ذهبياً صغيراً.' : 'The little fox found a glowing brass key.',
      panels: [],
      image: {
        file: 'assets/page-02.png',
        prompt: 'A glowing brass key on moss',
        source: 'ai',
        model: 'wan2.6-image',
        aspect: '1:1',
      },
    },
    {
      index: 3,
      title: language === 'ar' ? 'الصفحة الثالثة' : 'Page Three',
      text: language === 'ar' ? 'فتح الباب السري إلى مكتبة الغابة.' : 'It opened the secret door to the forest library.',
      panels: [],
      image: {
        file: 'assets/page-03.png',
        prompt: 'A cozy treehouse library filled with books',
        source: 'ai',
        model: 'wan2.6-image',
        aspect: '1:1',
      },
    },
  ];

  return {
    schemaVersion: 1,
    id,
    profileId: overrides.profileId ?? 'profile-1',
    title: overrides.title ?? (language === 'ar' ? 'مغامرة الثعلب الصغير' : 'The Little Fox Adventure'),
    idea: overrides.idea ?? 'A curious fox discovers a forest library',
    author: overrides.author ?? 'Layla',
    format: overrides.format ?? 'chapter',
    genre: overrides.genre ?? 'adventure',
    language,
    age: overrides.age ?? 7,
    pageCount: overrides.pageCount ?? pages.length,
    favorite: overrides.favorite ?? false,
    bundled: overrides.bundled ?? false,
    status: overrides.status ?? 'complete',
    createdAt: overrides.createdAt ?? '2026-01-01T00:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-01-01T00:00:00.000Z',
    outline: overrides.outline ?? 'A fox finds a key and opens a library.',
    bible: overrides.bible ?? {
      setting: 'Sunlit woodland',
      palette: ['#F4C430', '#2E6F40'],
      style: 'Warm storybook watercolor',
      characters: [{ name: 'Pip', description: 'Small orange fox', visualAnchor: 'orange fox in green scarf' }],
    },
    cover: overrides.cover ?? {
      file: 'assets/cover.png',
      prompt: 'Storybook cover of a fox holding a lantern',
      source: 'ai',
      model: 'wan2.6-image',
      aspect: '3:4',
    },
    pages,
    modelsUsed: overrides.modelsUsed ?? { story: 'qwen3.8-flash', cover: 'wan2.6-image', page: 'wan2.6-image' },
    warnings: overrides.warnings ?? [],
  };
}

export function seedBookInLibrary(rootDir: string, overrides: Partial<Book> = {}): Book {
  const library = new LibraryStore(rootDir);
  const fixture = makeBookFixture(overrides);
  const seedBytes = Buffer.from(PNG_1X1_BASE64, 'base64');
  if (fixture.cover.file) {
    library.writeAsset(fixture.id, fixture.cover.file.replace(/^assets\//, ''), seedBytes);
  }
  for (const page of fixture.pages) {
    if (page.image.file) {
      library.writeAsset(fixture.id, page.image.file.replace(/^assets\//, ''), seedBytes);
    }
  }
  return library.save(fixture);
}

export function installMockCloudFetch(options: MockCloudOptions = {}): RecordedCloudCall[] {
  const calls: RecordedCloudCall[] = [];
  const capabilities: CapabilitiesMap = { ...ALL_CAPABILITIES, ...options.capabilities };
  let remainingFeedbackFailures = options.failFeedbackTimes ?? (options.failFeedbackStatus ? Number.POSITIVE_INFINITY : 0);
  let imageCursor = 0;
  const imageSeq = options.imageBase64Sequence ?? [PNG_1X1_ALT_BASE64, PNG_1X1_BASE64];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawHeaders)) {
      headers[k.toLowerCase()] = String(v);
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ url, method, headers, body });

    const json = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });

    if (url.endsWith('/activate')) {
      return json({
        installationId: 'inst_e2e_1',
        token: INSTALL_TOKEN,
        displayName: (body?.displayName as string) ?? 'Family',
        activationGroupId: 'grp_e2e_1',
        capabilities,
      });
    }
    if (url.endsWith('/config')) {
      return json({ config: { version: 2, capabilities }, quota: null });
    }
    if (url.endsWith('/feedback')) {
      if (options.failFeedbackStatus && remainingFeedbackFailures > 0) {
        remainingFeedbackFailures -= 1;
        return json({ error: { code: 'server_error', message: 'Upstream feedback failure' } }, options.failFeedbackStatus);
      }
      return json({ ok: true, id: `fb_${calls.length}` }, 201);
    }
    if (url.endsWith('/events')) {
      return json({ accepted: Array.isArray(body?.events) ? body.events.length : 0 });
    }
    if (url.endsWith('/generate')) {
      const task = body?.task;
      if (task === 'safety') {
        return json({ text: JSON.stringify({ safe: true, issues: [] }), model: 'qwen-safety-test', quota: null });
      }
      if (task === 'cover' || task === 'page_image') {
        const b64 = imageSeq[imageCursor % imageSeq.length];
        imageCursor += 1;
        return json({
          b64_json: b64,
          model: 'wan2.6-image-e2e',
          quota: null,
        });
      }
      return json({ text: 'ok', model: 'qwen-test', quota: null });
    }

    throw new Error(`Unexpected mock cloud URL: ${url}`);
  }) as typeof fetch;

  return calls;
}

export type ImageUrlFn = (bookId: string, image: BookImage | null | undefined, version?: string) => string | null;

export async function loadRendererApi(): Promise<{ imageUrl: ImageUrlFn }> {
  if (!('window' in globalThis)) {
    (globalThis as Record<string, unknown>).window = { bushi: {} };
  }
  const mod = await import('../../src/renderer/lib/api');
  return { imageUrl: mod.imageUrl as ImageUrlFn };
}

export async function loadSharedReaderFeedbackModule(): Promise<{
  path: string;
  exists: boolean;
  mod: Record<string, unknown> | null;
}> {
  const path = join(REPO_ROOT, 'src/shared/readerFeedback.ts');
  if (!existsSync(path)) {
    return { path, exists: false, mod: null };
  }
  const built = esbuild.buildSync({
    entryPoints: [path],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node22',
  });
  const code = built.outputFiles[0]?.text ?? '';
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  const mod = (await import(dataUrl)) as Record<string, unknown>;
  return { path, exists: true, mod };
}
