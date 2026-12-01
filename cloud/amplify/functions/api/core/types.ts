export type InstallationMode = 'teacher' | 'family';
export type SkillScope = 'outline' | 'story' | 'cover';
export type AgeBand = 'toddler' | 'early' | 'middle' | 'older';
export type BookLanguage = 'ar' | 'en';
export type AiProvider = 'alibaba' | 'gemini';

export type AiTaskType =
  | 'outline'
  | 'story'
  | 'cover'
  | 'page_image'
  | 'tts'
  | 'stt'
  | 'skill_compile'
  | 'explain'
  | 'safety';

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
  outlineProvider: AiProvider;
  storyProvider: AiProvider;
  outlineModel: string;
  storyModel: string;
  coverProvider: AiProvider;
  coverModel: string;
  pageImageProvider: AiProvider;
  pageImageModel: string;
  ttsProvider: AiProvider;
  ttsModel: string;
  sttProvider: AiProvider;
  sttModel: string;
  skillCompileProvider: AiProvider;
  skillCompileModel: string;
  allowedModels: string[];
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

export interface ServerConfig {
  version: number;
  updatedAt: string;
  routing: ModelRoutingConfig;
  builtinSkills: BuiltinSkillConfig[];
  verifiedReferences: VerifiedReferenceEntry[];
  capabilities: AiCapabilities;
  policy: SafetyPolicy;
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

export interface UsageLogRecord {
  usageId: string;
  installationId: string;
  utcDate: string;
  task: AiTaskType;
  bookId?: string;
  model: string;
  status: 'ok' | 'error';
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  providerRequestId?: string;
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
  type: 'suggestion' | 'issue';
  message: string;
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
