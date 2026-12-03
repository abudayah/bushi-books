import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BookGenerator } from '../src/main/ai/generator';
import { generateImage } from '../src/main/ai/imageClient';
import { coverPrompt, outlineMessages, pagePrompt, storyMessages } from '../src/main/ai/prompts';
import { chatJson } from '../src/main/ai/textClient';
import { buildPdfHtml } from '../src/main/pdf/template';
import { ConfigStore, normalizeConfig, toSafeConfig } from '../src/main/store/configStore';
import { LibraryStore, normalizeBook } from '../src/main/store/libraryStore';
import { ProfileStore } from '../src/main/store/profileStore';
import { DiagnosticsStore } from '../src/main/store/diagnosticsStore';
import { StateStore } from '../src/main/store/stateStore';
import { loadSkills } from '../src/main/skills';
import {
  inventBushiCharacter,
  normalizeCharacters,
  resolveBookFormat,
  resolveIllustrationFrequency,
  resolvePageLayout,
  shouldIllustratePage,
} from '../src/shared/creative';
import type { Book, GenerateRequest, GenerationProgress, StoryCharacter } from '../src/shared/types';

vi.mock('../src/main/ai/textClient', () => ({ chatJson: vi.fn() }));
vi.mock('../src/main/ai/imageClient', () => ({ generateImage: vi.fn() }));

const chatJsonMock = chatJson as unknown as Mock;
const generateImageMock = generateImage as unknown as Mock;

let root = '';
let events: GenerationProgress[] = [];
let generator: BookGenerator;
let config: ConfigStore;
let library: LibraryStore;
let profileId = '';

const SAMPLE_CHARACTERS: StoryCharacter[] = [
  {
    id: 'c1',
    name: 'Zizo',
    role: 'main',
    type: 'human',
    appearance: 'bright teal tunic with a brass compass',
    personality: ['brave', 'curious'],
  },
  {
    id: 'c2',
    name: 'Bolt-7',
    role: 'friend',
    type: 'robot',
    appearance: 'round mint robot with glowing amber eyes',
    personality: ['funny', 'clever'],
  },
];

function makeRequest(overrides: Partial<GenerateRequest> = {}): GenerateRequest {
  return {
    profileId,
    title: 'The Coral Compass',
    idea: 'Zizo and Bolt-7 search for a singing pearl.',
    format: 'chapter',
    genre: 'adventure',
    language: 'en',
    pageCount: 6,
    age: 7,
    characters: SAMPLE_CHARACTERS,
    setting: 'underwater-kingdom',
    plot: 'hidden-treasure',
    illustrationFrequency: 'every-page',
    pageLayout: 'text-and-picture',
    ...overrides,
  };
}

async function settle(): Promise<GenerationProgress> {
  for (let i = 0; i < 400; i += 1) {
    const last = events[events.length - 1];
    if (last && (last.phase === 'done' || last.phase === 'error' || last.phase === 'cancelled')) return last;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('generation never settled');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bushi-creative-'));
  events = [];
  config = new ConfigStore(root);
  const profiles = new ProfileStore(root);
  library = new LibraryStore(root);
  profileId = profiles.create({ name: 'Bushi', age: 8, avatar: '🦊' }).id;
  generator = new BookGenerator({
    config,
    skills: () => loadSkills(fileURLToPath(new URL('../skills', import.meta.url))),
    library,
    profiles,
    state: new StateStore(root),
    diagnostics: new DiagnosticsStore(root, config),
    emit: (progress) => events.push(progress),
    safetyCheck: false,
  });
  config.update({ api: { apiKey: 'sk-test-creative-key' } });
  chatJsonMock.mockReset();
  generateImageMock.mockReset();
  generateImageMock.mockImplementation(async (_api: unknown, model: string) => ({
    buffer: Buffer.from('fake-img'),
    ext: 'png',
    model,
    transport: 'dashscope-multimodal',
  }));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('creative data models & backwards compatibility', () => {
  it('loads legacy config files without theme or uiLanguage cleanly with monochrome/en defaults', () => {
    writeFileSync(
      join(root, 'config.json'),
      JSON.stringify({ version: 2, api: { apiKey: 'sk-old' }, limits: { maxPages: 12, dailyBookLimit: null } }),
      'utf8',
    );
    const loaded = new ConfigStore(root).load();
    expect(loaded.theme).toBe('monochrome');
    expect(loaded.uiLanguage).toBe('en');
    expect(loaded.limits.maxPages).toBe(12);
    expect(toSafeConfig(loaded).theme).toBe('monochrome');
    expect(toSafeConfig(loaded).uiLanguage).toBe('en');
  });

  it('persists theme and uiLanguage independently of API/limits and rejects invalid values', () => {
    const store = new ConfigStore(root);
    store.update({ api: { apiKey: 'sk-keep' }, limits: { maxPages: 15, dailyBookLimit: 4 } });
    store.updatePreferences({ theme: 'ocean', uiLanguage: 'ar' });

    const reopened = new ConfigStore(root).load();
    expect(reopened.theme).toBe('ocean');
    expect(reopened.uiLanguage).toBe('ar');
    expect(reopened.api.apiKey).toBe('sk-keep');
    expect(reopened.limits.maxPages).toBe(15);

    const sanitized = normalizeConfig({ theme: 'neon-unknown', uiLanguage: 'fr' });
    expect(sanitized.theme).toBe('monochrome');
    // An already-saved accent theme must survive the new default.
    expect(normalizeConfig({ theme: 'classic' }).theme).toBe('classic');
    expect(sanitized.uiLanguage).toBe('en');
  });

  it('loads legacy books without creative fields and persists new creative fields cleanly', () => {
    const legacy = normalizeBook({
      id: 'legacy_1',
      title: 'Old Starter Book',
      author: 'Bushi',
      format: 'chapter',
      genre: 'adventure',
      language: 'en',
      age: 7,
      pageCount: 4,
      bundled: true,
      status: 'complete',
    })!;
    expect(legacy.bundled).toBe(true);
    expect(legacy.characters).toBeUndefined();
    expect(legacy.setting).toBeUndefined();
    expect(legacy.illustrationFrequency).toBeUndefined();

    const modern = normalizeBook({
      id: 'modern_1',
      title: 'Space Explorers',
      author: 'Zizo',
      format: 'graphic',
      genre: 'science',
      language: 'ar',
      age: 9,
      pageCount: 6,
      status: 'complete',
      characters: SAMPLE_CHARACTERS,
      setting: 'custom',
      customSetting: 'A floating treehouse above pink clouds',
      plot: 'solving-mystery',
      illustrationFrequency: 'every-2-3-pages',
      pageLayout: 'comic-book',
      comicPanelCount: 4,
    })!;
    library.save(modern);
    const reloaded = library.get('modern_1')!;
    expect(reloaded.characters).toHaveLength(2);
    expect(reloaded.characters?.[0].name).toBe('Zizo');
    expect(reloaded.setting).toBe('custom');
    expect(reloaded.customSetting).toBe('A floating treehouse above pink clouds');
    expect(reloaded.plot).toBe('solving-mystery');
    expect(reloaded.illustrationFrequency).toBe('every-2-3-pages');
    expect(reloaded.pageLayout).toBe('comic-book');
    expect(reloaded.comicPanelCount).toBe(4);
  });

  it('caps character lists at 4 and invents unique characters in EN and AR', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({
      id: `c${i}`,
      name: `Hero ${i + 1}`,
      role: 'friend',
      type: 'human',
      appearance: 'kind smile',
      personality: ['brave'],
    }));
    expect(normalizeCharacters(six)).toHaveLength(4);

    const enChar1 = inventBushiCharacter('en', [], 0);
    const enChar2 = inventBushiCharacter('en', [enChar1.name], 0);
    expect(enChar1.name).not.toBe(enChar2.name);

    const arChar = inventBushiCharacter('ar', [], 0);
    expect(arChar.name).toMatch(/[\u0600-\u06FF]/);
  });

  it('resolves layouts, formats, and illustration cadence deterministically', () => {
    expect(resolveBookFormat('comic-book', 'chapter', 7, 'adventure')).toBe('graphic');
    expect(resolveBookFormat('picture-book', 'graphic', 5, 'bedtime')).toBe('chapter');
    expect(resolvePageLayout('surprise-me', 'chapter', 4, 'bedtime')).toBe('picture-book');
    expect(resolveIllustrationFrequency('bushi-decides', 'chapter-book')).toBe('every-2-3-pages');
    expect(resolveIllustrationFrequency('bushi-decides', 'picture-book')).toBe('every-page');

    // every-2-3-pages cadence
    const pages6 = [1, 2, 3, 4, 5, 6].filter((p) => shouldIllustratePage(p, 6, 'every-2-3-pages'));
    expect(pages6).toEqual([1, 3, 5]);
    const pages8 = [1, 2, 3, 4, 5, 6, 7, 8].filter((p) => shouldIllustratePage(p, 8, 'every-2-3-pages'));
    expect(pages8).toEqual([1, 4, 7]);
    expect([1, 2, 3, 4].some((p) => shouldIllustratePage(p, 4, 'cover-only'))).toBe(false);
  });
});

describe('creative prompt generation', () => {
  it('passes characters, setting, plot, layout, and comic panel count into outline, story, cover, and page prompts', () => {
    const req = makeRequest({
      format: 'graphic',
      pageLayout: 'comic-book',
      comicPanelCount: 4,
      setting: 'custom',
      customSetting: 'A glass library orbiting Saturn',
      plot: 'solving-mystery',
      illustrationFrequency: 'every-2-3-pages',
    });

    const outlinePrompt = outlineMessages(req, 'Bushi', { skills: '', steering: [] })[1].content;
    expect(outlinePrompt).toContain('Zizo');
    expect(outlinePrompt).toContain('bright teal tunic with a brass compass');
    expect(outlinePrompt).toContain('Bolt-7');
    expect(outlinePrompt).toContain('friendly robot');
    expect(outlinePrompt).toContain('brave, curious');
    expect(outlinePrompt).toContain('A glass library orbiting Saturn');
    expect(outlinePrompt).toContain('solving a fun kid-friendly mystery');
    expect(outlinePrompt).toContain('4 panels per page');

    const book: Book = normalizeBook({
      id: 'b_comic',
      title: 'Saturn Library Mystery',
      author: 'Bushi',
      format: 'graphic',
      genre: 'science',
      language: 'en',
      age: 8,
      pageCount: 6,
      outline: 'Zizo and Bolt-7 follow glowing stardust clues.',
      bible: {
        setting: 'A glass library orbiting Saturn',
        style: 'clean 2D cartoon',
        palette: ['#8B5CF6', '#FFD147'],
        characters: [{ name: 'Zizo', description: 'human, bright teal tunic with a brass compass' }],
      },
      characters: SAMPLE_CHARACTERS,
      setting: 'custom',
      customSetting: 'A glass library orbiting Saturn',
      plot: 'solving-mystery',
      illustrationFrequency: 'every-2-3-pages',
      pageLayout: 'comic-book',
      comicPanelCount: 4,
      pages: [
        { index: 1, title: 'Clue One', text: 'Sparkles on the floor', panels: [], image: { file: null, prompt: 'Zizo finds glowing stardust', source: 'none', model: null } },
      ],
    })!;

    const storyPrompt = storyMessages(
      book,
      [
        { title: 'Clue One', beat: 'Zizo spots stardust' },
        { title: 'Clue Two', beat: 'Bolt-7 scans the bookshelf' },
      ],
      1,
      { skills: '', steering: [] },
      '',
    )[1].content;
    expect(storyPrompt).toContain('exactly 4 panels');
    expect(storyPrompt).toContain('solving a fun kid-friendly mystery');
    expect(storyPrompt).toContain('Bolt-7');
    expect(storyPrompt).toContain('[text-only page');

    const cover = coverPrompt(book);
    expect(cover).toContain('Zizo');
    expect(cover).toContain('Bolt-7');
    expect(cover).toContain('bright teal tunic with a brass compass');

    const comicPage = pagePrompt(book, book.pages[0]);
    expect(comicPage).toContain('Horizontal 4:3 comic page divided into EXACTLY 4 clean, distinct cartoon panels');
    expect(comicPage).toContain('ZERO speech bubbles');
    expect(comicPage).toContain('no text of any kind');
    expect(comicPage).toContain('Zizo');
  });
});

describe('illustration frequency skipping during BookGenerator execution', () => {
  function mockOutlineAndStory(pageCount: number) {
    const pages = Array.from({ length: pageCount }, (_, i) => ({
      title: `Page ${i + 1}`,
      text: `Moment ${i + 1} in the underwater kingdom.`,
      panels: [
        { speaker: 'Zizo', text: 'Look there!', caption: 'Deep under the sea' },
        { speaker: 'Bolt-7', text: 'Beep boop!', caption: '' },
      ],
      visualIntensity: 'normal' as const,
      visual: { kind: 'generated-full' as const, prompt: `Moment ${i + 1} in the underwater kingdom` },
    }));
    chatJsonMock.mockImplementation(async () => ({
      title: 'The Coral Compass',
      bookTheme: {
        presetId: 'oceanic',
        ageTier: '5-8',
        artStylePrompt: '2D cartoon storybook',
      },
      styleBible: {
        setting: 'bright underwater coral kingdom',
        style: '2D cartoon storybook',
        palette: ['#0284C7', '#5EEAD4'],
        characters: [{ name: 'Zizo', description: 'wearing bright teal tunic' }],
      },
      pages,
    }));
  }

  it('skips ALL interior page image API calls when illustrationFrequency is cover-only', async () => {
    mockOutlineAndStory(4);
    const { bookId } = generator.start(
      makeRequest({ pageCount: 4, illustrationFrequency: 'cover-only', pageLayout: 'chapter-book' }),
    );
    const final = await settle();
    expect(final.phase).toBe('done');
    // Exactly 1 image API call: ONLY the cover!
    expect(generateImageMock).toHaveBeenCalledTimes(1);

    const saved = library.get(bookId)!;
    expect(saved.cover.source).toBe('ai');
    expect(saved.cover.file).toBeTruthy();
    expect(saved.pages).toHaveLength(4);
    for (const page of saved.pages) {
      expect(page.image.file).toBeNull();
      expect(page.image.source).toBe('none');
    }

    // PDF renders text-only pages cleanly with zero broken placeholders
    const html = buildPdfHtml(saved);
    expect(html).toContain('class="sheet story text-only"');
    expect(html).not.toContain('Illustration coming soon');
  });

  it('only calls the image API on milestone pages for every-2-3-pages', async () => {
    mockOutlineAndStory(6);
    const { bookId } = generator.start(
      makeRequest({ pageCount: 6, illustrationFrequency: 'every-2-3-pages', pageLayout: 'text-and-picture' }),
    );
    const final = await settle();
    expect(final.phase).toBe('done');
    // Cover (1) + pages 1, 3, 5 (3) = 4 image API calls instead of 7!
    expect(generateImageMock).toHaveBeenCalledTimes(4);

    const saved = library.get(bookId)!;
    expect(saved.pages[0].image.file).toBeTruthy(); // page 1
    expect(saved.pages[1].image.file).toBeNull();   // page 2 skipped
    expect(saved.pages[2].image.file).toBeTruthy(); // page 3
    expect(saved.pages[3].image.file).toBeNull();   // page 4 skipped
    expect(saved.pages[4].image.file).toBeTruthy(); // page 5
    expect(saved.pages[5].image.file).toBeNull();   // page 6 skipped
  });

  it('generates ONE composed image per comic page even when comicPanelCount is 4', async () => {
    mockOutlineAndStory(4);
    const { bookId } = generator.start(
      makeRequest({
        pageCount: 4,
        illustrationFrequency: 'every-page',
        pageLayout: 'comic-book',
        comicPanelCount: 4,
      }),
    );
    const final = await settle();
    expect(final.phase).toBe('done');
    // Cover (1) + 4 comic pages (1 composed illustration each, NOT 4 per page!) = 5 total
    expect(generateImageMock).toHaveBeenCalledTimes(5);
    const saved = library.get(bookId)!;
    expect(saved.format).toBe('graphic');
    expect(saved.comicPanelCount).toBe(4);
    // Child-defined characters are guaranteed in bible.characters
    expect(saved.bible.characters.some((c) => c.name === 'Zizo')).toBe(true);
    expect(saved.bible.characters.some((c) => c.name === 'Bolt-7')).toBe(true);
  });

  it('honors the single-pass visual plan on bushi-decides and sends full cartoon pagePrompt on initial generation', async () => {
    chatJsonMock.mockImplementation(async () => ({
      title: 'The Quiet Garden',
      bookTheme: {
        presetId: 'midnight-lantern',
        ageTier: '5-8',
        artStylePrompt: '2D cartoon storybook with warm lantern glow',
      },
      styleBible: {
        setting: 'a cozy moonlit garden',
        style: '2D cartoon storybook illustration',
        palette: ['#172554', '#FBBF24'],
        characters: [{ name: 'Zizo', description: 'wearing bright teal tunic', visualAnchor: 'cheerful 7-year-old in bright teal long-sleeved tunic' }],
      },
      pages: [
        {
          title: 'Page 1',
          text: 'Zizo stepped into the garden.',
          panels: [],
          visualIntensity: 'dramatic',
          visual: { kind: 'generated-full', prompt: 'Zizo holding a lantern in the moonlit garden', aspectRatio: '3:4' },
        },
        {
          title: 'Page 2',
          text: 'Whoosh went the wind!',
          panels: [],
          visualIntensity: 'dramatic',
          visual: { kind: 'typographic', emphasis: 'sound-effect', highlightText: 'WHOOSH!' },
        },
        {
          title: 'Page 3',
          text: 'Zizo spotted a glowing firefly.',
          panels: [],
          visualIntensity: 'normal',
          visual: { kind: 'generated-spot', prompt: 'A glowing cartoon firefly on a leaf' },
        },
        {
          title: 'Page 4',
          text: 'All was calm.',
          panels: [],
          visualIntensity: 'quiet',
          visual: { kind: 'ambient', mood: 'quiet', motif: 'stars' },
        },
      ],
    }));

    const { bookId } = generator.start(
      makeRequest({
        pageCount: 4,
        illustrationFrequency: 'bushi-decides',
        pageLayout: 'picture-book',
      }),
    );
    const final = await settle();
    expect(final.phase).toBe('done');

    // Cover (1) + Page 1 (generated-full) + Page 3 (generated-spot) = 3 image calls (Pages 2 & 4 skipped!)
    expect(generateImageMock).toHaveBeenCalledTimes(3);

    // Page image prompt uses full pagePrompt() with 2D cartoon-only guard & NO_TEXT_RULE, not bare raw prompt
    const pageImageCallPrompts = generateImageMock.mock.calls.slice(1).map((call) => String(call[2]));
    for (const p of pageImageCallPrompts) {
      expect(p).toMatch(/2D cartoon/i);
      expect(p).toMatch(/NO photorealism/i);
      expect(p).toMatch(/no text, letters/i);
    }

    // Reloaded book preserves bookTheme, visual, and visualIntensity
    const saved = library.get(bookId)!;
    expect(saved.illustrationFrequency).toBe('bushi-decides');
    expect(saved.bookTheme?.presetId).toBe('midnight-lantern');
    expect(saved.pages[0].visual?.kind).toBe('generated-full');
    expect(saved.pages[0].visualIntensity).toBe('dramatic');
    expect(saved.pages[1].visual?.kind).toBe('typographic');
    expect(saved.pages[1].image.file).toBeNull();
    expect(saved.pages[2].visual?.kind).toBe('generated-spot');
    expect(saved.pages[2].image.file).toBeTruthy();
    expect(saved.pages[3].visual?.kind).toBe('ambient');
    expect(saved.pages[3].image.file).toBeNull();
  });
});
