export type InstallationMode = 'teacher' | 'family';
export type SkillScope = 'outline' | 'story' | 'cover';
export type AgeBand = 'toddler' | 'early' | 'middle' | 'older';
export type BookLanguage = 'ar' | 'en';
export type AiProvider = 'alibaba' | 'gemini' | 'bedrock' | 'bfl' | 'recraft' | 'inworld';
export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH';

/** Configurable route slots; several tasks can share one slot (explain→skillCompile, safety→outline). */
export type RouteSlot = 'outline' | 'story' | 'cover' | 'pageImage' | 'pageSpotImage' | 'tts' | 'stt' | 'skillCompile';

/** One concrete provider/model pair the router can attempt for a task. */
export interface RouteCandidate {
  provider: AiProvider;
  model: string;
}

export type AiTaskType =
  | 'outline'
  | 'story'
  | 'cover'
  | 'page_image'
  | 'spot_image'
  | 'tts'
  | 'stt'
  | 'skill_compile'
  | 'explain'
  | 'safety';

export type AiGenerationStatus = 'running' | 'completed' | 'failed';

export interface AiGenerationRecord {
  installationId: string;
  idempotencyKey: string;
  activationGroupId: string;
  task: AiTaskType;
  bookId?: string;
  requestHash: string;
  status: AiGenerationStatus;
  resultJson?: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
  errorStatus?: number;
  leaseExpiresAt: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActivationCodeRecord {
  codeHash: string;
  codePreview: string; // e.g. BUSHI-****-7K2P (never store plaintext code)
  label: string;
  mode: InstallationMode;
  dailyBookLimit: number;
  /** Entitlement owner shared by every device that redeems this code. */
  activationGroupId?: string;
  /** Blocks new registrations without affecting already-activated devices. */
  redemptionsPaused?: boolean;
  redemptionCount?: number;
  lastRedeemedAt?: string;
  rotatedAt?: string;
  createdAt: string;
  /** Legacy single-use fields, retained for pilot history. */
  redeemedAt?: string;
  installationId?: string;
  revoked?: boolean;
}

/** Stable entitlement owner: one code group, many installations, one shared allowance. */
export interface ActivationGroupRecord {
  activationGroupId: string;
  label: string;
  revoked: boolean;
  redemptionsPaused: boolean;
  dailyBookLimit: number;
  dailySecondaryLimit: number;
  developerModeEnabled: boolean;
  /** Optional per-activation overrides of the global capability defaults. */
  capabilities?: Partial<AiCapabilities>;
  createdAt: string;
  updatedAt: string;
  /** True for groups synthesised from a pre-unification pilot installation. */
  legacy?: boolean;
}

export interface InstallationRecord {
  installationId: string;
  tokenHash: string;
  label: string;
  displayName?: string;
  /** Adult/organizer contact collected at activation; owner-visible PII, absent on pilot installations. */
  email?: string;
  mode: InstallationMode;
  activationGroupId?: string;
  dailyBookLimit: number;
  dailySecondaryLimit: number; // image regens, TTS, skill compiles
  revoked: boolean;
  /** Admin-controlled entitlement; absent means fall back to the group. */
  developerModeEnabled?: boolean;
  createdAt: string;
  lastActiveAt?: string;
  appVersion?: string;
  os?: string;
}

export interface DailyQuotaRecord {
  installationId: string;
  utcDate: string; // YYYY-MM-DD
  bookIds: string[]; // unique bookIds started today (resume/retry is idempotent)
  secondaryOps: number;
  updatedAt: string;
}

export interface BuiltinSkillConfig {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  appliesTo: SkillScope[];
  languages: BookLanguage[];
  body: string;
}

export interface VerifiedReferenceEntry {
  id: string;
  category: 'dua' | 'hadith';
  titleAr: string;
  titleEn: string;
  arabic: string; // Exact verbatim text with tashkeel
  english: string;
  source: string; // e.g. رواه البخاري / حصن المسلم
  tags: string[];
  ageBands: AgeBand[];
  enabled: boolean;
}

export interface ModelRoutingConfig {
  alibabaBaseUrl: string;
  geminiBaseUrl: string;
  bedrockRegion?: string;
  bflBaseUrl?: string;
  recraftBaseUrl?: string;
  inworldBaseUrl?: string;
  outlineProvider: AiProvider;
  storyProvider: AiProvider;
  outlineModel: string;
  storyModel: string;
  coverProvider: AiProvider;
  coverModel: string;
  pageImageProvider: AiProvider;
  pageImageModel: string;
  pageSpotImageProvider: AiProvider;
  pageSpotImageModel: string;
  ttsProvider: AiProvider;
  ttsModel: string;
  sttProvider: AiProvider;
  sttModel: string;
  skillCompileProvider: AiProvider;
  skillCompileModel: string;
  allowedModels: string[];
  /**
   * Thinking token budget for non-Pro Gemini chat models (`0` disables thinking for fastest
   * response; `-1` uses Gemini dynamic default; `1..24576` sets an explicit budget).
   */
  geminiThinkingBudget?: number;
  /** Reasoning effort for Gemini 3.8+ models. Defaults to LOW when unset and the legacy budget is 0. */
  geminiThinkingLevel?: GeminiThinkingLevel;
  /**
   * Ordered backup candidates tried after the primary route for a slot fails.
   * The primary route is still the single `*Provider`/`*Model` pair above; these are
   * only consulted when that primary call errors in a retryable way.
   */
  fallbacks?: Partial<Record<RouteSlot, RouteCandidate[]>>;
}

/** Server-owned entitlements returned with the versioned config; clients never infer these. */
export interface AiCapabilities {
  canGenerateStories: boolean;
  canTranscribeVoice: boolean;
  canGenerateImages: boolean;
  canRegenerateImages: boolean;
  canUseReadAloud: boolean;
  canPreviewVoices: boolean;
  developerModeEnabled: boolean;
}

export interface SafetyPolicy {
  maxPages: number;
}

export interface ModelPricing {
  inputPerMillionUsd?: number;
  cachedInputPerMillionUsd?: number;
  cacheWritePerMillionUsd?: number;
  outputPerMillionUsd?: number;
  thinkingPerMillionUsd?: number;
  perImageUsd?: number;
  perRefImageUsd?: number;
  audioTokensPerMillionUsd?: number;
  charsPerMillionUsd?: number;
}

export interface ServerConfig {
  version: number;
  updatedAt: string;
  routing: ModelRoutingConfig;
  builtinSkills: BuiltinSkillConfig[];
  verifiedReferences: VerifiedReferenceEntry[];
  capabilities: AiCapabilities;
  policy: SafetyPolicy;
  customPricing?: Record<string, ModelPricing>;
  features: {
    allowCustomSkills: boolean;
    maxActiveCustomSkillsPerBook: number;
    allowDuaToggle: boolean;
    allowHadithToggle: boolean;
  };
}

export interface CompiledCustomSkill {
  title: string;
  appliesTo: SkillScope[];
  ageBands: AgeBand[];
  languages: BookLanguage[];
  instruction: string;
  icon: string;
  safetyFlags: string[];
}

export interface TeacherSkillLogRecord {
  logId: string;
  installationId: string;
  installationLabel: string;
  mode: InstallationMode;
  action: 'compile' | 'create' | 'update' | 'delete' | 'select';
  skillId?: string;
  rawText: string;
  compiled?: CompiledCustomSkill;
  createdAt: string;
}

export interface UsageRouteAttempt {
  provider: AiProvider;
  model: string;
  outcome: 'ok' | 'error';
  durationMs: number;
  status?: number;
  errorMessage?: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  /** Subset of outputTokens spent on internal model reasoning. */
  thoughtsTokens?: number;
  finishReason?: string;
  estimatedCostUsd?: number;
}

export type CostSource = 'provider_reported' | 'estimated';

export interface UsageLogRecord {
  usageId: string;
  installationId: string;
  activationGroupId?: string;
  utcDate: string;
  task: AiTaskType;
  bookId?: string;
  provider?: AiProvider;
  model: string;
  status: 'ok' | 'error';
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cacheWriteTokens?: number;
  /** Subset of outputTokens spent on internal model reasoning. */
  thoughtsTokens?: number;
  finishReason?: string;
  imageCount?: number;
  refImageCount?: number;
  audioTokens?: number;
  audioSeconds?: number;
  charCount?: number;
  estimatedCostUsd?: number;
  costSource?: CostSource;
  providerRequestId?: string;
  /** Per-provider attempts used to complete or fail this logical generation. */
  routeAttempts?: UsageRouteAttempt[];
  errorCode?: string;
  /** Redacted, user-safe provider failure detail for owner diagnostics. */
  errorMessage?: string;
  createdAt: string;
}

export interface TelemetryEventInput {
  eventId: string;
  type: string;
  timestamp: string;
  appVersion?: string;
  os?: string;
  payload?: Record<string, unknown>;
}

export interface FeedbackRecord {
  feedbackId: string;
  installationId: string;
  type: 'suggestion' | 'issue' | 'rating';
  message: string;
  rating?: 'loved' | 'okay' | 'disliked';
  tags?: Array<'great_story' | 'weird_image' | 'arabic_tashkeel' | 'voice_issue' | 'too_long' | 'too_short' | 'other'>;
  pageIndex?: number;
  screen: string;
  bookId?: string;
  bookTitle?: string;
  language: 'en' | 'ar';
  appVersion?: string;
  os?: string;
  theme?: string;
  colorMode?: string;
  screenshot?: string;
  createdAt: string;
}

export interface StoredTelemetryEvent extends TelemetryEventInput {
  installationId: string;
  /** Server-derived entitlement owner; never taken from the client payload. */
  activationGroupId: string;
  receivedAt: string;
}
