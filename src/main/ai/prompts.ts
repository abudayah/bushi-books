import { ageStyle, genreSeed } from '../../shared/limits';
import type { Book, BookPage, GenerateRequest, SteeringCommand } from '../../shared/types';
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

/**
 * Ordered for prefix-cache efficiency: static persona, safety guardrails, active skills,
 * steering commands, and output rules stay identical at the top across outline -> story calls;
 * dynamic per-book MCP reference material is appended at the very bottom.
 */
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
    'Always answer with a single valid JSON object and nothing else. No markdown fences, no commentary.',
    context.mcpContext ? `REFERENCE MATERIAL FROM DAD'S MCP SERVERS:\n${context.mcpContext}` : '',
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

export function outlineMessages(request: GenerateRequest, author: string, context: PromptContext, generateTitle = false): ChatMessage[] {
  const style = ageStyle(request.age);
  const language = request.language === 'ar' ? 'Arabic (Modern Standard Arabic)' : 'English';
  const user = `Return JSON with exactly this shape:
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
- 2 to 4 named characters maximum. Character descriptions must be specific enough that an artist could draw them identically on every page.
- The palette must be bright, cheerful and high contrast.
- Keep "style" in English.
- Page 1 hooks the reader immediately; the final page settles warmly.

Book request:
Format: ${request.format === 'graphic' ? 'graphic novel' : 'chapter book'} for a ${request.age}-year-old
Title: ${generateTitle ? '(invent a short, delightful title that fits the story idea and genre)' : request.title}
Author (the child): ${author}
Genre: ${GENRE_LABELS[request.genre]} — ${genreSeed(request.genre)}
Story idea: ${request.idea || (generateTitle ? '(invent something delightful based on the selected genre and reader age)' : '(invent something delightful that fits the title and genre)')}
Language for all reader-facing text ("outline", "setting", page titles/beats): ${language}
Exact page count ("pages" MUST contain exactly this many entries, in story order): ${request.pageCount}
Age band: ${style.band} (${style.vocabulary})`;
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
  const graphic = book.format === 'graphic';
  const count = beats.length;
  const beatList = beats
    .map((b, i) => `Page ${startIndex + i}: ${b.title} — ${b.beat}`)
    .join('\n');
  const cast = book.bible.characters.map((c) => `${c.name}: ${c.description}`).join('\n');

  const shape = graphic
    ? `{
  "pages": [{
    "title": "short page title",
    "text": "one-line summary of the page action",
    "panels": [{ "caption": "narration box or empty string", "speaker": "who talks or empty string", "text": "exact speech-bubble words, max 18 words" }],
    "illustration": "English art prompt describing the panel layout, camera, characters, expressions and setting"
  }]
}`
    : `{
  "pages": [{
    "title": "short page title",
    "text": "the full page prose, ${style.wordsPerPage} words, ${style.sentencesPerPage} sentences",
    "panels": [],
    "illustration": "English art prompt for this page's single illustration"
  }]
}`;

  // Static per-book bible, schema, and rules stay at the top so prefix caching hits across every batch.
  const user = `Book: "${book.title}" by ${book.author}
Story outline: ${book.outline}
Setting: ${book.bible.setting}
Illustration style: ${book.bible.style}
Cast (keep identical on every page):
${cast}

Language for reader-facing text: ${language}
Reader age: ${book.age} (${style.band}) — ${style.vocabulary}
Word budget per page: ${style.wordsPerPage}. Sentences per page: ${style.sentencesPerPage}.
${graphic ? `Panels per page: ${style.panelsPerPage}.` : 'Format: chapter book prose, panels must be an empty array. Split each page text into 2 to 3 short, airy paragraphs separated by a blank line (\\n\\n), with dialogue on its own line — never one dense wall of text.'}
${book.language === 'ar' ? 'Arabic formatting: write clean, plain Modern Standard Arabic. Do NOT put full tashkeel on every word; only add a single light diacritic on a rare ambiguous word if truly needed.' : ''}

Return JSON with exactly this shape:
${shape}

Rules:
- Every "illustration" is written in English, describes only what is visible, and never asks for lettering or words inside the picture.
- Keep names, outfits and colours identical to the cast list.
- Do not repeat the previous page's beat.

Current batch: write pages ${startIndex} to ${startIndex + count - 1}. "pages" MUST contain exactly ${count} entries in the exact order below.

Page plan:
${beatList}
${previousTail ? `\nThe previous page ended with:\n"${previousTail}"\nContinue smoothly from there.` : ''}`;

  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: user },
  ];
}

const NO_TEXT_RULE =
  'the artwork must contain absolutely no text of any kind: no title, no letters, no Arabic script, no English words, no calligraphy, no numbers, no captions, no lettering on signs, books or clothing, no logos, no watermark, no signature, in any language or script';

function styleSuffix(book: Book): string {
  const palette = book.bible.palette.length > 0 ? book.bible.palette.join(', ') : '#A855F7, #F5C451, #F472B6, #34D399';
  const cast = book.bible.characters.map((c) => `${c.name} (${c.description})`).join('; ');
  return [
    book.bible.style || 'simple, clean 2D children storybook illustration, bold friendly shapes, soft flat shading, uncluttered background',
    `colour palette: ${palette}`,
    cast ? `characters, kept perfectly consistent: ${cast}` : '',
    `setting: ${book.bible.setting}`,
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
  if (book.format === 'graphic') {
    return `Simple 2D graphic novel illustration. ${base}
Clean bold shapes, expressive characters, uncluttered background, NO text or lettering anywhere. ${styleSuffix(book)}. Square 1:1 composition.`;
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