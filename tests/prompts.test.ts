import { describe, expect, it } from 'vitest';
import { compactVisualAnchor, coverPrompt, outlineMessages, pagePrompt, storyMessages } from '../src/main/ai/prompts';
import { ageStyle } from '../src/shared/limits';
import { normalizeBook } from '../src/main/store/libraryStore';
import type { Book } from '../src/shared/types';

function book(overrides: Partial<Book> = {}): Book {
  const base = normalizeBook({
    id: 'b1',
    title: 'The Sleepy Moon',
    author: 'Layla',
    language: 'en',
    pageCount: 4,
    outline: 'A small fox helps the moon find its way back to bed.',
    bible: {
      setting: 'a starry hillside',
      style: 'warm 2D gouache storybook illustration',
      palette: ['#FFD166', '#118AB2'],
      characters: [
        {
          name: 'Layla',
          description: 'curious 11-year-old girl',
          visualAnchor: '11-year-old girl, bright mustard-yellow cotton headscarf, teal long-sleeved tunic, brown boots, brass lantern',
        },
        {
          name: 'Grandmother',
          description: 'wise grandmother',
          visualAnchor: '68-year-old woman, warm saffron-gold headscarf, forest-green long dress, woven basket',
        },
      ],
    },
    pages: [{ index: 1, title: 'One', text: 'Layla holds her lantern on the hill.', panels: [], layout: 'chapter-opener', image: { file: null, source: 'none' } }],
  })!;
  return { ...base, ...overrides };
}

describe('cover illustration prompt', () => {
  it('forbids every kind of lettering in any language including Arabic and forbids borders/matting', () => {
    const prompt = coverPrompt(book()).toLowerCase();
    for (const banned of ['no text', 'no title', 'no letters', 'no arabic script', 'no numbers', 'no watermark', 'no signature', 'no decorative border', 'no letterboxing']) {
      expect(prompt).toContain(banned);
    }
    expect(prompt).toContain('any language or script');
    expect(prompt).toContain('vertical 3:4 portrait');
  });

  it('asks for a simple uncluttered composition with 1 to 2 characters and safe margins', () => {
    const prompt = coverPrompt(book()).toLowerCase();
    expect(prompt).toContain('simple');
    expect(prompt).toContain('uncluttered');
    expect(prompt).toContain('1 to 2 characters');
    expect(prompt).toContain('12-15%');
    expect(prompt).toContain('55–70% of the canvas height');
    expect(prompt).toContain('fully illustrated');
  });

  it('front-loads locked character visualAnchors on the cover and prioritizes the main hero', () => {
    const b = book({
      characters: [
        { id: 'c1', name: 'Grandmother', role: 'family', type: 'human', appearance: 'saffron-gold headscarf', personality: ['wise'] },
        { id: 'c2', name: 'Tariq', role: 'main', type: 'human', appearance: 'navy vest, red cap', personality: ['brave'] },
      ],
      bible: {
        ...book().bible,
        characters: [
          { name: 'Grandmother', description: 'wise grandmother', visualAnchor: '68-year-old woman, warm saffron-gold headscarf, forest-green long dress' },
          { name: 'Sidekick', description: 'clever fox', visualAnchor: 'small orange fox, green bandana' },
          { name: 'Tariq', description: 'brave boy', visualAnchor: '9-year-old boy, curly dark hair, navy long-sleeved vest, red cap, wooden compass' },
        ],
      },
    });
    const prompt = coverPrompt(b);
    const featuredIdx = prompt.indexOf('Featured characters');
    const compositionIdx = prompt.indexOf('Composition:');
    expect(featuredIdx).toBeGreaterThan(-1);
    expect(featuredIdx).toBeLessThan(compositionIdx);
    expect(prompt).toContain('Tariq (9-year-old boy, curly dark hair, navy long-sleeved vest, red cap, wooden compass)');
    expect(prompt).not.toContain('Sidekick');
  });

  it('keeps page illustrations wordless and layout-matched across all 5 layouts', () => {
    const opener = pagePrompt(book(), { ...book().pages[0], layout: 'chapter-opener' }).toLowerCase();
    expect(opener).toContain('no text');
    expect(opener).toContain('no letters');
    expect(opener).toContain('horizontal 4:3');

    const splitLeft = pagePrompt(book(), { ...book().pages[0], layout: 'split-left' }).toLowerCase();
    expect(splitLeft).toContain('vertical 3:4 portrait');

    const banner = pagePrompt(book(), { ...book().pages[0], layout: 'top-banner' }).toLowerCase();
    expect(banner).toContain('wide horizontal 3:2 panoramic');

    const comicTwo = pagePrompt(book({ format: 'graphic' }), {
      ...book().pages[0],
      layout: 'comic-strip',
      panels: [
        { speaker: 'Layla', text: 'Look!', caption: '' },
        { speaker: 'Grandmother', text: 'Stay close.', caption: '' },
      ],
    }).toLowerCase();
    expect(comicTwo).toContain('exactly 2 equal side-by-side panels');
    expect(comicTwo).toContain('zero empty or blank boxes');
    expect(comicTwo).toContain('zero speech bubbles');

    const comicThree = pagePrompt(book({ format: 'graphic' }), {
      ...book().pages[0],
      layout: 'comic-strip',
      panels: [
        { speaker: 'Layla', text: 'One', caption: '' },
        { speaker: 'Grandmother', text: 'Two', caption: '' },
        { speaker: 'Layla', text: 'Three!', caption: '', sfx: 'CRACK!' },
      ],
    }).toLowerCase();
    expect(comicThree).toContain('exactly 3 panels');
    expect(comicThree).toContain('zero 4th panel');
  });

  it('injects locked visualAnchor for scene characters and avoids summoning absent cast', () => {
    const b = book();
    const soloPage = {
      ...b.pages[0],
      text: 'Layla lifted her brass lantern.',
      image: { ...b.pages[0].image, prompt: 'Layla stands alone on the ridge.' },
    };
    const prompt = pagePrompt(b, soloPage);
    expect(prompt).toContain('bright mustard-yellow cotton headscarf');
    expect(prompt).not.toContain('saffron-gold headscarf');
  });
});

describe('per-page word budget fits a real book page', () => {
  const upper = (age: number) => Number(ageStyle(age).wordsPerPage.split('-')[1]);

  it('gives middle-grade readers richer prose while staying within single-page A4 limits', () => {
    expect(upper(7)).toBeLessThanOrEqual(95);
    expect(upper(9)).toBeLessThanOrEqual(95);
    expect(upper(11)).toBeGreaterThanOrEqual(120);
    expect(upper(12)).toBeLessThanOrEqual(135);
  });

  it('still scales up with age', () => {
    expect(upper(11)).toBeGreaterThan(upper(7));
    expect(upper(7)).toBeGreaterThan(Number(ageStyle(5).wordsPerPage.split('-')[1]));
  });
});

describe('outline and story prompt craft', () => {
  it('asks Bushi to invent a Title-Cased English title when blank and requests layouts + visualAnchor', () => {
    const messages = outlineMessages({
      profileId: 'p1',
      title: 'A story for you',
      idea: 'A tiny turtle who wants to visit the moon',
      format: 'chapter',
      genre: 'adventure',
      language: 'en',
      pageCount: 4,
      age: 6,
    }, 'Layla', { skills: '', steering: [] }, true);
    const prompt = messages[1].content;
    expect(prompt).toContain('Title-Cased English title');
    expect(prompt).toContain('"visualAnchor"');
    expect(prompt).toContain('"layout"');
    expect(prompt).toContain('A tiny turtle who wants to visit the moon');
  });

  it('enforces strict Arabic title language lock on Arabic books', () => {
    const messages = outlineMessages({
      profileId: 'p1',
      title: 'قصة جميلة',
      idea: 'layla and the wolf in the forest',
      format: 'graphic',
      genre: 'adventure',
      language: 'ar',
      pageCount: 6,
      age: 11,
    }, 'Anas', { skills: '', steering: [] }, true);
    const prompt = messages[1].content;
    expect(prompt).toContain('Arabic script');
    expect(prompt).toContain('NEVER English or Latin letters');
    expect(prompt).toContain('comic-strip');
  });

  it('passes planned layout and aspect ratio into storyMessages', () => {
    const b = book();
    const msgs = storyMessages(
      b,
      [
        { title: 'Opening', beat: 'Jim finds the map', layout: 'chapter-opener' },
        { title: 'The Harbor', beat: 'Ship sets sail', layout: 'top-banner' },
      ],
      1,
      { skills: '', steering: [] },
      '',
    );
    expect(msgs[1].content).toContain('[layout: chapter-opener, image aspect: 4:3]');
    expect(msgs[1].content).toContain('[layout: top-banner, image aspect: 3:2]');
    expect(msgs[1].content).toContain('bright mustard-yellow cotton headscarf');
  });

  it('enforces compact 25-40 word Character Bible visual anchors and integrates creative studio fields with prefix-cache ordering', () => {
    const outline = outlineMessages(
      {
        profileId: 'p1',
        title: 'The Desert Observatory',
        idea: 'A young astronomer charts a comet over red dunes',
        format: 'chapter',
        genre: 'science',
        language: 'en',
        pageCount: 6,
        age: 10,
        setting: 'desert-adventure',
        plot: 'solving-mystery',
        pageLayout: 'text-and-picture',
        characters: [
          {
            id: 'c1',
            name: 'Noor',
            role: 'main',
            type: 'human',
            appearance: 'indigo scarf, cream long-sleeved tunic, brass astrolabe',
            personality: ['curious', 'brave'],
          },
        ],
      },
      'Noor',
      { skills: 'STATIC_SKILLS', steering: [] },
    );

    expect(outline[1].content).toContain('25–40 word');
    expect(outline[1].content).toContain('Noor');
    expect(outline[1].content).toContain('brass astrolabe');
    // Static JSON schema appears before dynamic Book request for prefix caching
    expect(outline[1].content.indexOf('Return JSON with exactly this shape:')).toBeLessThan(
      outline[1].content.indexOf('Book request:'),
    );

    const concise = '10-year-old girl, indigo cotton headscarf, cream long-sleeved linen tunic, brown leather boots, holding a brass astrolabe';
    expect(compactVisualAnchor(concise)).toBe(concise);

    const bloated = Array.from({ length: 80 }, (_, i) => `detail${i + 1}`).join(' ');
    const compacted = compactVisualAnchor(bloated);
    expect(compacted.split(' ').length).toBeLessThanOrEqual(42);
    expect(compacted).toContain('detail1');
    expect(compacted).not.toContain('detail80');
  });

  it('enforces 2D cartoon-only illustration style and forbids photorealism on cover, page, and spot prompts', () => {
    const b: Book = {
      ...book(),
      bookTheme: {
        presetId: 'sunlit-meadow',
        ageTier: '1-4',
        artStylePrompt: 'playful hand-drawn 2D cartoon picture-book art with warm pastel tones',
      },
    };
    const cover = coverPrompt(b);
    expect(cover).toMatch(/2D cartoon/i);
    expect(cover).toMatch(/NO photorealism/i);
    expect(cover).toContain('playful hand-drawn 2D cartoon picture-book art');

    const fullPage = pagePrompt(b, b.pages[0]);
    expect(fullPage).toMatch(/2D cartoon/i);
    expect(fullPage).toMatch(/NO photorealism/i);
    expect(fullPage).toContain('playful hand-drawn 2D cartoon picture-book art');

    const spotPage = pagePrompt(b, {
      ...b.pages[0],
      visual: { kind: 'generated-spot', prompt: 'A little brass compass' },
    });
    expect(spotPage).toContain('spot illustration vignette');
    expect(spotPage).toMatch(/2D cartoon/i);
    expect(spotPage).toMatch(/NO photorealism/i);
  });
});
