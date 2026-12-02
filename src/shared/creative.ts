import {
  BOOK_LAYOUT_CHOICES,
  CHARACTER_ROLES,
  CHARACTER_TYPES,
  COMIC_PANEL_COUNTS,
  ILLUSTRATION_FREQUENCIES,
  MAX_CHARACTERS,
  STORY_PLOTS,
  STORY_SETTINGS,
  type BookFormat,
  type BookLanguage,
  type CharacterRole,
  type CharacterType,
  type ComicPanelCount,
  type Genre,
  type IllustrationFrequency,
  type PageLayoutChoice,
  type ResolvedIllustrationFrequency,
  type ResolvedPageLayout,
  type StoryCharacter,
  type StoryPlot,
  type StorySetting,
} from './types';

export function normalizeCharacters(input: unknown): StoryCharacter[] {
  if (!Array.isArray(input)) return [];
  const out: StoryCharacter[] = [];
  for (let i = 0; i < input.length && out.length < MAX_CHARACTERS; i += 1) {
    const raw = input[i] as Partial<StoryCharacter> | null | undefined;
    if (!raw || typeof raw !== 'object') continue;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 50) : '';
    if (!name) continue;
    const role: CharacterRole = CHARACTER_ROLES.includes(raw.role as CharacterRole)
      ? (raw.role as CharacterRole)
      : 'main';
    const type: CharacterType = CHARACTER_TYPES.includes(raw.type as CharacterType)
      ? (raw.type as CharacterType)
      : 'human';
    const customType =
      type === 'custom' && typeof raw.customType === 'string'
        ? raw.customType.trim().slice(0, 40)
        : undefined;
    const appearance = typeof raw.appearance === 'string' ? raw.appearance.trim().slice(0, 240) : '';
    const personality = Array.isArray(raw.personality)
      ? raw.personality
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 30))
          .slice(0, 6)
      : [];
    out.push({
      id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 40) : `char_${i + 1}`,
      name,
      role,
      type,
      ...(customType ? { customType } : {}),
      appearance,
      personality,
    });
  }
  return out;
}

export function normalizeSetting(input: unknown): StorySetting | undefined {
  return STORY_SETTINGS.includes(input as StorySetting) ? (input as StorySetting) : undefined;
}

export function normalizePlot(input: unknown): StoryPlot | undefined {
  return STORY_PLOTS.includes(input as StoryPlot) ? (input as StoryPlot) : undefined;
}

export function normalizeIllustrationFrequency(input: unknown): IllustrationFrequency | undefined {
  return ILLUSTRATION_FREQUENCIES.includes(input as IllustrationFrequency)
    ? (input as IllustrationFrequency)
    : undefined;
}

export function normalizePageLayout(input: unknown): PageLayoutChoice | undefined {
  return BOOK_LAYOUT_CHOICES.includes(input as PageLayoutChoice) ? (input as PageLayoutChoice) : undefined;
}

export function normalizeComicPanelCount(input: unknown): ComicPanelCount | undefined {
  const n = Number(input);
  return COMIC_PANEL_COUNTS.includes(n as ComicPanelCount) ? (n as ComicPanelCount) : undefined;
}

export function resolvePageLayout(
  layout: PageLayoutChoice | undefined,
  format: BookFormat,
  age: number,
  genre: Genre,
): ResolvedPageLayout {
  if (layout && layout !== 'surprise-me') return layout;
  if (layout === 'surprise-me') {
    if (age <= 5) return 'picture-book';
    if (age <= 8) return 'text-and-picture';
    if (genre === 'adventure' || genre === 'science') return 'comic-book';
    return 'chapter-book';
  }
  return format === 'graphic' ? 'comic-book' : 'text-and-picture';
}

export function resolveBookFormat(
  layout: PageLayoutChoice | undefined,
  fallbackFormat: BookFormat,
  age: number,
  genre: Genre,
): BookFormat {
  const resolved = resolvePageLayout(layout, fallbackFormat, age, genre);
  return resolved === 'comic-book' ? 'graphic' : 'chapter';
}

export function resolveIllustrationFrequency(
  frequency: IllustrationFrequency | undefined,
  resolvedLayout: ResolvedPageLayout,
): ResolvedIllustrationFrequency {
  if (frequency && frequency !== 'bushi-decides') return frequency;
  if (frequency === 'bushi-decides') {
    if (resolvedLayout === 'chapter-book') return 'every-2-3-pages';
    return 'every-page';
  }
  return 'every-page';
}

export function resolveComicPanelCount(count: ComicPanelCount | undefined, age: number): ComicPanelCount {
  if (count && COMIC_PANEL_COUNTS.includes(count)) return count;
  if (age <= 5) return 2;
  if (age <= 9) return 3;
  return 4;
}

/**
 * Decides whether an interior page (1-based index) gets an AI illustration.
 * Cover illustration is always painted separately; this controls interior pages only.
 */
export function shouldIllustratePage(
  pageIndex: number,
  totalPages: number,
  frequency: ResolvedIllustrationFrequency,
): boolean {
  if (frequency === 'every-page') return true;
  if (frequency === 'cover-only') return false;
  // every-2-3-pages: illustrate page 1 and then every 2 pages (short books <= 6) or every 3 pages (longer books)
  const step = totalPages <= 6 ? 2 : 3;
  return pageIndex === 1 || (pageIndex - 1) % step === 0;
}

const SETTING_PROMPTS: Record<Exclude<StorySetting, 'custom' | 'bushi-decides'>, string> = {
  'enchanted-forest':
    'an enchanted forest with towering glowing lantern trees, winding mossy paths, gentle fireflies, and cozy woodland clearings',
  'underwater-kingdom':
    'a bright underwater coral kingdom with shimmering pearl arches, gentle sea turtles, glowing kelp gardens, and friendly ocean towns',
  'outer-space':
    'a wonder-filled outer space realm with colourful ringed planets, friendly starlight stations, comet trails, and cozy spaceships',
  'dinosaur-island':
    'a lush sunlit dinosaur island with emerald ferns, sparkling waterfalls, and gentle friendly dinosaurs roaming safely',
  'magical-school':
    'a cheerful magical school of wonder with sunlit arched libraries, floating star globes, invention workshops, and friendly courtyards',
  'desert-adventure':
    'a warm golden desert adventure with rolling amber dunes, star-filled oasis gardens, lantern-lit tents, and friendly camels',
  'futuristic-city':
    'a bright, hopeful futuristic city with clean solar sky-bridges, rooftop gardens, helpful little bots, and colourful flying trams',
};

export function settingPromptDescription(
  setting: StorySetting | undefined,
  customSetting?: string,
): string | null {
  if (!setting || setting === 'bushi-decides') return null;
  if (setting === 'custom') {
    const trimmed = (customSetting ?? '').trim();
    return trimmed ? trimmed : null;
  }
  return SETTING_PROMPTS[setting];
}

const PLOT_PROMPTS: Record<Exclude<StoryPlot, 'bushi-decides'>, string> = {
  'exciting-adventure':
    'an exciting, upbeat adventure with clever teamwork, colourful discoveries, and a joyful safe return',
  'solving-mystery':
    'solving a fun kid-friendly mystery step by step using observation, clues, curiosity, and a heartwarming reveal',
  'hidden-treasure':
    'following clues or a map to find a hidden treasure that turns out to be even more meaningful than gold',
  'rescuing-someone':
    'bravely and kindly helping or rescuing a friend, pet, or creature in gentle peril using cleverness and teamwork',
  'making-friend':
    'meeting someone new and shy or different, overcoming a small misunderstanding, and building a warm friendship',
  'magical-power':
    'discovering a gentle, wondrous magical ability and learning to use it responsibly to help others',
  'going-on-journey':
    'setting out on a memorable journey across interesting landmarks, learning something new at each stop',
  'surprise-adventure':
    'an unexpected twist that turns an ordinary day into a delightful surprise adventure full of smiles',
};

export function plotPromptDescription(plot: StoryPlot | undefined): string | null {
  if (!plot || plot === 'bushi-decides') return null;
  return PLOT_PROMPTS[plot];
}

const ROLE_LABELS_PROMPT: Record<CharacterRole, string> = {
  main: 'main character (hero)',
  friend: 'loyal friend',
  family: 'family member',
  pet: 'beloved pet companion',
  villain: 'kid-friendly mischievous rival/troublemaker (wholesome, never scary or cruel; learns kindness or is outsmarted gently)',
};

const TYPE_LABELS_PROMPT: Record<CharacterType, string> = {
  human: 'human',
  animal: 'animal',
  robot: 'friendly robot',
  fantasy: 'fantasy creature',
  custom: 'custom character',
};

export function characterTypeLabelForPrompt(character: StoryCharacter): string {
  if (character.type === 'custom' && character.customType?.trim()) {
    return character.customType.trim();
  }
  return TYPE_LABELS_PROMPT[character.type];
}

export function characterPromptSummary(character: StoryCharacter): string {
  const parts: string[] = [
    `${character.name} — role: ${ROLE_LABELS_PROMPT[character.role]}`,
    `type: ${characterTypeLabelForPrompt(character)}`,
  ];
  if (character.appearance.trim()) {
    parts.push(`appearance: ${character.appearance.trim()}`);
  }
  if (character.personality.length > 0) {
    parts.push(`personality: ${character.personality.join(', ')}`);
  }
  return parts.join('; ');
}

export function formatCharacterDescriptionForBible(character: StoryCharacter): string {
  const parts: string[] = [characterTypeLabelForPrompt(character)];
  if (character.appearance.trim()) parts.push(character.appearance.trim());
  if (character.personality.length > 0) parts.push(`personality: ${character.personality.join(', ')}`);
  return parts.join(', ');
}

export interface CharacterPreset {
  name: string;
  role: CharacterRole;
  type: CharacterType;
  customType?: string;
  appearance: string;
  personality: string[];
}

const BUSHI_CHARACTER_PRESETS_EN: CharacterPreset[] = [
  {
    name: 'Zizo',
    role: 'main',
    type: 'human',
    appearance: 'A cheerful 8-year-old wearing a bright teal tunic with long sleeves, cozy boots, and a round brass compass around his neck.',
    personality: ['curious', 'brave'],
  },
  {
    name: 'Luna',
    role: 'friend',
    type: 'human',
    appearance: 'A smiling girl with a soft lavender headscarf, a yellow long-sleeved cardigan, and a sketchbook tucked under her arm.',
    personality: ['kind', 'clever'],
  },
  {
    name: 'Pip',
    role: 'pet',
    type: 'animal',
    appearance: 'A fluffy little golden fennec fox with oversized ears and a tiny star-patterned scarf.',
    personality: ['funny', 'adventurous'],
  },
  {
    name: 'Bolt-7',
    role: 'friend',
    type: 'robot',
    appearance: 'A round, friendly mint-green helper robot with glowing amber eyes, bouncy spring feet, and a little backpack.',
    personality: ['clever', 'funny'],
  },
  {
    name: 'Captain Ahmed',
    role: 'family',
    type: 'human',
    appearance: 'A warm grandfather with a neat silver beard, navy long-sleeved coat, and a wooden spyglass.',
    personality: ['gentle', 'brave'],
  },
  {
    name: 'Noora the Cloud Dragon',
    role: 'friend',
    type: 'fantasy',
    appearance: 'A tiny pastel-blue friendly dragon with puffy cotton wings and sparkling golden freckles.',
    personality: ['shy', 'kind'],
  },
  {
    name: 'Milo the Mischievous Magpie',
    role: 'villain',
    type: 'animal',
    appearance: 'A dapper black-and-white magpie wearing a tiny tilted purple cap who loves borrowing shiny spoons.',
    personality: ['clever', 'funny'],
  },
];

const BUSHI_CHARACTER_PRESETS_AR: CharacterPreset[] = [
  {
    name: 'زيزو',
    role: 'main',
    type: 'human',
    appearance: 'طفل مبتسم يرتدي قميصاً فيروزياً بأكمام طويلة، وحذاءً مريحاً، ويحمل بوصلة نحاسية صغيرة.',
    personality: ['curious', 'brave'],
  },
  {
    name: 'لونا',
    role: 'friend',
    type: 'human',
    appearance: 'فتاة لطيفة ترتدي حجاباً بنفسجياً ناعماً وسترة صفراء بأكمام طويلة، وتحمل دفتر رسم جميلاً.',
    personality: ['kind', 'clever'],
  },
  {
    name: 'فستق',
    role: 'pet',
    type: 'animal',
    appearance: 'ثعلب صحراوي صغير ذهبي اللون بأذنين كبيرتين ووشاح صغير مزين بالنجوم.',
    personality: ['funny', 'adventurous'],
  },
  {
    name: 'بريق-٧',
    role: 'friend',
    type: 'robot',
    appearance: 'روبوت صغير ودود بلون أخضر نعناعي، له عينان مضيئتان وحقيبة ظهر صغيرة.',
    personality: ['clever', 'funny'],
  },
  {
    name: 'القبطان أحمد',
    role: 'family',
    type: 'human',
    appearance: 'جد حنون بلحية فضية مرتبة، يرتدي معطفاً كحلياً طويلاً ويحمل منظاراً خشبياً.',
    personality: ['gentle', 'brave'],
  },
  {
    name: 'نورة سحابة الغيم',
    role: 'friend',
    type: 'fantasy',
    appearance: 'تنين صغير ودود بلون أزرق سماوي، له أجنحة قطنية ناعمة وبريق ذهبي لطيف.',
    personality: ['shy', 'kind'],
  },
  {
    name: 'كركور الغراب المشاكس',
    role: 'villain',
    type: 'animal',
    appearance: 'طائر ظريف بقبعة بنفسجية صغيرة يحب استعارة الأشياء اللامعة وإخفاءها مازحاً.',
    personality: ['clever', 'funny'],
  },
];

export function inventBushiCharacter(
  language: BookLanguage,
  existingNames: string[],
  seedIndex = 0,
): StoryCharacter {
  const pool = language === 'ar' ? BUSHI_CHARACTER_PRESETS_AR : BUSHI_CHARACTER_PRESETS_EN;
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const available = pool.filter((preset) => !taken.has(preset.name.toLowerCase()));
  const list = available.length > 0 ? available : pool;
  const chosen = list[Math.abs(seedIndex) % list.length];
  return {
    id: `char_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: chosen.name,
    role: chosen.role,
    type: chosen.type,
    ...(chosen.customType ? { customType: chosen.customType } : {}),
    appearance: chosen.appearance,
    personality: [...chosen.personality],
  };
}

 
export interface VisualBudgetPage {
  text?: string;
  visual?: {
    kind?: string;
    prompt?: string;
    aspectRatio?: '3:4' | '4:3' | '3:2' | '1:1';
    sourcePageIndex?: number;
    focus?: 'left' | 'center' | 'right' | 'zoom-in';
    emphasis?: 'sound-effect' | 'whisper' | 'pull-quote' | 'chapter-break';
    highlightText?: string;
    mood?: 'quiet' | 'dramatic' | 'warm';
    motif?: 'stars' | 'leaves' | 'waves' | 'clouds' | 'dots';
  };
  visualIntensity?: 'quiet' | 'normal' | 'dramatic';
}

export function normalizeVisualBudget<T extends VisualBudgetPage>(pages: T[], age: number): T[] {
  const tier = age <= 4 ? '1-4' : age <= 8 ? '5-8' : '9+';
  const maxWords = tier === '1-4' ? 15 : tier === '5-8' ? 35 : 90;
  const trimWords = (value: unknown): unknown => {
    if (typeof value !== 'string') return value;
    const words = value.trim().split(/\s+/).filter(Boolean);
    return words.length > maxWords ? words.slice(0, maxWords).join(' ') : value.trim();
  };
  const fullLimit = Math.max(0, Math.ceil(pages.length * (tier === '1-4' ? 0.85 : tier === '5-8' ? 0.55 : 0.30)));
  let fullCount = 0;
  let spotCount = 0;
  const priorFull = new Set<number>();
  return pages.map((page, index) => {
    const visual = page.visual ?? {};
    page = { ...page, text: trimWords(page.text) } as T;
    const kind = visual.kind;
    const make = (nextKind: string, extra: Record<string, unknown> = {}): T => ({
      ...page,
      visual: { ...visual, kind: nextKind, ...extra },
      visualIntensity: nextKind === 'ambient' ? 'quiet' : page.visualIntensity ?? 'normal',
    });
    const canGenerateFull = tier === '9+' ? fullCount + spotCount < fullLimit : fullCount < fullLimit;
    if (kind === 'generated-full' && canGenerateFull) {
      fullCount += 1;
      priorFull.add(index);
      return page;
    }
    if (kind === 'generated-full') {
      if (tier === '5-8' && priorFull.size > 0) {
        return make('reuse-scene', { sourcePageIndex: Math.max(...priorFull) + 1, focus: visual.focus ?? 'center', prompt: '' });
      }
      return make('typographic', { emphasis: visual.emphasis ?? (tier === '9+' ? 'pull-quote' : 'sound-effect'), prompt: '' });
    }
    if (kind === 'generated-spot' && tier === '5-8' && spotCount < 2) {
      spotCount += 1;
      return page;
    }
    if (kind === 'generated-spot' && tier === '9+' && fullCount + spotCount < fullLimit) {
      spotCount += 1;
      return page;
    }
    if (kind === 'generated-spot') return make('ambient', { mood: 'quiet', prompt: '' });
    if (kind === 'reuse-scene') {
      const source = Number(visual.sourcePageIndex);
      if (tier === '5-8' && Number.isInteger(source) && source >= 1 && source <= index && priorFull.has(source - 1)) {
        return make('reuse-scene', { sourcePageIndex: source });
      }
      return make('ambient', { mood: 'quiet', prompt: '' });
    }
    if (kind === 'typographic') return make('typographic', { prompt: '' });
    if (kind === 'ambient') return make('ambient', { prompt: '' });
    if (tier === '9+' && index === 0 && fullCount + spotCount < fullLimit) {
      fullCount += 1;
      priorFull.add(index);
      return make('generated-full');
    }
    return make('ambient', { mood: 'warm', prompt: '' });
  });
}
