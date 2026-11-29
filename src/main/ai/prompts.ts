import { ageStyle, aspectForLayout, defaultPageLayout, genreSeed } from '../../shared/limits';
import type { Book, BookPage, CharacterNote, GenerateRequest, PageLayout, SteeringCommand } from '../../shared/types';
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
    "You are Bushi Books, an award-winning children's book author, comics scripter, and art director.",
    'You write original, vivid, read-aloud-friendly illustrated books and graphic novels for children aged 1 to 12.',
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
    characters?: { name?: string; description?: string; visualAnchor?: string }[];
  };
  pages?: { title?: string; beat?: string; layout?: string }[];
}

export function outlineMessages(request: GenerateRequest, author: string, context: PromptContext, generateTitle = false): ChatMessage[] {
  const style = ageStyle(request.age);
  const isArabic = request.language === 'ar';
  const isGraphic = request.format === 'graphic';
  const language = isArabic ? 'Arabic (Modern Standard Arabic)' : 'English';
  const titleInstruction = generateTitle
    ? isArabic
      ? '(invent a short, vivid Arabic title in Arabic script — NEVER English or Latin letters)'
      : '(invent a short, delightful Title-Cased English title that fits the story idea and genre)'
    : request.title;

  const layoutRules = isGraphic
    ? `- Choose a deliberate "layout" for every page from: "comic-strip", "top-banner", "split-left", "split-right", "chapter-opener".
- Use "comic-strip" for most pages, mixed with 1–2 single-moment cinematic reveal pages ("top-banner" or "split-left"/"split-right", e.g., opening panorama or climactic turn) so the graphic novel breathes visually.`
    : `- Choose a deliberate "layout" for every page from: "chapter-opener", "split-left", "split-right", "top-banner".
- Page 1 MUST use "chapter-opener". Vary "split-left", "split-right", "top-banner", and an occasional "chapter-opener" on major act turns (every 4–5 pages) — never repeat the same layout more than twice in a row.`;

  const user = `Plan a ${isGraphic ? 'graphic novel' : 'chapter book'} for a ${request.age}-year-old.

Title: ${titleInstruction}
Author (the child): ${author}
Genre: ${GENRE_LABELS[request.genre]} — ${genreSeed(request.genre)}
Story idea: ${request.idea || (generateTitle ? '(invent something delightful based on the selected genre and reader age)' : '(invent something delightful that fits the title and genre)')}
Language for all reader-facing text: ${language}
Exact page count: ${request.pageCount}
Age band: ${style.band} (${style.vocabulary})

Return JSON with exactly this shape:
{
  "title": "a short, delightful title in the story language",
  "outline": "one rich paragraph describing the whole story arc (setup, rising conflict, hero-driven climax, warm resolution)",
  "bible": {
    "setting": "where the story happens, in vivid concrete detail",
    "style": "one English sentence describing the 2D illustration medium, lighting, line quality, and mood",
    "palette": ["#RRGGBB", "#RRGGBB", "#RRGGBB", "#RRGGBB", "#RRGGBB"],
    "characters": [
      {
        "name": "character name in the story language",
        "description": "brief personality and role in the story language",
        "visualAnchor": "LOCKED English visual description: exact age, face, hair OR exact headscarf/hat color+style, exact modest long-sleeved outfit colors, footwear, and 1 signature prop (never vague phrases like 'traditional clothes')"
      }
    ]
  },
  "pages": [
    {
      "title": "short evocative page/chapter title in ${language}",
      "beat": "what happens on this page: immediate goal, conflict/obstacle, and page-turn hook",
      "layout": "${isGraphic ? 'comic-strip' : 'chapter-opener'}"
    }
  ]
}

Rules:
- Strict title language lock: ${isArabic ? 'Because this book is in Arabic, "title" MUST be written in natural Arabic script (never English/Latin words), unless the child explicitly typed a non-blank title to keep.' : 'Because this book is in English, "title" MUST be properly Title-Cased English. If a title was supplied, preserve it.'}
- "pages" MUST contain exactly ${request.pageCount} entries, in story order.
${layoutRules}
- 2 to 4 named characters maximum. Every character MUST have a locked English "visualAnchor" with explicit garment and headscarf/hair colors so there is zero color drift between pages.
- Protagonist agency: the young hero solves the central problem through observation, courage, cleverness, and choices — adults may mentor or complicate things, never swoop in to solve the climax or wrap conflict neatly over tea.
- The palette must be vibrant, harmonious, and high contrast.
- Write "title", "outline", "setting", character "name"/"description", and page "title"/"beat" in ${language}. Keep "style" and every character's "visualAnchor" strictly in English.
- Page 1 hooks the reader immediately; every middle page ends on a page-turn hook; the final page settles warmly.`;
  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: user },
  ];
}

export interface StoryPageResponse {
  title?: string;
  text?: string;
  panels?: { speaker?: string; text?: string; caption?: string; sfx?: string }[];
  illustration?: string;
}

export interface StoryResponse {
  pages?: StoryPageResponse[];
}

export interface PlannedBeat {
  title: string;
  beat: string;
  layout: PageLayout;
}

export function characterVisualAnchor(character: CharacterNote): string {
  const anchor = character.visualAnchor?.trim();
  if (anchor) return `${character.name}: ${anchor}`;
  return `${character.name}: ${character.description}`;
}

export function storyMessages(
  book: Book,
  beats: PlannedBeat[],
  startIndex: number,
  context: PromptContext,
  previousTail: string,
): ChatMessage[] {
  const style = ageStyle(book.age);
  const isArabic = book.language === 'ar';
  const language = isArabic ? 'Arabic (Modern Standard Arabic)' : 'English';
  const graphic = book.format === 'graphic';
  const count = beats.length;
  const beatList = beats
    .map((b, i) => {
      const pageNum = startIndex + i;
      const aspect = aspectForLayout(b.layout);
      return `Page ${pageNum} [layout: ${b.layout}, image aspect: ${aspect}]: ${b.title} — ${b.beat}`;
    })
    .join('\n');
  const cast = book.bible.characters.map((c) => `- ${characterVisualAnchor(c)}`).join('\n');

  const shape = graphic
    ? `{
  "pages": [{
    "title": "short evocative page title in ${language}",
    "text": "one-line summary of the page action in ${language}",
    "panels": [{ "caption": "crisp narrator box in ${language} or empty string", "speaker": "character name or empty string", "text": "punchy spoken dialogue in ${language}, max 18 words", "sfx": "short expressive sound effect in ${language} (e.g. CRACK! / طرررق!) or empty string" }],
    "illustration": "English art prompt matching the page layout & aspect ratio, repeating verbatim the locked visualAnchor of ONLY the characters on this page, specifying exact panel count (for comic-strip) or single full-bleed scene (for non-comic-strip), hand placement for props, 12-15% safe margin, and ZERO text/bubbles/borders"
  }]
}`
    : `{
  "pages": [{
    "title": "short evocative page title in ${language}",
    "text": "full page prose in ${language}, ${style.wordsPerPage} words, ${style.sentencesPerPage} sentences, split into 2-3 airy paragraphs separated by \\n\\n",
    "panels": [],
    "illustration": "English art prompt matching the page layout & aspect ratio, repeating verbatim the locked visualAnchor of ONLY the characters on this page, naming every physical object from the text, explicit hand placement for props, 12-15% safe margin, and ZERO text/borders"
  }]
}`;

  const formatGuidance = graphic
    ? `Format: Graphic Novel.
- On "comic-strip" pages: script strictly ${style.panelsPerPage} panels (NEVER 4 panels and NEVER leave an empty panel). In "illustration", describe the EXACT matching panel layout: 2 panels = "2 equal side-by-side panels separated by a thin clean white gutter"; 3 panels = "3 panels (1 wide top panel over 2 equal bottom panels) separated by thin clean white gutters". Zero empty boxes!
- On non-"comic-strip" pages ("top-banner", "split-left", "split-right", "chapter-opener"): script 1–2 punchy panels/captions AND make "illustration" ONE unified full-bleed dramatic scene with NO panel dividers.
- Give age-${book.age} readers witty, sharp dialogue, purposeful captions, occasional punchy SFX (in the "sfx" field, NEVER drawn in the art), and a clear page-turn hook on every page except the final page.`
    : `Format: Chapter Book (panels MUST be an empty array []).
- Word budget per page: ${style.wordsPerPage} words (${style.sentencesPerPage} sentences). Fill the budget naturally so older readers get immersive scenes without overflowing a printed page.
- Split each page into 2 to 3 airy paragraphs separated by a blank line (\\n\\n), with each speaker's dialogue on its own line — never one dense wall of text.
- Craft: Goal -> Conflict -> Turn on every page, grounded in 2–3 concrete senses, strong active verbs, cut filter words ("he saw/felt/noticed"), distinct character voices, protagonist agency, and a page-turn hook at the end of every page except the last.`;

  const languageCraftGuidance = isArabic
    ? `Arabic craft rules:
- Write eloquent, natural, living Modern Standard Arabic (فصحى معاصرة سَلِسة وحيّة) — never stiff translated English idioms.
- Use Arabic guillemets «...» for dialogue and Arabic punctuation (، ؟ ؛). Never use raw Markdown formatting like *italics* or **bold**.
- Light or zero tashkeel: do NOT vocalize every word; add a single diacritic only on a rare ambiguous word.`
    : `English craft rules:
- Use standard English double quotation marks ("...") for all dialogue — NEVER Arabic/French guillemets («...») and NEVER raw Markdown formatting like *italics* or **bold**.`;

  const user = `Write pages ${startIndex} to ${startIndex + count - 1} of "${book.title}" by ${book.author}.

Story outline: ${book.outline}
Setting: ${book.bible.setting}
Illustration style: ${book.bible.style}
LOCKED Character Visual Anchors (repeat verbatim whenever a character appears — NEVER change garment or headscarf colors):
${cast}

Language for reader-facing text: ${language}
Reader age: ${book.age} (${style.band}) — ${style.vocabulary}
${formatGuidance}
${languageCraftGuidance}

Page plan:
${beatList}
${previousTail ? `\nThe previous page ended with:\n"${previousTail}"\nContinue smoothly without repeating that beat.` : ''}

Return JSON with exactly this shape:
${shape}

Rules:
- "pages" MUST contain exactly ${count} entries in the exact same order as the page plan.
- Visual-text contract: every key object, animal, prop, or landmark named in a page's text/dialogue MUST be visibly described in its "illustration" prompt.
- Limb & framing discipline: max 1 clear drawable action per frame/panel, each character appears at most once per frame/panel (never duplicate the same character inside one frame), explicitly state hand placement when holding props, use medium/wide framing with 12–15% safe margin on all four edges so heads, hats, headscarves, and boots are never clipped.
- Full-bleed edge-to-edge artwork: NEVER ask for borders, picture frames, colored matting, letterboxing, text, letters, speech bubbles, captions, or SFX inside the image.
- Every "illustration" MUST be written strictly in English.`;

  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: user },
  ];
}

const NO_TEXT_RULE =
  'the artwork must contain absolutely no text of any kind: no title, no letters, no Arabic script, no English words, no calligraphy, no numbers, no captions, no speech bubbles, no comic sound-effect lettering, no lettering on signs, books or clothing, no logos, no watermark, no signature, in any language or script, and absolutely no decorative border, no picture frame, no colored matting, and no letterboxing';

function selectCast(book: Book, sceneText: string, maxFallback: number): CharacterNote[] {
  const cast = book.bible.characters;
  if (cast.length === 0) return [];
  const haystack = sceneText.toLowerCase();
  const matched = cast.filter((c) => {
    const full = c.name.trim().toLowerCase();
    const first = full.split(/\s+/)[0] ?? '';
    return (full && haystack.includes(full)) || (first.length >= 2 && haystack.includes(first));
  });
  if (matched.length > 0) return matched;
  return cast.slice(0, maxFallback);
}

function formatCharacterAnchors(characters: CharacterNote[]): string {
  return characters
    .map((c) => `${c.name} (${c.visualAnchor?.trim() || c.description})`)
    .join('; ');
}

function styleSuffix(book: Book, characters: CharacterNote[], maxActorsLabel = '1 to 2 main characters'): string {
  const palette = book.bible.palette.length > 0 ? book.bible.palette.join(', ') : '#A855F7, #F5C451, #F472B6, #34D399';
  const cast = formatCharacterAnchors(characters);
  return [
    book.bible.style || 'simple, clean 2D children storybook illustration, bold friendly shapes, soft flat shading, uncluttered background',
    `colour palette: ${palette}`,
    cast ? `locked character appearance (keep exact clothing and headscarf/hair colours identical): ${cast}` : '',
    'full-bleed edge-to-edge artwork filling the entire canvas with zero borders, frames, or matting',
    'medium or wide framing with 12 to 15 percent safe breathing margin around all four edges so heads, hats, headscarves, boots, and props are never clipped',
    `keep the composition simple and uncluttered with ${maxActorsLabel} and a calm, atmospheric background`,
    'all characters wear modest loose clothing with long sleeves and longer hemlines; girls and women may wear a soft headscarf with its exact locked colour',
    'wholesome, vibrant, high-contrast storybook colours, child-friendly',
    NO_TEXT_RULE,
    'never depict prophets, messengers or religious figures',
  ]
    .filter(Boolean)
    .join('. ');
}

export function coverPrompt(book: Book): string {
  const coverCast = book.bible.characters.slice(0, 2);
  return `Pure wordless 2D children's book cover illustration — artwork ONLY, absolutely ZERO text, ZERO typography, ZERO borders or matting.
Depict the main hero of "${book.title}" in one iconic, atmospheric, story-true moment: ${book.outline}
Composition: vertical 3:4 portrait full-bleed storybook cover, simple uncluttered scene with 1 to 2 characters cleanly framed in the safe center area with generous 12-15% margin on all four edges so heads, hats, and props are never close to the edge, set against an open charming backdrop (NO crowded details, NO busy patterns, NO outer frame or colored border).
${styleSuffix(book, coverCast, '1 to 2 characters')}.
Strict final check: ${NO_TEXT_RULE}. Pure edge-to-edge illustration only — no book title, no author name, no Arabic or English letters anywhere.`;
}

function comicLayoutDirective(panelCount: number): string {
  if (panelCount === 2) {
    return 'Horizontal 4:3 comic page with EXACTLY 2 equal side-by-side panels separated by a thin clean white gutter — strictly 2 panels total, ZERO 3rd or 4th panel, ZERO empty or blank boxes';
  }
  if (panelCount >= 3) {
    return 'Horizontal 4:3 comic page with EXACTLY 3 panels (1 wide top panel above 2 equal bottom panels) separated by thin clean white gutters — strictly 3 panels total, ZERO 4th panel, ZERO empty or blank boxes';
  }
  return 'Horizontal 4:3 full-bleed single-panel graphic novel splash scene with no panel dividers';
}

function layoutCompositionDirective(layout: PageLayout, panelCount: number): string {
  switch (layout) {
    case 'split-left':
    case 'split-right':
      return 'Vertical 3:4 portrait composition, full-bleed edge-to-edge single scene';
    case 'top-banner':
      return 'Wide horizontal 3:2 panoramic composition, full-bleed edge-to-edge single scene';
    case 'chapter-opener':
      return 'Horizontal 4:3 storybook composition, full-bleed edge-to-edge single scene';
    case 'comic-strip':
      return comicLayoutDirective(panelCount);
  }
}

export function pagePrompt(book: Book, page: BookPage): string {
  const layout = defaultPageLayout(book, page);
  const base = page.image.prompt || page.text || page.title;
  const searchCorpus = [
    base,
    page.text,
    ...page.panels.map((p) => `${p.speaker} ${p.text} ${p.caption}`),
  ].join(' ');
  const sceneCast = selectCast(book, searchCorpus, 3);
  const composition = layoutCompositionDirective(layout, page.panels.length);

  if (layout === 'comic-strip') {
    return `Clean 2D graphic novel illustration. ${base}
${composition}. Bold clean cartoon shapes, expressive faces, one clear action per panel with natural hand placement, uncluttered backgrounds, 12-15% safe margin inside each panel so heads and hats are never cut off, ZERO speech bubbles, ZERO captions, ZERO sound-effect letters anywhere in the artwork. ${styleSuffix(book, sceneCast, 'at most 1 to 3 characters')}.`;
  }

  return `Clean, uncluttered 2D children's storybook illustration. ${base}
${composition}. One clear focal moment with natural hand placement and a calm, atmospheric background. ${styleSuffix(book, sceneCast, 'at most 1 to 3 characters')}.`;
}

export function batchSize(age: number): number {
  const band = ageStyle(age).band;
  if (band === 'toddler') return 6;
  if (band === 'early') return 5;
  if (band === 'middle') return 4;
  return 3;
}
