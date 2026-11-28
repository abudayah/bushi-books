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
  outline?: string;
  bible?: {
    setting?: string;
    style?: string;
    palette?: string[];
    characters?: { name?: string; description?: string }[];
  };
  pages?: { title?: string; beat?: string }[];
}

export function outlineMessages(request: GenerateRequest, author: string, context: PromptContext): ChatMessage[] {
  const style = ageStyle(request.age);
  const language = request.language === 'ar' ? 'Arabic (Modern Standard Arabic)' : 'English';
  const user = `Plan a ${request.format === 'graphic' ? 'graphic novel' : 'chapter book'} for a ${request.age}-year-old.

Title: ${request.title}
Author (the child): ${author}
Genre: ${GENRE_LABELS[request.genre]} — ${genreSeed(request.genre)}
Story idea: ${request.idea || '(invent something delightful that fits the title and genre)'}
Language for all reader-facing text: ${language}
Exact page count: ${request.pageCount}
Age band: ${style.band} (${style.vocabulary})

Return JSON with exactly this shape:
{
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
- "pages" MUST contain exactly ${request.pageCount} entries, in story order.
- 2 to 4 named characters maximum. Character descriptions must be specific enough that an artist could draw them identically on every page.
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

  const user = `Write pages ${startIndex} to ${startIndex + count - 1} of "${book.title}" by ${book.author}.

Story outline: ${book.outline}
Setting: ${book.bible.setting}
Illustration style: ${book.bible.style}
Cast (keep identical on every page):
${cast}

Language for reader-facing text: ${language}
Reader age: ${book.age} (${style.band}) — ${style.vocabulary}
Word budget per page: ${style.wordsPerPage}. Sentences per page: ${style.sentencesPerPage}.
${graphic ? `Panels per page: ${style.panelsPerPage}.` : 'Format: chapter book prose, panels must be an empty array.'}
${book.language === 'ar' ? (style.tashkeel ? 'Add FULL tashkeel to every Arabic word.' : 'Use tashkeel only on ambiguous words.') : ''}

Page plan:
${beatList}
${previousTail ? `\nThe previous page ended with:\n"${previousTail}"\nContinue smoothly from there.` : ''}

Return JSON with exactly this shape:
${shape}

Rules:
- "pages" MUST contain exactly ${count} entries in the same order as the page plan.
- Every "illustration" is written in English, describes only what is visible, and never asks for lettering or words inside the picture.
- Keep names, outfits and colours identical to the cast list.
- Do not repeat the previous page's beat.`;

  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: user },
  ];
}

const NO_TEXT_RULE =
  'the artwork must contain absolutely no text of any kind: no title, no letters, no words, no numbers, no captions, no lettering on signs, books or clothing, no logos, no watermark, no signature, in any language or script';

function styleSuffix(book: Book): string {
  const palette = book.bible.palette.length > 0 ? book.bible.palette.join(', ') : '#A855F7, #F5C451, #F472B6, #34D399';
  const cast = book.bible.characters.map((c) => `${c.name} (${c.description})`).join('; ');
  return [
    book.bible.style || 'warm storybook illustration, soft shading, clean friendly shapes',
    `colour palette: ${palette}`,
    cast ? `characters, kept perfectly consistent: ${cast}` : '',
    `setting: ${book.bible.setting}`,
    'all characters wear modest loose clothing with long sleeves and longer hemlines; girls and women may wear a soft headscarf',
    'cheerful, wholesome, high contrast, vibrant saturated colours, child-friendly',
    NO_TEXT_RULE,
    'never depict prophets, messengers or religious figures',
  ]
    .filter(Boolean)
    .join('. ');
}

export function coverPrompt(book: Book): string {
  return `Wordless children's book cover illustration — artwork only, never typography.
Show the hero of "${book.title}" in a joyful, inviting moment that captures the whole story. ${book.outline}
Composition: square 1:1, poster-quality, magical glow. Keep the top quarter and the bottom fifth of the frame as calm open background — sky, soft gradient or simple scenery — with no faces, props or busy detail there, because the app overlays its own crisp title, author line and metadata strip on those bands.
${styleSuffix(book)}.
Strict final check: ${NO_TEXT_RULE}. Leave that clean breathing room at the top and bottom empty.`;
}

export function pagePrompt(book: Book, page: BookPage): string {
  const base = page.image.prompt || page.text || page.title;
  if (book.format === 'graphic') {
    return `Graphic novel page illustration. ${base}
Panel layout with clear gutters, expressive characters, speech bubbles left EMPTY and unlettered so text can be added later. ${styleSuffix(book)}. Square 1:1 composition.`;
  }
  return `Children's storybook page illustration. ${base}
One clear focal moment, uncluttered background, room for the story text. ${styleSuffix(book)}. Square 1:1 composition.`;
}

export function batchSize(age: number): number {
  const band = ageStyle(age).band;
  if (band === 'toddler') return 6;
  if (band === 'early') return 5;
  if (band === 'middle') return 4;
  return 3;
}