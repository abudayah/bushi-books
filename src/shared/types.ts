import type { AccessState, AiCapabilities } from './access';
import type { UserErrorKey } from './errors';

export type BookFormat = 'chapter' | 'graphic';
export type BookLanguage = 'en' | 'ar';

export const PAGE_LAYOUTS = [
  'chapter-opener',
  'split-left',
  'split-right',
  'top-banner',
  'comic-strip',
] as const;
export type PageLayout = (typeof PAGE_LAYOUTS)[number];

export const IMAGE_ASPECTS = ['3:4', '4:3', '3:2', '1:1'] as const;
export type ImageAspect = (typeof IMAGE_ASPECTS)[number];

export const APP_THEMES = ['monochrome', 'classic', 'ocean', 'forest', 'sunset', 'lavender'] as const;
export type AppTheme = (typeof APP_THEMES)[number];

export const UI_LANGUAGES = ['en', 'ar'] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];

/** Global appearance: follow the OS, or a persisted manual override. */
export const COLOR_MODES = ['system', 'light', 'dark'] as const;
export type ColorMode = (typeof COLOR_MODES)[number];
export type ResolvedColorMode = 'light' | 'dark';

export const MAX_CHARACTERS = 4;

export const CHARACTER_ROLES = ['main', 'friend', 'family', 'pet', 'villain'] as const;
export type CharacterRole = (typeof CHARACTER_ROLES)[number];

export const CHARACTER_TYPES = ['human', 'animal', 'robot', 'fantasy', 'custom'] as const;
export type CharacterType = (typeof CHARACTER_TYPES)[number];

export const PERSONALITY_TRAITS = [
  'brave',
  'funny',
  'shy',
  'curious',
  'adventurous',
  'kind',
  'clever',
  'gentle',
] as const;
export type PersonalityTrait = (typeof PERSONALITY_TRAITS)[number];

export interface StoryCharacter {
  id: string;
  name: string;
  role: CharacterRole;
  type: CharacterType;
  customType?: string;
  appearance: string;
  personality: string[];
}

export const STORY_SETTINGS = [
  'enchanted-forest',
  'underwater-kingdom',
  'outer-space',
  'dinosaur-island',
  'magical-school',
  'desert-adventure',
  'futuristic-city',
  'custom',
  'bushi-decides',
] as const;
export type StorySetting = (typeof STORY_SETTINGS)[number];

export const STORY_PLOTS = [
  'exciting-adventure',
  'solving-mystery',
  'hidden-treasure',
  'rescuing-someone',
  'making-friend',
  'magical-power',
  'going-on-journey',
  'surprise-adventure',
  'bushi-decides',
] as const;
export type StoryPlot = (typeof STORY_PLOTS)[number];

export const ILLUSTRATION_FREQUENCIES = [
  'every-page',
  'every-2-3-pages',
  'cover-only',
  'bushi-decides',
] as const;
export type IllustrationFrequency = (typeof ILLUSTRATION_FREQUENCIES)[number];

export const BOOK_LAYOUT_CHOICES = [
  'picture-book',
  'text-and-picture',
  'comic-book',
  'chapter-book',
  'surprise-me',
] as const;
export type PageLayoutChoice = (typeof BOOK_LAYOUT_CHOICES)[number];
export type BookLayoutChoice = PageLayoutChoice;

export type ResolvedPageLayout = Exclude<PageLayoutChoice, 'surprise-me'>;
export type ResolvedIllustrationFrequency = Exclude<IllustrationFrequency, 'bushi-decides'>;

export const COMIC_PANEL_COUNTS = [2, 3, 4] as const;
export type ComicPanelCount = (typeof COMIC_PANEL_COUNTS)[number];

export const GENRES = [
  'adventure',
  'bedtime',
  'animals',
  'fantasy',
  'science',
  'kindness',
  'history',
] as const;
export type Genre = (typeof GENRES)[number];

export const GENRE_LABELS: Record<Genre, string> = {
  adventure: 'Adventure',
  bedtime: 'Bedtime',
  animals: 'Animal Friends',
  fantasy: 'Fantasy & Wonder',
  science: 'Science & Discovery',
  kindness: 'Kindness & Family',
  history: 'Golden Age History',
};

export const GENRE_LABELS_AR: Record<Genre, string> = {
  adventure: 'مغامرة',
  bedtime: 'حكايات النوم',
  animals: 'أصدقاء الحيوانات',
  fantasy: 'خيال وعجائب',
  science: 'علوم واكتشاف',
  kindness: 'لطف وعائلة',
  history: 'تاريخ العصر الذهبي',
};

export function genreLabel(genre: Genre, language: BookLanguage = 'en'): string {
  return language === 'ar' ? GENRE_LABELS_AR[genre] : GENRE_LABELS[genre];
}

export const AVATARS = ['🦊', '🐼', '🦉', '🐨', '🦄', '🐯', '🐧', '🐢', '🦋', '🐳', '🌙', '⭐'] as const;

export interface Profile {
  id: string;
  name: string;
  age: number;
  avatar: string;
  /** Per-reader accent theme; falls back to the app theme when absent. */
  theme?: AppTheme;
  createdAt: string;
}

export type ModelKind = 'text' | 'image' | 'audio' | 'video';

export interface ModelEntry {
  id: string;
  label: string;
  kind: ModelKind;
  enabled: boolean;
}

export const ROUTE_TASKS = ['outline', 'story', 'cover', 'page'] as const;
export type RouteTask = (typeof ROUTE_TASKS)[number];

/** Ordered model ids: first entry is the default, the rest are fallbacks. */
export type RoutingConfig = Record<RouteTask, string[]>;

export type StoryProvider = 'alibaba' | 'gemini';

export const TTS_PROVIDERS = ['gemini', 'system'] as const;
export type TtsProvider = (typeof TTS_PROVIDERS)[number];

export const TTS_TONES = [
  'warm-playful',
  'calm-bedtime',
  'dramatic-adventure',
  'expressive-theatre',
] as const;
export type TtsTone = (typeof TTS_TONES)[number];

export const TTS_SPEEDS = ['slow', 'normal', 'lively'] as const;
export type TtsSpeed = (typeof TTS_SPEEDS)[number];

export const TTS_VOICES = ['Sulafat', 'Aoede', 'Puck', 'Orus', 'Kore', 'Zephyr'] as const;
export type TtsVoice = (typeof TTS_VOICES)[number];

/** User-facing reading preferences, independent of provider/model/endpoint configuration. */
export interface ReadingPreferences {
  voice: TtsVoice;
  speed: TtsSpeed;
}

export interface ApiConfig {
  apiKey: string;
  baseUrl: string;
  imageApiKey: string;
  imageBaseUrl: string;
  timeoutMs: number;
  storyProvider?: StoryProvider;
  geminiApiKey?: string;
  geminiStoryModel?: string;
  ttsProvider?: TtsProvider;
  ttsVoice?: string;
  ttsTone?: TtsTone;
  ttsCustomDirection?: string;
  ttsSpeed?: TtsSpeed;
  /** M7 privacy minimisation: false by default so child's real name and exact age stay out of prompts unless opted in. */
  includeChildDetailsInPrompts?: boolean;
}

export interface SteeringCommand {
  id: string;
  title: string;
  text: string;
  enabled: boolean;
}

export interface McpServer {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

export interface Limits {
  maxPages: number;
  /** null means unlimited. */
  dailyBookLimit: number | null;
}

export interface PinRecord {
  salt: string;
  hash: string;
  updatedAt: string;
  algo?: 'scrypt' | 'sha256';
}

export interface Skill {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  content: string;
}

export const CUSTOM_SKILL_STAGES = ['outline', 'story', 'cover'] as const;
export type CustomSkillStage = (typeof CUSTOM_SKILL_STAGES)[number];

export const AGE_BANDS = ['toddler', 'early', 'middle', 'older'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

/** Hard cap enforced in the main process even when the renderer passes more ids. */
export const MAX_ACTIVE_CUSTOM_SKILLS = 3;
/** ~150 tokens: keeps a user skill from ballooning every prompt. */
export const MAX_CUSTOM_SKILL_INSTRUCTION_CHARS = 600;

/** Structured skill returned by the cloud compiler; plain-text authors never see prompt syntax. */
export interface CompiledCustomSkill {
  title: string;
  appliesTo: CustomSkillStage[];
  ageBands: AgeBand[];
  languages: BookLanguage[];
  instruction: string;
  safetyWarning?: string;
}

export interface CustomSkill extends CompiledCustomSkill {
  id: string;
  rawText: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomSkillInput {
  id?: string;
  rawText: string;
  title?: string;
  appliesTo?: CustomSkillStage[];
  ageBands?: AgeBand[];
  languages?: BookLanguage[];
  instruction?: string;
  enabled?: boolean;
  safetyWarning?: string;
}

export type VerifiedReferenceCategory = 'dua' | 'hadith';

/** Admin-curated Dua/Hadith text mirrored from the managed cloud config; quoted verbatim only. */
export interface VerifiedReferenceEntry {
  id: string;
  category: VerifiedReferenceCategory;
  titleAr: string;
  titleEn: string;
  arabic: string;
  english: string;
  source: string;
  tags: string[];
  ageBands: AgeBand[];
  enabled: boolean;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  thinkingTokens?: number;
}

export interface ProviderUsageBreakdown extends TokenUsage {
  imageCount: number;
}

export interface BookGenerationUsage extends TokenUsage {
  bookId: string;
  bookTitle: string;
  provider: StoryProvider;
  imageCount: number;
  modelsUsed: Partial<Record<RouteTask, string>>;
  completedAt: string;
  status: BookStatus;
  /** Per-provider token & image breakdown (e.g. Gemini for story + Alibaba for images/fallback). */
  byProvider?: Partial<Record<StoryProvider, ProviderUsageBreakdown>>;
}

export interface RuntimeInfo {
  routing: { task: RouteTask; models: string[] }[];
  catalog: ModelEntry[];
  skills: Omit<Skill, 'content'>[];
  mcpServers: McpServer[];
  recentUsage?: BookGenerationUsage[];
}

export interface AppConfig {
  schemaVersion?: number;
  version: number;
  pin: PinRecord | null;
  api: ApiConfig;
  limits: Limits;
  /** Dad-only live telemetry; PIN-gated, off by default so kids never see it. */
  debugMode: boolean;
  /** Application UI theme (independent of per-book configuration). */
  theme: AppTheme;
  /** Global light/dark preference; system follows the OS colour scheme. */
  colorMode: ColorMode;
  /** Application UI language (independent of per-book story language). */
  uiLanguage: UiLanguage;
  /** Local reading preferences; available in both access states. */
  reading: ReadingPreferences;
}

/** Config shape handed to the renderer: never contains the PIN hash or raw keys. */
export interface SafeConfig extends Omit<AppConfig, 'pin' | 'api'> {
  api: Omit<ApiConfig, 'apiKey' | 'imageApiKey' | 'geminiApiKey'> & {
    storyProvider: StoryProvider;
    geminiStoryModel: string;
    ttsProvider: TtsProvider;
    ttsVoice: string;
    ttsTone: TtsTone;
    ttsCustomDirection: string;
    ttsSpeed: TtsSpeed;
    hasApiKey: boolean;
    hasImageApiKey: boolean;
    hasGeminiApiKey: boolean;
    apiKeyHint: string;
    imageApiKeyHint: string;
    geminiApiKeyHint: string;
  };
  hasPin: boolean;
  pinUpdatedAt: string | null;
}

export interface CharacterNote {
  name: string;
  description: string;
  /** Locked English visual anchor (hair/hijab/hat color+style, exact modest garment colors, 1 signature prop). */
  visualAnchor?: string;
}

export interface StyleBible {
  setting: string;
  palette: string[];
  style: string;
  characters: CharacterNote[];
}

export type ImageSource = 'ai' | 'placeholder' | 'none';

export interface BookImage {
  file: string | null;
  thumbFile?: string | null;
  prompt: string;
  source: ImageSource;
  model: string | null;
  note?: string;
  aspect?: ImageAspect;
}

export interface Panel {
  speaker: string;
  text: string;
  caption: string;
  sfx?: string;
}

export type AgeTier = '1-4' | '5-8' | '9+';
export type BookThemePresetId =
  | 'sunlit-meadow'
  | 'midnight-lantern'
  | 'pop-art'
  | 'paper-and-ink'
  | 'oceanic';

export interface BookThemeConfig {
  presetId: BookThemePresetId;
  ageTier: AgeTier;
  artStylePrompt: string;
}

export type SceneVisual =
  | { kind: 'generated-full'; prompt: string; aspectRatio?: ImageAspect }
  | { kind: 'generated-spot'; prompt: string }
  | { kind: 'reuse-scene'; sourcePageIndex: number; focus: 'left' | 'center' | 'right' | 'zoom-in' }
  | {
      kind: 'typographic';
      emphasis: 'sound-effect' | 'whisper' | 'pull-quote' | 'chapter-break';
      highlightText?: string;
    }
  | {
      kind: 'ambient';
      mood: 'quiet' | 'dramatic' | 'warm';
      motif?: 'stars' | 'leaves' | 'waves' | 'clouds' | 'dots';
    };

export interface BookPage {
  index: number;
  title: string;
  text: string;
  panels: Panel[];
  image: BookImage;
  layout?: PageLayout;
  visual?: SceneVisual;
  visualIntensity?: 'quiet' | 'normal' | 'dramatic';
}

export type BookStatus = 'generating' | 'complete' | 'cancelled' | 'failed';

export interface PlannedBeat {
  title: string;
  beat: string;
  layout?: PageLayout;
}

export const TASHKEEL_LEVELS = ['auto', 'full', 'light'] as const;
/** Arabic diacritisation level for classroom readers. */
export type TashkeelLevel = (typeof TASHKEEL_LEVELS)[number];

export type CloudMode = 'teacher' | 'family';

export type AppWorkspaceMode = 'family' | 'teacher' | 'kids';

export interface CloudQuotaBucket {
  used: number;
  limit: number;
}

export interface CloudQuotaInfo {
  utcDate: string;
  resetsAt: string;
  books: CloudQuotaBucket;
  secondary: CloudQuotaBucket;
}

/** Renderer-safe activation state: never carries the installation token. */
export interface CloudStatus {
  /** A per-installation credential is stored; see accessState for the actual entitlement. */
  activated: boolean;
  accessState: AccessState;
  capabilities: AiCapabilities;
  displayName: string | null;
  activationGroupId: string | null;
  /** Connectivity is tracked separately so an offline activated install is never shown as unactivated. */
  online: boolean;
  revoked: boolean;
  revokedReason: string | null;
  /** Legacy pilot fields kept for compatibility; the unified UI does not branch on them. */
  mode: CloudMode | null;
  label: string | null;
  apiBaseUrl: string | null;
  quota: CloudQuotaInfo | null;
  configVersion: string | number | null;
}

export interface CloudActivateParams {
  code: string;
  displayName: string;
  email: string;
}

export interface CloudCachedConfigSummary {
  config: Record<string, unknown>;
  configVersion: string | number | null;
  quota: CloudQuotaInfo | null;
  updatedAt: string;
}

export interface CloudCompiledSkill {
  skillId: string;
  /** Structured compiler output; older mocks/servers may still return a plain string. */
  compiled: CompiledCustomSkill | string;
  model: string;
}

export interface CloudSkillCompileResult extends CloudCompiledSkill {
  quota: CloudQuotaInfo | null;
}

export interface CloudEventPayload {
  type: string;
  payload?: Record<string, unknown>;
}

export const FEEDBACK_TYPES = ['suggestion', 'issue', 'rating'] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_RATINGS = ['loved', 'okay', 'disliked'] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

export const FEEDBACK_TAGS = [
  'great_story',
  'weird_image',
  'arabic_tashkeel',
  'voice_issue',
  'too_long',
  'too_short',
  'other',
] as const;
export type FeedbackTag = (typeof FEEDBACK_TAGS)[number];

export interface FeedbackSubmitRequest {
  type: FeedbackType;
  message?: string;
  rating?: FeedbackRating;
  tags?: FeedbackTag[];
  /** 0 = cover, 1-based page.index = story page. */
  pageIndex?: number;
  screen: string;
  bookId?: string;
  bookTitle?: string;
  language: UiLanguage;
}

export interface Book {
  schemaVersion?: number;
  id: string;
  profileId: string;
  title: string;
  idea: string;
  author: string;
  format: BookFormat;
  genre: Genre;
  language: BookLanguage;
  age: number;
  pageCount: number;
  favorite: boolean;
  bundled?: boolean;
  status: BookStatus;
  createdAt: string;
  updatedAt: string;
  outline: string;
  bible: StyleBible;
  /** Saved page plan, so a failed book can resume without paying for the outline again. */
  beats?: PlannedBeat[];
  cover: BookImage;
  pages: BookPage[];
  modelsUsed: Partial<Record<RouteTask, string>>;
  warnings: string[];
  /** Optional visual theme configuration for the polymorphic scene engine. */
  bookTheme?: BookThemeConfig;
  /** Optional creative builder configuration (preserved for backwards compatibility with older books). */
  characters?: StoryCharacter[];
  setting?: StorySetting;
  customSetting?: string;
  plot?: StoryPlot;
  illustrationFrequency?: IllustrationFrequency;
  pageLayout?: PageLayoutChoice;
  comicPanelCount?: ComicPanelCount;
  isClassroom?: boolean;
  includeAdhkar?: boolean;
  includeHadith?: boolean;
  tashkeelLevel?: TashkeelLevel;
  customSkillIds?: string[];
}

export interface BookSummary {
  id: string;
  profileId: string;
  title: string;
  author: string;
  format: BookFormat;
  genre: Genre;
  language: BookLanguage;
  age: number;
  pageCount: number;
  readyPages: number;
  favorite: boolean;
  bundled?: boolean;
  status: BookStatus;
  createdAt: string;
  updatedAt: string;
  coverFile: string | null;
  coverThumbFile?: string | null;
  coverSource: ImageSource;
}

export interface GenerateRequest {
  profileId: string;
  title: string;
  idea: string;
  format: BookFormat;
  genre: Genre;
  language: BookLanguage;
  pageCount: number;
  age: number;
  characters?: StoryCharacter[];
  setting?: StorySetting;
  customSetting?: string;
  plot?: StoryPlot;
  illustrationFrequency?: IllustrationFrequency;
  pageLayout?: PageLayoutChoice;
  comicPanelCount?: ComicPanelCount;
  isClassroom?: boolean;
  includeAdhkar?: boolean;
  includeHadith?: boolean;
  tashkeelLevel?: TashkeelLevel;
  customSkillIds?: string[];
}

export type GenerationPhase =
  | 'queued'
  | 'outline'
  | 'story'
  | 'cover'
  | 'page'
  | 'done'
  | 'cancelled'
  | 'error';

export interface DebugLogEntry {
  id: string;
  at: string;
  phase: GenerationPhase;
  model: string | null;
  transport?: string;
  durationMs?: number;
  status: 'start' | 'ok' | 'fallback' | 'error';
  title: string;
  detail?: string;
  usage?: TokenUsage;
  imageCount?: number;
}

export interface DiagnosticEntry {
  id: string;
  at: string;
  level: 'error' | 'warn' | 'debug';
  source: string;
  message: string;
  detail?: string;
  status?: number;
  model?: string | null;
  durationMs?: number;
  usage?: TokenUsage;
  imageCount?: number;
}

export interface DiagnosticsReport {
  text: string;
  count: number;
  lastAt: string | null;
}

export interface DiagnosticsExportResult {
  ok: boolean;
  filePath: string | null;
  cancelled: boolean;
  message: string;
}

export interface GenerationProgress {
  jobId: string;
  bookId: string;
  phase: GenerationPhase;
  message: string;
  percent: number;
  pageIndex: number | null;
  totalPages: number;
  book: Book | null;
  error: string | null;
  errorCode?: UserErrorKey | null;
  activeModel: string | null;
  debugLog: DebugLogEntry[];
  usage?: TokenUsage & { imageCount: number };
  firstSpreadReady?: boolean;
}

export interface RegenerateRequest {
  bookId: string;
  /** null regenerates the cover, otherwise the 1-based page index. */
  pageIndex: number | null;
  /** Optional flag/reason when triggered from "Something looks wrong". */
  reason?: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  models: string[];
  imageOk: boolean | null;
  imageMessage: string;
}

export interface GeminiTestResult {
  ok: boolean;
  message: string;
  models: string[];
}

export interface TtsSynthesizeResult {
  ok: boolean;
  audioUrl: string | null;
  mimeType: string | null;
  model: string | null;
  voice: string;
  cached: boolean;
  fallbackToSystem: boolean;
  message?: string;
  /** Technical cause (HTTP status / provider body) for diagnostics; never shown to the child. */
  detail?: string;
}

export interface TtsPreviewResult {
  ok: boolean;
  audioDataUrl: string | null;
  mimeType: string | null;
  model: string | null;
  voice: string;
  message: string;
  detail?: string;
}

export interface PdfExportRequest {
  bookId: string;
  /** Absolute destination chosen by the user; when omitted a save dialog is shown. */
  destination?: string;
}

export interface PdfExportResult {
  ok: boolean;
  filePath: string | null;
  cancelled: boolean;
  message: string;
}

export interface AppInfo {
  version: string;
  userDataPath: string;
  libraryPath: string;
  skillsPath: string;
  platform: string;
  packaged: boolean;
}

export interface DailyUsage {
  day: string;
  count: number;
  limit: number | null;
  remaining: number | null;
}

export type UpdateState = 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'current' | 'error' | 'unsupported';

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  newVersion: string | null;
  percent: number;
  message: string;
  releaseUrl: string;
}