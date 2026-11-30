export type InstallationMode = 'teacher' | 'family';
export type SkillScope = 'outline' | 'story' | 'cover';
export type AgeBand = 'toddler' | 'early' | 'middle' | 'older';
export type BookLanguage = 'ar' | 'en';

export type AiTaskType =
  | 'outline'
  | 'story'
  | 'cover'
  | 'page_image'
  | 'tts'
  | 'skill_compile'
  | 'explain';

export interface ActivationCodeRecord {
  codeHash: string;
  codePreview: string; // e.g. BUSHI-****-7K2P (never store plaintext code)
  label: string;
  mode: InstallationMode;
  dailyBookLimit: number;
  createdAt: string;
  redeemedAt?: string;
  installationId?: string;
  revoked?: boolean;
}

export interface InstallationRecord {
  installationId: string;
  tokenHash: string;
  label: string;
  displayName?: string;
  mode: InstallationMode;
  dailyBookLimit: number;
  dailySecondaryLimit: number; // image regens, TTS, skill compiles
  revoked: boolean;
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
  outlineModel: string;
  storyModel: string;
  coverModel: string;
  pageImageModel: string;
  ttsModel: string;
  skillCompileModel: string;
  allowedModels: string[];
}

export interface ServerConfig {
  version: number;
  updatedAt: string;
  routing: ModelRoutingConfig;
  builtinSkills: BuiltinSkillConfig[];
  verifiedReferences: VerifiedReferenceEntry[];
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
  mode?: 'teacher' | 'family' | 'kids';
  appVersion?: string;
  os?: string;
  payload?: Record<string, unknown>;
}

export interface StoredTelemetryEvent extends TelemetryEventInput {
  installationId: string;
  receivedAt: string;
}
