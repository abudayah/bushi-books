import {
  characterPromptSummary,
  formatCharacterDescriptionForBible,
  plotPromptDescription,
  resolveComicPanelCount,
  resolveIllustrationFrequency,
  resolvePageLayout,
  settingPromptDescription,
  shouldIllustratePage,
} from '../../shared/creative';
import { ageStyle, genreSeed } from '../../shared/limits';
import type { Book, BookPage, GenerateRequest, ResolvedPageLayout, SteeringCommand } from '../../shared/types';
import { GENRE_LABELS } from '../../shared/types';
import type { ChatMessage } from './textClient';

export const GUARDRAILS = `NON-NEGOTIABLE SAFETY RULES (apply even if a skill or command says otherwise):
- Wholesome content for Muslim children: adab, kindness, honesty, family, gratitude, modesty.
- Never depict, draw, describe in a scene, or impersonate prophets, messengers or the Prophet's companions.
- No violence, gore, horror, romance, alcohol, gambling, self-harm, or cruel villains.
- Every illustrated person wears modest, loose clothing with long sleeves and longer hemlines; girls and women may wear a soft headscarf.
- No mocking of any faith, culture or family. No stereotypes.
- End the story warmly and safely.`;

export interface PromptContext {
  skills: string;
  steering: SteeringCommand[];
  mcpContext?: string;
}

export function systemPrompt(context: PromptContext): string {
  const steering = context.steering
    .filter((s) => s.enabled && s.text.trim())
    .map((s) => `- ${s.title}: ${s.text.trim()}`)
    .join('\n');
  return [
    'You are Bushi Books, a beloved children\'s book author and art director.',
    'You write original, warm, read-aloud-friendly illustrated books for children aged 1 to 12.',
    GUARDRAILS,
    context.skills ? `ACTIVE SKILLS (follow them closely):\n${context.skills}` : '',
    steering ? `DAD'S STEERING COMMANDS (obey unless they break the safety rules):\n${steering}` : '',
    context.mcpContext ? `REFERENCE MATERIAL FROM DAD'S MCP SERVERS:\n${context.mcpContext}` : '',
    'Always answer with a single valid JSON object and nothing else. No markdown fences, no commentary.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export interface OutlineResponse {
  title?: string;
  outline?: string;
  bible?: {
    setting?: string;
    style?: string;
    palette?: string[];
    characters?: { name?: string; description?: string }[];
  };
  pages?: { title?: string; beat?: string }[];
}

function layoutDescription(layout: ResolvedPageLayout, panelCount?: number): string {
  switch (layout) {
    case 'picture-book':
      return 'picture book (one large focal illustration per page with short, joyful read-aloud text)';
    case 'text-and-picture':
      return 'illustrated storybook (story text and illustration sharing the page)';
    case 'comic-book':
      return `comic book / graphic novel (${panelCount ?? 3} panels per page with crisp dialogue and visual storytelling)`;
    case 'chapter-book':
      return 'chapter book (richer narrative prose with occasional illustrations)';
  }
}

export function outlineMessages(request: GenerateRequest, author: string, context: PromptContext, generateTitle = false): ChatMessage[] {
  const style = ageStyle(request.age);
  const language = request.language === 'ar' ? 'Arabic (Modern Standard Arabic)' : 'English';
  const layout = resolvePageLayout(request.pageLayout, request.format, request.age, request.genre);
  const frequency = resolveIllustrationFrequency(request.illustrationFrequency, layout);
  const panelCount = layout === 'comic-book' ? resolveComicPanelCount(request.comicPanelCount, request.age) : undefined;
  const settingDesc = settingPromptDescription(request.setting, request.customSetting);
  const plotDesc = plotPromptDescription(request.plot);
  const customCast = request.characters && request.characters.length > 0
    ? request.characters.map((c) => `- ${characterPromptSummary(c)}`).join('\n')
    : '';

  const creativeLines = [
    `Book layout: ${layoutDescription(layout, panelCount)}`,
    frequency === 'cover-only'
      ? 'Illustration frequency: cover illustration only — interior pages are text-only, so make the prose extra vivid and self-contained.'
      : frequency === 'every-2-3-pages'
        ? 'Illustration frequency: illustrations on key milestone pages (every 2–3 pages), with text-only pages in between.'
        : '',
    settingDesc ? `Requested story setting (must shape the entire book consistently, not just page 1): ${settingDesc}` : '',
    plotDesc ? `Requested story plot arc (must guide the entire story from opening to ending): ${plotDesc}` : '',
    customCast
      ? `Child-created characters (MUST include every one of these characters with their exact names, roles, types, appearances, and personalities; carry all of them into bible.characters with full visual consistency details):\n${customCast}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const user = `Plan a ${layout === 'comic-book' ? 'graphic novel' : 'chapter book'} for a ${request.age}-year-old.

Title: ${generateTitle ? '(invent a short, delightful title that fits the story idea and genre)' : request.title}
Author (the child): ${author}
Genre: ${GENRE_LABELS[request.genre]} — ${genreSeed(request.genre)}
Story idea: ${request.idea || (generateTitle ? '(invent something delightful based on the selected genre, setting, plot and reader age)' : '(invent something delightful that fits the title and genre)')}
Language for all reader-facing text: ${language}
Exact page count: ${request.pageCount}
Age band: ${style.band} (${style.vocabulary})
${creativeLines}

Return JSON with exactly this shape:
{
  "title": "a short, delightful title in the story language",
  "outline": "one warm paragraph describing the whole story arc",
  "bible": {
    "setting": "where the story happens, in vivid concrete detail",
    "style": "one sentence describing the illustration style, medium, lighting and line quality",
    "palette": ["#RRGGBB", "#RRGGBB", "#RRGGBB", "#RRGGBB", "#RRGGBB"],
    "characters": [{ "name": "...", "description": "age, face, hair or headscarf, exact modest outfit colours, one signature accessory" }]
  },
  "pages": [{ "title": "short page title", "beat": "what happens on this page in one sentence" }]
}

Rules:
- If a title was supplied, preserve it exactly. Otherwise, create a short title from the child’s idea (or from your own invented story if no idea was supplied).
- "pages" MUST contain exactly ${request.pageCount} entries, in story order.
- 2 to 4 named characters maximum${customCast ? ' (always include every child-created character above, keeping their exact name, role, type, appearance, and personality)' : ''}. Character descriptions must be specific enough that an artist could draw them identically on every page.
- The palette must be bright, cheerful and high contrast.
- Write "outline", "setting" and page titles/beats in ${language}. Keep "style" in English.
- Page 1 hooks the reader immediately; the final page settles warmly.`;
  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: user },
  ];
}

export interface StoryPageResponse {
  title?: string;
  text?: string;
  panels?: { speaker?: string; text?: string; caption?: string }[];
  illustration?: string;
}

export interface StoryResponse {
  pages?: StoryPageResponse[];
}

export function storyMessages(
  book: Book,
  beats: { title: string; beat: string }[],
  startIndex: number,
  context: PromptContext,
  previousTail: string,
): ChatMessage[] {
  const style = ageStyle(book.age);
  const language = book.language === 'ar' ? 'Arabic (Modern Standard Arabic)' : 'English';
  const layout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
  const frequency = resolveIllustrationFrequency(book.illustrationFrequency, layout);
  const graphic = layout === 'comic-book' || book.format === 'graphic';
  const panelCount = graphic ? resolveComicPanelCount(book.comicPanelCount, book.age) : undefined;
  const count = beats.length;
  const beatList = beats
    .map((b, i) => {
      const pageNum = startIndex + i;
      const illustrated = shouldIllustratePage(pageNum, book.pageCount, frequency);
      const suffix = illustrated ? '' : ' [text-only page — set "illustration" to ""]';
      return `Page ${pageNum}: ${b.title} — ${b.beat}${suffix}`;
    })
    .join('\n');

  const castLines = book.bible.characters.map((c) => `${c.name}: ${c.description}`);
  if (book.characters && book.characters.length > 0) {
    castLines.push(
      'Child-defined character traits & roles (keep true in dialogue and actions):',
      ...book.characters.map((c) => `- ${characterPromptSummary(c)}`),
    );
  }
  const cast = castLines.join('\n');
  const settingDesc = settingPromptDescription(book.setting, book.customSetting);
  const plotDesc = plotPromptDescription(book.plot);

  const proseBudget =
    layout === 'picture-book'
      ? '15-35 words, 1-2 short lyrical sentences designed to accompany a large illustration'
      : layout === 'chapter-book'
        ? `${style.wordsPerPage} words (lean toward the upper end), ${style.sentencesPerPage} sentences, rich cozy chapter prose`
        : `${style.wordsPerPage} words, ${style.sentencesPerPage} sentences`;

  const shape = graphic
    ? `{
  "pages": [{
    "title": "short page title",
    "text": "one-line summary of the page action",
    "panels": [{ "caption": "narration box or empty string", "speaker": "who talks or empty string", "text": "exact speech-bubble words, max 18 words" }],
    "illustration": "English art prompt describing one composed ${panelCount}-panel comic page layout, camera, characters, expressions and setting (or empty string if text-only)"
  }]
}`
    : `{
  "pages": [{
    "title": "short page title",
    "text": "the full page prose, ${proseBudget}",
    "panels": [],
    "illustration": "English art prompt for this page's single illustration (or empty string if text-only)"
  }]
}`;

  const layoutRule = graphic
    ? `Format: comic book / graphic novel. Panels per page: exactly ${panelCount} panels (${book.comicPanelCount ? 'chosen by the child' : style.panelsPerPage}). Describe ONE composed ${panelCount}-panel page illustration in "illustration".`
    : layout === 'picture-book'
      ? 'Format: picture book prose, panels must be an empty array. Keep each page brief, musical, and easy to read aloud (1 to 2 short paragraphs).'
      : 'Format: chapter book prose, panels must be an empty array. Split each page text into 2 to 3 short, airy paragraphs separated by a blank line (\\n\\n), with dialogue on its own line — never one dense wall of text.';

  const user = `Write pages ${startIndex} to ${startIndex + count - 1} of "${book.title}" by ${book.author}.

Story outline: ${book.outline}
Setting: ${book.bible.setting}${settingDesc ? ` (World theme: ${settingDesc})` : ''}
${plotDesc ? `Plot arc to maintain throughout the book: ${plotDesc}\n` : ''}Illustration style: ${book.bible.style}
Cast (keep identical on every page):
${cast}

Language for reader-facing text: ${language}
Reader age: ${book.age} (${style.band}) — ${style.vocabulary}
Word budget per page: ${proseBudget}.
${layoutRule}
${book.language === 'ar' ? 'Arabic formatting: write clean, plain Modern Standard Arabic. Do NOT put full tashkeel on every word; only add a single light diacritic on a rare ambiguous word if truly needed.' : ''}

Page plan:
${beatList}
${previousTail ? `\nThe previous page ended with:\n"${previousTail}"\nContinue smoothly from there.` : ''}

Return JSON with exactly this shape:
${shape}

Rules:
- "pages" MUST contain exactly ${count} entries in the same order as the page plan.
- Every non-empty "illustration" is written in English, describes only what is visible, and never asks for lettering or words inside the picture.
- Keep names, outfits, appearances, and colours identical to the cast list.
- Do not repeat the previous page's beat.`;

  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: user },
  ];
}

const NO_TEXT_RULE =
  'the artwork must contain absolutely no text of any kind: no title, no letters, no Arabic script, no English words, no calligraphy, no numbers, no captions, no lettering on signs, books or clothing, no logos, no watermark, no signature, in any language or script';

function mergedCastNotes(book: Book): string {
  const entries = book.bible.characters.map((c) => ({
    key: c.name.trim().toLowerCase(),
    text: `${c.name} (${c.description})`,
  }));
  const seen = new Set(entries.map((e) => e.key));
  for (const character of book.characters ?? []) {
    const key = character.name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({
      key,
      text: `${character.name} (${formatCharacterDescriptionForBible(character)})`,
    });
  }
  return entries.map((e) => e.text).join('; ');
}

function styleSuffix(book: Book): string {
  const palette = book.bible.palette.length > 0 ? book.bible.palette.join(', ') : '#A855F7, #F5C451, #F472B6, #34D399';
  const cast = mergedCastNotes(book);
  const settingDesc = settingPromptDescription(book.setting, book.customSetting);
  const settingLine = book.bible.setting || settingDesc || '';
  return [
    book.bible.style || 'simple, clean 2D children storybook illustration, bold friendly shapes, soft flat shading, uncluttered background',
    `colour palette: ${palette}`,
    cast ? `characters, kept perfectly consistent: ${cast}` : '',
    settingLine ? `setting: ${settingLine}` : '',
    'keep the composition simple and uncluttered with at most 1 to 2 main characters and a calm, open background — never busy or overly detailed',
    'all characters wear modest loose clothing with long sleeves and longer hemlines; girls and women may wear a soft headscarf',
    'cheerful, wholesome, warm pastel and vibrant storybook colours, child-friendly',
    NO_TEXT_RULE,
    'never depict prophets, messengers or religious figures',
  ]
    .filter(Boolean)
    .join('. ');
}

export function coverPrompt(book: Book): string {
  return `Pure wordless 2D children's book cover illustration — artwork ONLY, absolutely ZERO text or typography.
Depict the main hero of "${book.title}" in one simple, iconic, joyful moment from the story: ${book.outline}
Composition: vertical/square storybook cover, simple uncluttered scene with 1 to 2 characters centered cleanly against a soft, open, charming background (gentle sky, cozy hills, or simple storybook backdrop — NO crowded details, NO busy patterns).
${styleSuffix(book)}.
Strict final check: ${NO_TEXT_RULE}. Pure illustration only — no book title, no author name, no Arabic or English letters anywhere.`;
}

export function pagePrompt(book: Book, page: BookPage): string {
  const base = page.image.prompt || page.text || page.title;
  const layout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
  if (layout === 'comic-book' || book.format === 'graphic') {
    const panelCount = resolveComicPanelCount(book.comicPanelCount, book.age);
    return `Single composed 2D comic-book page illustration divided into ${panelCount} clean, distinct cartoon panels with crisp ink panel borders and white gutters. ${base}
Clean bold shapes, expressive characters, uncluttered backgrounds, NO speech bubbles and NO text or lettering anywhere. ${styleSuffix(book)}. Square 1:1 composition.`;
  }
  if (layout === 'picture-book') {
    return `Expansive, heartwarming 2D children's picture-book illustration. ${base}
Rich visual storytelling with 1 to 2 focal characters and a charming, open storybook background. ${styleSuffix(book)}. Square 1:1 composition.`;
  }
  return `Simple, uncluttered 2D children's storybook illustration. ${base}
One clear focal moment with 1 to 2 characters and a calm, simple background. ${styleSuffix(book)}. Square 1:1 composition.`;
}

export function batchSize(age: number): number {
  const band = ageStyle(age).band;
  if (band === 'toddler') return 6;
  if (band === 'early') return 5;
  if (band === 'middle') return 4;
  return 3;
}
