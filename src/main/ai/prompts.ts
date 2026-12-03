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
import { ageStyle, aspectForLayout, defaultPageLayout, genreSeed } from '../../shared/limits';
import {
  AGE_BANDS,
  GENRE_LABELS,
  type Book,
  type BookLanguage,
  type AgeTier,
  type BookThemePresetId,
  type ImageAspect,
  type BookPage,
  type CharacterNote,
  type GenerateRequest,
  type PageLayout,
  type PlannedBeat,
  type ResolvedPageLayout,
  type SteeringCommand,
  type TashkeelLevel,
  type VerifiedReferenceCategory,
  type VerifiedReferenceEntry,
} from '../../shared/types';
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
  /** M7 privacy minimisation: false by default so child's real name & exact age stay out of prompts unless opted in. */
  includeChildDetailsInPrompts?: boolean;
  /** Admin-curated Dua/Hadith entries from the managed cloud config; matched per book, quoted verbatim. */
  verifiedReferences?: VerifiedReferenceEntry[];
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
    "You are Bushi Books, an award-winning children's book author, comics scripter, and art director.",
    'You write original, vivid, read-aloud-friendly illustrated books and graphic novels for children aged 1 to 12.',
    GUARDRAILS,
    context.skills ? `ACTIVE SKILLS (follow them closely):\n${context.skills}` : '',
    steering ? `DAD'S STEERING COMMANDS (obey unless they break the safety rules):\n${steering}` : '',
    'Always answer with a single valid JSON object and nothing else. No markdown fences, no commentary.',
    context.mcpContext ? `REFERENCE MATERIAL FROM DAD'S MCP SERVERS:\n${context.mcpContext}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export interface ReferenceMatchOptions {
  includeAdhkar?: boolean;
  includeHadith?: boolean;
  language: BookLanguage;
  age: number;
  /** Title, idea, outline, genre, setting and plot text used to pick the most relevant entries. */
  premise: string;
}

const REFERENCE_TOKEN_SPLIT = /[^\p{L}\p{N}]+/u;

function referenceTokens(text: string): string[] {
  return text.toLowerCase().split(REFERENCE_TOKEN_SPLIT).filter((token) => token.length >= 2);
}

/** Defensive read of the cached cloud config: anything malformed is dropped, never guessed. */
export function normalizeVerifiedReferences(input: unknown): VerifiedReferenceEntry[] {
  if (!Array.isArray(input)) return [];
  const entries: VerifiedReferenceEntry[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Partial<VerifiedReferenceEntry>;
    if (typeof entry.id !== 'string' || !entry.id.trim()) continue;
    if (entry.category !== 'dua' && entry.category !== 'hadith') continue;
    const arabic = typeof entry.arabic === 'string' ? entry.arabic.trim() : '';
    const english = typeof entry.english === 'string' ? entry.english.trim() : '';
    if (!arabic && !english) continue;
    const tags = Array.isArray(entry.tags)
      ? entry.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).map((tag) => tag.trim())
      : [];
    const ageBands = Array.isArray(entry.ageBands) ? AGE_BANDS.filter((band) => entry.ageBands?.includes(band)) : [];
    entries.push({
      id: entry.id.trim(),
      category: entry.category,
      titleAr: typeof entry.titleAr === 'string' ? entry.titleAr.trim() : '',
      titleEn: typeof entry.titleEn === 'string' ? entry.titleEn.trim() : '',
      arabic,
      english,
      source: typeof entry.source === 'string' ? entry.source.trim() : '',
      tags,
      ageBands,
      enabled: entry.enabled !== false,
    });
  }
  return entries;
}

function referenceScore(entry: VerifiedReferenceEntry, premise: Set<string>, language: BookLanguage): number {
  let score = 0;
  for (const tag of entry.tags) {
    for (const token of referenceTokens(tag)) if (premise.has(token)) score += 3;
  }
  for (const title of [entry.titleEn, entry.titleAr]) {
    for (const token of referenceTokens(title)) if (premise.has(token)) score += 2;
  }
  const body = language === 'ar' ? entry.arabic : entry.english;
  for (const token of new Set(referenceTokens(body))) if (premise.has(token)) score += 1;
  if (body.trim()) score += 2;
  return score;
}

/**
 * Picks 1–2 enabled entries for the requested categories, filtered by age band and ranked against the
 * story premise in both Arabic and English. Ties break by id so the same book always quotes the same text.
 */
export function matchVerifiedReferences(
  entries: VerifiedReferenceEntry[],
  options: ReferenceMatchOptions,
): VerifiedReferenceEntry[] {
  const categories: VerifiedReferenceCategory[] = [];
  if (options.includeAdhkar === true) categories.push('dua');
  if (options.includeHadith === true) categories.push('hadith');
  if (categories.length === 0) return [];
  const band = ageStyle(options.age).band;
  const premise = new Set(referenceTokens(options.premise));
  const perCategory = categories.length > 1 ? 1 : 2;
  const matched: VerifiedReferenceEntry[] = [];
  for (const category of categories) {
    const candidates = entries
      .filter((entry) => entry.enabled && entry.category === category)
      .filter((entry) => entry.ageBands.length === 0 || entry.ageBands.includes(band))
      .map((entry) => ({ entry, score: referenceScore(entry, premise, options.language) }))
      .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));
    matched.push(...candidates.slice(0, perCategory).map((candidate) => candidate.entry));
  }
  return matched.slice(0, 2);
}

/** Verbatim quote block, appended after the static cached prefix so it never invalidates the prefix. */
export function verifiedReferencesPromptBlock(
  entries: VerifiedReferenceEntry[],
  language: BookLanguage,
  tashkeelLevel?: TashkeelLevel,
): string {
  if (entries.length === 0) return '';
  const quotes = entries.map((entry, index) => {
    const label = entry.category === 'dua' ? 'DUA / ADHKAR' : 'SAHIH HADITH';
    const title = language === 'ar' ? entry.titleAr || entry.titleEn : entry.titleEn || entry.titleAr;
    const lines = [`${index + 1}. [${label}]${title ? ` ${title}` : ''}`];
    if (entry.arabic) lines.push(`   ARABIC — quote verbatim: «${entry.arabic}»`);
    if (entry.english) lines.push(`   ENGLISH — quote verbatim: "${entry.english}"`);
    if (entry.source) lines.push(`   SOURCE — cite exactly: ${entry.source}`);
    return lines.join('\n');
  });
  const rules = [
    'Strict verbatim rules (only the safety rules outrank these):',
    '- Quote the Arabic text above EXACTLY as written, character for character: never change, paraphrase, shorten, reorder, or invent a single word, letter, or diacritic.',
    '- Quote the English wording exactly as provided whenever you use it; never write your own translation.',
    '- Include the exact SOURCE citation supplied with each quote. Never invent a different source, narrator, collection, or reference number.',
    '- Weave the quote naturally into the story (a character says it, remembers it, or hears it) — never preach, lecture, or add a sermon.',
    '- Never attribute any other wording to the Quran, the Prophet, or a hadith collection.',
    '- If a quote cannot fit naturally, leave it out rather than altering it.',
  ];
  if (language === 'ar') {
    rules.push(
      `- The tashkeel setting (${tashkeelLevel ?? 'auto'}) applies to your own prose ONLY: keep each quoted reference with its original diacritics, untouched.`,
    );
  }
  return `VERIFIED KITAB & SUNNAH REFERENCES (approved text — quote verbatim with its source):\n${quotes.join('\n')}\n${rules.join('\n')}`;
}

/** Classroom tashkeel control: 'auto' vocalizes fully for ages 1–6 and lightly above that. */
function arabicTashkeelRule(level: TashkeelLevel | undefined, age: number): string {
  const resolved =
    level === 'full' ? 'full' : level === 'auto' ? (age <= 6 ? 'full' : 'light') : 'light';
  return resolved === 'full'
    ? 'Full tashkeel (classroom decoding, overrides any lighter default guidance): vocalize EVERY Arabic word with complete, grammatically correct harakat (فَتْحَة، ضَمَّة، كَسْرَة، سُكون، شَدَّة، tanween) so a young reader can sound out each word.'
    : 'Light or zero tashkeel: do NOT vocalize every word; add a single diacritic only on a rare ambiguous word.';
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
  const isArabic = request.language === 'ar';
  const language = isArabic ? 'Arabic (Modern Standard Arabic)' : 'English';
  const bookLayout = resolvePageLayout(request.pageLayout, request.format, request.age, request.genre);
  const frequency = resolveIllustrationFrequency(request.illustrationFrequency, bookLayout);
  const isGraphic = bookLayout === 'comic-book' || request.format === 'graphic';
  const panelCount = isGraphic ? resolveComicPanelCount(request.comicPanelCount, request.age) : undefined;
  const settingDesc = settingPromptDescription(request.setting, request.customSetting);
  const plotDesc = plotPromptDescription(request.plot);
  const customCast =
    request.characters && request.characters.length > 0
      ? request.characters.map((c) => `- ${characterPromptSummary(c)}`).join('\n')
      : '';

  const titleInstruction = generateTitle
    ? isArabic
      ? '(invent a short, vivid Arabic title in Arabic script — NEVER English or Latin letters)'
      : '(invent a short, delightful Title-Cased English title that fits the story idea and genre)'
    : request.title;

  const creativeLines = [
    `Book layout: ${layoutDescription(bookLayout, panelCount)}`,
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
    isArabic ? arabicTashkeelRule(request.tashkeelLevel, request.age) : '',
  ]
    .filter(Boolean)
    .join('\n');

  const referenceBlock = verifiedReferencesPromptBlock(
    matchVerifiedReferences(context.verifiedReferences ?? [], {
      includeAdhkar: request.includeAdhkar,
      includeHadith: request.includeHadith,
      language: request.language,
      age: request.age,
      premise: [request.title, request.idea, GENRE_LABELS[request.genre], settingDesc, plotDesc, customCast].join(' '),
    }),
    request.language,
    request.tashkeelLevel,
  );

  const layoutRules = isGraphic
    ? `- Choose a deliberate "layout" for every page from: "comic-strip", "top-banner", "split-left", "split-right", "chapter-opener".
- Use "comic-strip" for most pages, mixed with 1–2 single-moment cinematic reveal pages ("top-banner" or "split-left"/"split-right", e.g., opening panorama or climactic turn) so the graphic novel breathes visually.`
    : `- Choose a deliberate "layout" for every page from: "chapter-opener", "split-left", "split-right", "top-banner".
- Page 1 MUST use "chapter-opener". Vary "split-left", "split-right", "top-banner", and an occasional "chapter-opener" on major act turns (every 4–5 pages) — never repeat the same layout more than twice in a row.`;

  const includeDetails = context.includeChildDetailsInPrompts === true;
  const ageLabel = includeDetails ? `a ${request.age}-year-old` : `${style.band} readers`;
  const authorLabel = includeDetails ? author : 'a young reader';

  // Keep static schema and craft rules at the top before dynamic book request details for prefix caching.
  const user = `Return JSON with exactly this shape:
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
        "visualAnchor": "COMPACT 25–40 word English visual anchor (4–5 concrete details, no verbose prose): age & build, hair OR exact headscarf/hat color+style, modest long-sleeved outfit garment+colors, footwear, and 1 signature prop"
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
- 2 to 4 named characters maximum${customCast ? ' (always include every child-created character above, keeping their exact name, role, type, appearance, and personality)' : ''}. Every character MUST have a compact (25–40 word) locked English "visualAnchor" with 4–5 concrete details (age/build, hair or headscarf color, modest outfit garment+colors, 1 signature prop) so there is zero color drift or token bloat across pages.
- Protagonist agency: the young hero solves the central problem through observation, courage, cleverness, and choices — adults may mentor or complicate things, never swoop in to solve the climax or wrap conflict neatly over tea.
- The palette must be vibrant, harmonious, and high contrast.
- Write "title", "outline", "setting", character "name"/"description", and page "title"/"beat" in ${language}. Keep "style" and every character's "visualAnchor" strictly in English.
- Page 1 hooks the reader immediately; every middle page ends on a page-turn hook; the final page settles warmly.

Book request:
Format: ${isGraphic ? 'graphic novel' : 'chapter book'} for ${ageLabel}
Title: ${titleInstruction}
Author (the child): ${authorLabel}
Genre: ${GENRE_LABELS[request.genre]} — ${genreSeed(request.genre)}
Story idea: ${request.idea || (generateTitle ? '(invent something delightful based on the selected genre, setting, plot and reader age)' : '(invent something delightful that fits the title and genre)')}
Language for all reader-facing text: ${language}
Exact page count: ${request.pageCount}
Age band: ${style.band} (${style.vocabulary})
${creativeLines}${referenceBlock ? `\n\n${referenceBlock}` : ''}`;
  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: user },
  ];
}

export interface SinglePassStoryPage {
  title?: string;
  text?: string;
  panels?: { speaker?: string; text?: string; caption?: string; sfx?: string }[];
  visualIntensity?: 'quiet' | 'normal' | 'dramatic';
  visual?: {
    kind?: 'generated-full' | 'generated-spot' | 'reuse-scene' | 'typographic' | 'ambient';
    prompt?: string; aspectRatio?: ImageAspect; sourcePageIndex?: number;
    focus?: 'left' | 'center' | 'right' | 'zoom-in';
    emphasis?: 'sound-effect' | 'whisper' | 'pull-quote' | 'chapter-break';
    highlightText?: string; mood?: 'quiet' | 'dramatic' | 'warm';
    motif?: 'stars' | 'leaves' | 'waves' | 'clouds' | 'dots';
  };
}

export interface SinglePassStoryPlan {
  title?: string;
  bookTheme?: { presetId?: BookThemePresetId; ageTier?: AgeTier; artStylePrompt?: string };
  styleBible?: OutlineResponse['bible'];
  pages?: SinglePassStoryPage[];
}

export function isValidSinglePassStoryPlan(value: unknown, expectedPages?: number): value is SinglePassStoryPlan {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<SinglePassStoryPlan>;
  if (!Array.isArray(obj.pages) || obj.pages.length === 0) return false;
  if (expectedPages !== undefined && obj.pages.length !== expectedPages) return false;
  return obj.pages.every((page) => {
    if (!page || typeof page !== 'object') return false;
    const p = page as SinglePassStoryPage;
    return typeof p.title === 'string' && typeof p.text === 'string' && !!p.visual &&
      ['generated-full', 'generated-spot', 'reuse-scene', 'typographic', 'ambient'].includes(p.visual.kind ?? '');
  });
}

function singlePassBudgetInstruction(age: number, pageCount: number): string {
  const tier = age <= 4 ? '1-4' : age <= 8 ? '5-8' : '9+';
  if (tier === '1-4') return 'Tier 1-4: at most ceil(' + pageCount + ' × 0.85) generated-full images. Use typographic sound-effect or ambient for every remaining page. Target 5-15 words per page.';
  if (tier === '5-8') return 'Tier 5-8: at most ceil(' + pageCount + ' × 0.55) generated-full images and up to 2 generated-spot vignettes. Remaining pages must use reuse-scene (only an earlier generated-full page), typographic, or ambient. Target 15-35 words per page.';
  return 'Tier 9+: at most ceil(' + pageCount + ' × 0.30) generated images total. Prefer one opening generated-full image, then generated-spot vignettes. Remaining pages must be rich typographic (chapter-break or pull-quote) or ambient. Target 40-90 words per page.';
}

export function singlePassStoryMessages(request: GenerateRequest, author: string, context: PromptContext, generateTitle = false): ChatMessage[] {
  const style = ageStyle(request.age);
  const isArabic = request.language === 'ar';
  const language = isArabic ? 'Arabic (Modern Standard Arabic)' : 'English';
  const tier = request.age <= 4 ? '1-4' : request.age <= 8 ? '5-8' : '9+';
  const titleInstruction = generateTitle ? (isArabic ? 'invent a short vivid Arabic title in Arabic script' : 'invent a short delightful Title-Cased English title') : request.title;
  const settingDesc = settingPromptDescription(request.setting, request.customSetting);
  const plotDesc = plotPromptDescription(request.plot);
  const customCast = request.characters?.length ? request.characters.map((c) => '- ' + characterPromptSummary(c)).join('\n') : '';
  const references = verifiedReferencesPromptBlock(matchVerifiedReferences(context.verifiedReferences ?? [], { includeAdhkar: request.includeAdhkar, includeHadith: request.includeHadith, language: request.language, age: request.age, premise: [request.title, request.idea, GENRE_LABELS[request.genre], settingDesc, plotDesc, customCast].join(' ') }), request.language, request.tashkeelLevel);
  const schema = '{\n  "title": "short story title in ' + language + '",\n  "bookTheme": { "presetId": "sunlit-meadow|midnight-lantern|pop-art|paper-and-ink|oceanic", "ageTier": "' + tier + '", "artStylePrompt": "English art-direction sentence" },\n  "styleBible": { "setting": "setting in ' + language + '", "style": "English illustration style sentence", "palette": ["#RRGGBB"], "characters": [{ "name": "name in ' + language + '", "description": "description in ' + language + '", "visualAnchor": "25-40 word English visual anchor" }] },\n  "pages": [{ "title": "page title in ' + language + '", "text": "page text in ' + language + '", "panels": [], "visualIntensity": "quiet|normal|dramatic", "visual": { "kind": "generated-full|generated-spot|reuse-scene|typographic|ambient", "prompt": "English-only visual prompt when generated-*", "aspectRatio": "3:4|4:3|3:2|1:1", "sourcePageIndex": 1, "focus": "left|center|right|zoom-in", "emphasis": "sound-effect|whisper|pull-quote|chapter-break", "highlightText": "optional reader-facing text", "mood": "quiet|dramatic|warm", "motif": "stars|leaves|waves|clouds|dots" } }]\n}';
  const rules = [
    'Return exactly ' + request.pageCount + ' pages in story order and nothing outside the JSON object.',
    'Age tier: ' + tier + '. ' + singlePassBudgetInstruction(request.age, request.pageCount),
    'This is ONE planning pass: fully write title, theme, style bible, page prose/dialogue, and visual plan now. Do not output an outline or ask for a second story pass.',
    'Pick bookTheme.presetId to match the story mood, genre, and age: sunlit-meadow (bright nature/toddlers), midnight-lantern (bedtime/night/cozy), pop-art (playful/comic/energetic), paper-and-ink (ages 9+/history/mystery), oceanic (sea/science/discovery).',
    'Vary visualIntensity deliberately across pages: use "dramatic" on 1-2 climactic or turning-point generated-full pages for full-bleed cinematic spreads, "normal" for balanced illustrated spreads, and "quiet" for gentle breathing moments.',
    'Every page has exactly one visual kind. generated-* prompts are detailed English 2D cartoon art direction; other kinds must not request an image.',
    'Cartoon-only illustration lock: bookTheme.artStylePrompt, styleBible.style, and every visual.prompt MUST describe playful 2D children’s cartoon / storybook illustration only — NEVER photorealistic, NEVER photographs, NEVER live-action, NEVER 3D CGI render.',
    'reuse-scene sourcePageIndex must point to an earlier generated-full page (1-based page number), never the current or a future page.',
    'All styleBible.characters[].visualAnchor and every visual.prompt MUST be English, even for Arabic books. Reader-facing fields follow the story language.',
    'Use typographic for sound-effect, whisper, pull-quote or chapter-break moments (keep highlightText to 1-3 short punchy words max); use ambient for breathing space.',
  ];
  const user = 'Create a complete single-pass structured story plan.\nFormat: ' + (request.format === 'graphic' ? 'graphic novel' : 'chapter book') + '\nTitle: ' + titleInstruction + '\nAuthor: ' + author + '\nGenre: ' + GENRE_LABELS[request.genre] + ' — ' + genreSeed(request.genre) + '\nStory idea: ' + (request.idea || '(invent a delightful story that fits the request)') + '\nLanguage: ' + language + '\nExact page count: ' + request.pageCount + '\nAge: ' + request.age + '\nAge style: ' + style.vocabulary + '\n' + (settingDesc ? 'Setting: ' + settingDesc + '\n' : '') + (plotDesc ? 'Plot: ' + plotDesc + '\n' : '') + (customCast ? 'Child-defined characters:\n' + customCast + '\n' : '') + (references ? '\n' + references + '\n' : '') + '\nReturn exactly this JSON shape:\n' + schema + '\n\nRules:\n- ' + rules.join('\n- ') + '\n- Page 1 hooks immediately; middle pages end on a page-turn hook; final page resolves warmly.\n- Protagonist agency and existing Bushi safety guardrails apply. No markdown fences, commentary, or extra keys.';
  return [{ role: 'system', content: systemPrompt(context) }, { role: 'user', content: user }];
}

export interface NormalizedSinglePassStoryPlan {
  title: string;
  bookTheme: { presetId: BookThemePresetId; ageTier: AgeTier; artStylePrompt: string };
  styleBible?: OutlineResponse['bible'];
  pages: SinglePassStoryPage[];
}

export function validateAndNormalizeSinglePassPlan(value: unknown, request: GenerateRequest): NormalizedSinglePassStoryPlan {
  if (!isValidSinglePassStoryPlan(value, request.pageCount)) throw new Error('Single-pass story planner returned invalid JSON: expected ' + request.pageCount + ' complete pages.');
  const raw = value as SinglePassStoryPlan;
  const pages: SinglePassStoryPage[] = raw.pages!.map((page, i) => ({
    ...page,
    title: page.title!.trim() || 'Page ' + (i + 1),
    text: page.text!.trim(),
    panels: Array.isArray(page.panels)
      ? page.panels.slice(0, 4).map((p) => ({
          speaker: p.speaker?.trim() ?? '',
          text: p.text?.trim() ?? '',
          caption: p.caption?.trim() ?? '',
          ...(p.sfx?.trim() ? { sfx: p.sfx.trim() } : {}),
        }))
      : [],
    visualIntensity: (page.visualIntensity === 'quiet' || page.visualIntensity === 'dramatic' ? page.visualIntensity : 'normal') as 'quiet' | 'normal' | 'dramatic',
    visual: { ...page.visual },
  }));
  const tier: AgeTier = request.age <= 4 ? '1-4' : request.age <= 8 ? '5-8' : '9+';
  const presetId: BookThemePresetId =
    raw.bookTheme?.presetId && ['sunlit-meadow', 'midnight-lantern', 'pop-art', 'paper-and-ink', 'oceanic'].includes(raw.bookTheme.presetId)
      ? raw.bookTheme.presetId
      : 'sunlit-meadow';
  const ageTier: AgeTier =
    raw.bookTheme?.ageTier === '1-4' || raw.bookTheme?.ageTier === '5-8' || raw.bookTheme?.ageTier === '9+'
      ? raw.bookTheme.ageTier
      : tier;
  const artStylePrompt =
    typeof raw.bookTheme?.artStylePrompt === 'string' && raw.bookTheme.artStylePrompt.trim()
      ? raw.bookTheme.artStylePrompt.trim()
      : 'clean 2D children’s storybook illustration with expressive shapes, warm light, and uncluttered compositions';
  const theme = { presetId, ageTier, artStylePrompt };
  return { title: typeof raw.title === 'string' ? raw.title.trim() : '', bookTheme: theme, styleBible: raw.styleBible ?? undefined, pages };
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

export type { PlannedBeat } from '../../shared/types';

export function isValidOutlineResponse(value: unknown): value is OutlineResponse {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<OutlineResponse>;
  if (!Array.isArray(obj.pages) || obj.pages.length === 0) return false;
  return obj.pages.every((p) => p && typeof p === 'object' && (typeof p.title === 'string' || typeof p.beat === 'string'));
}

export function isValidStoryResponse(value: unknown): value is StoryResponse {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<StoryResponse>;
  if (!Array.isArray(obj.pages) || obj.pages.length === 0) return false;
  return obj.pages.every((p) => p && typeof p === 'object');
}

/** Keeps character visual anchors compact (~25–40 words, hard-capped at maxWords) to avoid per-page token bloat. */
export function compactVisualAnchor(raw: string, maxWords = 42): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  if (words.length <= maxWords) return cleaned;
  return words.slice(0, maxWords).join(' ').replace(/[,;:\-]+$/, '');
}

export function characterVisualAnchor(character: CharacterNote): string {
  const anchor = compactVisualAnchor(character.visualAnchor?.trim() || character.description);
  return `${character.name}: ${anchor}`;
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
  const bookLayout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
  const frequency = resolveIllustrationFrequency(book.illustrationFrequency, bookLayout);
  const graphic = bookLayout === 'comic-book' || book.format === 'graphic';
  const panelCount = graphic ? resolveComicPanelCount(book.comicPanelCount, book.age) : undefined;
  const count = beats.length;

  const beatList = beats
    .map((b, i) => {
      const pageNum = startIndex + i;
      const pageLayout = b.layout ?? defaultPageLayout(book, { index: pageNum, panels: [] });
      const aspect = aspectForLayout(pageLayout);
      const illustrated = shouldIllustratePage(pageNum, book.pageCount, frequency);
      if (!illustrated) {
        return `Page ${pageNum} [text-only page — set "illustration" to ""]: ${b.title} — ${b.beat}`;
      }
      return `Page ${pageNum} [layout: ${pageLayout}, image aspect: ${aspect}]: ${b.title} — ${b.beat}`;
    })
    .join('\n');

  const castLines = book.bible.characters.map((c) => `- ${characterVisualAnchor(c)}`);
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
    bookLayout === 'picture-book'
      ? '15-35 words, 1-2 short lyrical sentences designed to accompany a large illustration'
      : bookLayout === 'chapter-book'
        ? `${style.wordsPerPage} words (lean toward the upper end), ${style.sentencesPerPage} sentences, rich cozy chapter prose`
        : `${style.wordsPerPage} words, ${style.sentencesPerPage} sentences`;

  const shape = graphic
    ? `{
  "pages": [{
    "title": "short evocative page title in ${language}",
    "text": "one-line summary of the page action in ${language}",
    "panels": [{ "caption": "crisp narrator box in ${language} or empty string", "speaker": "character name or empty string", "text": "punchy spoken dialogue in ${language}, max 18 words", "sfx": "short expressive sound effect in ${language} (e.g. CRACK! / طرررق!) or empty string" }],
    "illustration": "English art prompt matching the page layout & aspect ratio, repeating verbatim the locked visualAnchor of ONLY the characters on this page, specifying exact panel count (for comic-strip) or single full-bleed scene (for non-comic-strip), hand placement for props, 12-15% safe margin, and ZERO text/bubbles/borders (or empty string if text-only)"
  }]
}`
    : `{
  "pages": [{
    "title": "short evocative page title in ${language}",
    "text": "full page prose in ${language}, ${proseBudget}, split into ${bookLayout === 'picture-book' ? '1-2 short lyrical paragraphs' : '2-3 airy paragraphs'} separated by \\n\\n",
    "panels": [],
    "illustration": "English art prompt matching the page layout & aspect ratio, repeating verbatim the locked visualAnchor of ONLY the characters on this page, naming every physical object from the text, explicit hand placement for props, 12-15% safe margin, and ZERO text/borders (or empty string if text-only)"
  }]
}`;

  const panelSpec = book.comicPanelCount
    ? `exactly ${panelCount} panels (chosen by the child)`
    : `${style.panelsPerPage} panels (NEVER leave an empty panel)`;
  const includeDetails = context.includeChildDetailsInPrompts === true;

  const formatGuidance = graphic
    ? `Format: Graphic Novel / Comic Book.
- On "comic-strip" pages: script ${panelSpec}. In "illustration", describe the EXACT matching panel layout: 2 panels = "2 equal side-by-side panels separated by a thin clean white gutter"; 3 panels = "3 panels (1 wide top panel over 2 equal bottom panels) separated by thin clean white gutters"; 4 panels = "4 equal panels in a clean 2x2 grid separated by thin clean white gutters". Zero empty boxes!
- On non-"comic-strip" pages ("top-banner", "split-left", "split-right", "chapter-opener"): script 1–2 punchy panels/captions AND make "illustration" ONE unified full-bleed dramatic scene with NO panel dividers.
- Give ${includeDetails ? `age-${book.age}` : `${style.band}`} readers witty, sharp dialogue, purposeful captions, occasional punchy SFX (in the "sfx" field, NEVER drawn in the art), and a clear page-turn hook on every page except the final page.`
    : bookLayout === 'picture-book'
      ? `Format: Picture Book (panels MUST be an empty array []).
- Word budget per page: ${proseBudget}. Keep each page brief, musical, and easy to read aloud (1 to 2 short paragraphs).
- Craft: concrete sensory detail, active verbs, warm rhythm, and a gentle page-turn pull at the end of every page except the last.`
      : `Format: Chapter Book (panels MUST be an empty array []).
- Word budget per page: ${proseBudget}. Fill the budget naturally so readers get immersive scenes without overflowing a printed page.
- Split each page into 2 to 3 airy paragraphs separated by a blank line (\\n\\n), with each speaker's dialogue on its own line — never one dense wall of text.
- Craft: Goal -> Conflict -> Turn on every page, grounded in 2–3 concrete senses, strong active verbs, cut filter words ("he saw/felt/noticed"), distinct character voices, protagonist agency, and a page-turn hook at the end of every page except the last.`;

  const languageCraftGuidance = isArabic
    ? `Arabic craft rules:
- Write eloquent, natural, living Modern Standard Arabic (فصحى معاصرة سَلِسة وحيّة) — never stiff translated English idioms.
- Use Arabic guillemets «...» for dialogue and Arabic punctuation (، ؟ ؛). Never use raw Markdown formatting like *italics* or **bold**.
- ${arabicTashkeelRule(book.tashkeelLevel, book.age)}`
    : `English craft rules:
- Use standard English double quotation marks ("...") for all dialogue — NEVER Arabic/French guillemets («...») and NEVER raw Markdown formatting like *italics* or **bold**.`;

  const authorLabel = includeDetails ? book.author : 'a young reader';
  const ageLabel = includeDetails ? `${book.age} (${style.band})` : `${style.band} reader`;

  const referenceBlock = verifiedReferencesPromptBlock(
    matchVerifiedReferences(context.verifiedReferences ?? [], {
      includeAdhkar: book.includeAdhkar,
      includeHadith: book.includeHadith,
      language: book.language,
      age: book.age,
      premise: [book.title, book.idea, book.outline, GENRE_LABELS[book.genre], settingDesc, plotDesc, beatList].join(' '),
    }),
    book.language,
    book.tashkeelLevel,
  );

  // Static per-book bible, craft guidance, schema, and rules stay at the top so prefix caching hits across every batch.
  const user = `Book: "${book.title}" by ${authorLabel}
Story outline: ${book.outline}
Setting: ${book.bible.setting}${settingDesc ? ` (World theme: ${settingDesc})` : ''}
${plotDesc ? `Plot arc to maintain throughout the book: ${plotDesc}\n` : ''}Illustration style: ${book.bible.style}
LOCKED Character Visual Anchors (repeat verbatim whenever a character appears — NEVER change garment or headscarf colors):
${cast}

Language for reader-facing text: ${language}
Reader age: ${ageLabel} — ${style.vocabulary}
${formatGuidance}
${languageCraftGuidance}

Return JSON with exactly this shape:
${shape}

Rules:
- Visual-text contract: every key object, animal, prop, or landmark named in an illustrated page's text/dialogue MUST be visibly described in its "illustration" prompt.
- Limb & framing discipline: max 1 clear drawable action per frame/panel, each character appears at most once per frame/panel (never duplicate the same character inside one frame), explicitly state hand placement when holding props, use medium/wide framing with 12–15% safe margin on all four edges so heads, hats, headscarves, and boots are never clipped.
- Full-bleed edge-to-edge artwork: NEVER ask for borders, picture frames, colored matting, letterboxing, text, letters, speech bubbles, captions, or SFX inside the image.
- Every non-empty "illustration" MUST be written strictly in English (use "" for text-only pages).
- Keep names, outfits, and colours identical to the cast list. Do not repeat the previous page's beat.

Current batch: write pages ${startIndex} to ${startIndex + count - 1}. "pages" MUST contain exactly ${count} entries in the exact order below.

Page plan:
${beatList}
${previousTail ? `\nThe previous page ended with:\n"${previousTail}"\nContinue smoothly without repeating that beat.` : ''}${referenceBlock ? `\n\n${referenceBlock}` : ''}`;

  return [
    { role: 'system', content: systemPrompt(context) },
    { role: 'user', content: user },
  ];
}

const CARTOON_ONLY_STYLE_RULE =
  '2D children’s cartoon storybook illustration only — playful bold friendly cartoon shapes, expressive stylized characters, crisp outlines or soft 2D gouache shading; strictly NO photorealism, NO photographs, NO real-life humans or real animals, NO live-action, NO 3D CGI render';

const NO_TEXT_RULE =
  'no text, letters, signs, labels or writing anywhere in the image — the artwork must contain absolutely no text of any kind: no title, no letters, no Arabic script, no English words, no calligraphy, no numbers, no captions, no speech bubbles, no comic sound-effect lettering, no lettering on signs, books or clothing, no logos, no watermark, no signature, in any language or script, and absolutely no decorative border, no picture frame, no colored matting, and no letterboxing';

function mergedCharacters(book: Book): CharacterNote[] {
  const entries: CharacterNote[] = [...book.bible.characters];
  const seen = new Set(entries.map((c) => c.name.trim().toLowerCase()));
  for (const character of book.characters ?? []) {
    const key = character.name.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    entries.push({
      name: character.name.trim(),
      description: formatCharacterDescriptionForBible(character),
    });
  }
  return entries;
}

function selectCast(book: Book, sceneText: string, maxFallback: number): CharacterNote[] {
  const cast = mergedCharacters(book);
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
    .map((c) => `${c.name} (${compactVisualAnchor(c.visualAnchor?.trim() || c.description)})`)
    .join('; ');
}

function styleSuffix(book: Book, characters: CharacterNote[], maxActorsLabel = '1 to 2 main characters'): string {
  const palette = book.bible.palette.length > 0 ? book.bible.palette.join(', ') : '#A855F7, #F5C451, #F472B6, #34D399';
  const cast = formatCharacterAnchors(characters);
  const settingDesc = settingPromptDescription(book.setting, book.customSetting);
  const settingLine = book.bible.setting || settingDesc || '';
  const themeArtStyle = book.bookTheme?.artStylePrompt?.trim() ?? '';
  const bibleStyle = book.bible.style.trim();
  const artDirection =
    themeArtStyle && bibleStyle && themeArtStyle.toLowerCase() !== bibleStyle.toLowerCase()
      ? `${bibleStyle}; ${themeArtStyle}`
      : bibleStyle || themeArtStyle || 'simple, clean 2D children cartoon storybook illustration, bold friendly shapes, soft flat shading, uncluttered background';
  return [
    CARTOON_ONLY_STYLE_RULE,
    artDirection,
    `colour palette: ${palette}`,
    cast ? `locked character appearance (keep exact clothing and headscarf/hair colours identical): ${cast}` : '',
    settingLine ? `setting: ${settingLine}` : '',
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

function selectCoverCast(book: Book): CharacterNote[] {
  const cast = mergedCharacters(book);
  if (cast.length === 0) return [];
  const mainNames = new Set(
    (book.characters ?? [])
      .filter((c) => c.role === 'main')
      .map((c) => c.name.trim().toLowerCase())
      .filter(Boolean),
  );
  if (mainNames.size > 0) {
    const mains = cast.filter((c) => mainNames.has(c.name.trim().toLowerCase()));
    const others = cast.filter((c) => !mainNames.has(c.name.trim().toLowerCase()));
    return [...mains, ...others].slice(0, 2);
  }
  return cast.slice(0, 2);
}

export function coverPrompt(book: Book, customSkillBlock = ''): string {
  const coverCast = selectCoverCast(book);
  const castBlock =
    coverCast.length > 0
      ? `\nFeatured characters (MUST match these exact locked designs — identical age, hair or headscarf colour, modest outfit, footwear, and signature prop as the interior story pages): ${formatCharacterAnchors(coverCast)}.`
      : '';
  return `Pure wordless 2D cartoon children's book cover illustration — artwork ONLY, absolutely ZERO text, ZERO typography, ZERO borders or matting.
Depict the main hero of "${book.title}" in one iconic, atmospheric, story-true moment: ${book.outline}${castBlock}
Composition: exact vertical 3:4 portrait, edge-to-edge full-bleed artwork with the environment continuing naturally to all four edges. Make the 1 to 2 featured characters large, expressive, and immediately recognizable at thumbnail size; together they should occupy approximately 55–70% of the canvas height. Keep faces, hands, and signature props at least 12-15% inside the canvas edges without making the characters tiny or distant; extend the environment behind this inset so there is no blank margin. Use the upper area as a calm but fully illustrated part of the scene so the application can overlay the title; never leave a blank header or footer. Keep one lower corner visually calm for a small age badge. One iconic story moment, one clear focal point, no collage, no mockup, no frame, no borders, no matting.
${styleSuffix(book, coverCast, '1 to 2 characters')}.
${customSkillBlock ? `${customSkillBlock}\n` : ''}Strict final check: ${NO_TEXT_RULE}. Pure edge-to-edge illustration only — no book title, no author name, no Arabic or English letters anywhere.`;
}

function comicLayoutDirective(panelCount: number): string {
  if (panelCount === 2) {
    return 'Horizontal 4:3 comic page with EXACTLY 2 equal side-by-side panels separated by a thin clean white gutter — strictly 2 panels total, ZERO 3rd or 4th panel, ZERO empty or blank boxes';
  }
  if (panelCount === 3) {
    return 'Horizontal 4:3 comic page with EXACTLY 3 panels (1 wide top panel above 2 equal bottom panels) separated by thin clean white gutters — strictly 3 panels total, ZERO 4th panel, ZERO empty or blank boxes';
  }
  if (panelCount >= 4) {
    return 'Horizontal 4:3 comic page divided into EXACTLY 4 clean, distinct cartoon panels in a 2x2 grid separated by thin clean white gutters — strictly 4 panels total, ZERO empty or blank boxes';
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
  const bookLayout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
  const base = page.image.prompt || page.text || page.title;
  const searchCorpus = [
    base,
    page.text,
    ...page.panels.map((p) => `${p.speaker} ${p.text} ${p.caption}`),
  ].join(' ');
  const sceneCast = selectCast(book, searchCorpus, 3);
  const effectivePanelCount =
    page.panels.length > 0 ? page.panels.length : resolveComicPanelCount(book.comicPanelCount, book.age);
  const composition = layoutCompositionDirective(layout, effectivePanelCount);

  if (layout === 'comic-strip') {
    return `Clean 2D cartoon graphic novel illustration. ${base}
${composition}. Bold clean cartoon shapes, expressive faces, one clear action per panel with natural hand placement, uncluttered backgrounds, 12-15% safe margin inside each panel so heads and hats are never cut off, ZERO speech bubbles, ZERO captions, ZERO sound-effect letters anywhere in the artwork. ${styleSuffix(book, sceneCast, 'at most 1 to 3 characters')}.`;
  }

  if (page.visual?.kind === 'generated-spot') {
    return `Clean 2D cartoon children's storybook spot illustration vignette. ${base}
Square 1:1 centered single focal motif or character moment on a soft uncluttered pastel background, zero borders or frames, natural hand placement. ${styleSuffix(book, sceneCast, '1 to 2 main characters')}.`;
  }

  if (bookLayout === 'picture-book') {
    return `Expansive, heartwarming 2D cartoon children's picture-book illustration. ${base}
${composition}. Rich visual storytelling with 1 to 2 focal characters, natural hand placement, and a charming, open storybook background. ${styleSuffix(book, sceneCast, '1 to 2 main characters')}.`;
  }

  return `Clean, uncluttered 2D cartoon children's storybook illustration. ${base}
${composition}. One clear focal moment with natural hand placement and a calm, atmospheric background. ${styleSuffix(book, sceneCast, 'at most 1 to 3 characters')}.`;
}

export function batchSize(age: number): number {
  const band = ageStyle(age).band;
  if (band === 'toddler') return 6;
  if (band === 'early') return 5;
  if (band === 'middle') return 4;
  return 3;
}
