import type {
  AppInfo,
  AppTheme,
  Book,
  BookLanguage,
  BookSummary,
  CloudActivateParams,
  ColorMode,
  CloudCachedConfigSummary,
  CloudEventPayload,
  CloudSkillCompileResult,
  CloudStatus,
  CompiledCustomSkill,
  CustomSkill,
  CustomSkillInput,
  DailyUsage,
  DiagnosticsExportResult,
  DiagnosticsReport,
  FeedbackSubmitRequest,
  GenerateRequest,
  GenerationProgress,
  Limits,
  PdfExportRequest,
  PdfExportResult,
  Profile,
  RuntimeInfo,
  SafeConfig,
  StoryProvider,
  TtsPreviewResult,
  TtsProvider,
  TtsSpeed,
  TtsSynthesizeResult,
  TtsTone,
  TtsVoice,
  UiLanguage,
  UpdateStatus,
} from './types';

export interface ApiConfigPatch {
  apiKey?: string;
  baseUrl?: string;
  imageApiKey?: string;
  imageBaseUrl?: string;
  timeoutMs?: number;
  storyProvider?: StoryProvider;
  geminiApiKey?: string;
  geminiStoryModel?: string;
  ttsProvider?: TtsProvider;
  ttsVoice?: string;
  ttsTone?: TtsTone;
  ttsCustomDirection?: string;
  ttsSpeed?: TtsSpeed;
  includeChildDetailsInPrompts?: boolean;
}

export interface AppPreferencesPatch {
  theme?: AppTheme;
  colorMode?: ColorMode;
  uiLanguage?: UiLanguage;
  reading?: { voice?: TtsVoice; speed?: TtsSpeed };
}

export interface ConfigPatch {
  api?: ApiConfigPatch;
  limits?: Limits;
  debugMode?: boolean;
  theme?: AppTheme;
  colorMode?: ColorMode;
  uiLanguage?: UiLanguage;
}

export interface UnlockResult {
  ok: boolean;
  token: string | null;
  message: string;
  attemptsLeft: number;
}

export interface OperationResult {
  ok: boolean;
  message: string;
}

export interface StartGenerationResult {
  jobId: string;
  bookId: string;
}

export interface IpcMap {
  'profiles:list': { req: void; res: Profile[] };
  'profiles:create': { req: { name: string; age: number; avatar: string; theme?: AppTheme }; res: Profile };
  'profiles:update': { req: { id: string; name?: string; age?: number; avatar?: string; theme?: AppTheme }; res: Profile };
  'profiles:remove': { req: { id: string }; res: OperationResult };
  'profiles:active': { req: void; res: string | null };
  'profiles:setActive': { req: { id: string | null }; res: OperationResult };

  'pin:setup': { req: { pin: string }; res: UnlockResult };
  'pin:verify': { req: { pin: string }; res: UnlockResult };
  'pin:change': { req: { token: string; currentPin: string; newPin: string }; res: OperationResult };
  'pin:lock': { req: { token: string }; res: OperationResult };

  'config:get': { req: void; res: SafeConfig };
  'config:runtimeInfo': { req: void; res: RuntimeInfo };
  'config:setPreferences': { req: AppPreferencesPatch; res: SafeConfig };

  'customSkills:list': { req: void; res: CustomSkill[] };
  'customSkills:save': { req: { skill: CustomSkillInput }; res: CustomSkill };
  'customSkills:remove': { req: { id: string }; res: OperationResult };
  'customSkills:compileLocal': { req: { rawText: string }; res: CompiledCustomSkill };

  'library:list': { req: { profileId?: string | null; search?: string } | void; res: BookSummary[] };
  'library:get': { req: { id: string }; res: Book | null };
  'library:remove': { req: { id: string; token?: string }; res: OperationResult };
  'library:favorite': { req: { id: string; favorite: boolean }; res: BookSummary };
  'library:regenerate': { req: { bookId: string; pageIndex: number | null; reason?: string }; res: Book };
  'library:exportBackup': {
    req: { token: string; destination?: string };
    res: { ok: boolean; path: string | null; cancelled: boolean; count: number; message: string };
  };
  'library:importBackup': {
    req: { token: string; source?: string };
    res: { ok: boolean; imported: number; skipped: number; cancelled: boolean; message: string };
  };
  'reader:explainWord': { req: { word: string; context: string; language: 'en' | 'ar' }; res: { word: string; explanation: string } };
  'voice:permission': { req: void; res: { granted: boolean } };
  'voice:openMicSettings': { req: void; res: OperationResult };
  'voice:transcribe': { req: { audioData: string; language: BookLanguage }; res: { text: string } };
  'tts:synthesizePage': {
    req: { bookId: string; pageIndex: number; text: string; language: BookLanguage };
    res: TtsSynthesizeResult;
  };
  'tts:previewVoice': {
    req: {
      language: BookLanguage;
      ttsVoice?: TtsVoice;
      ttsTone?: TtsTone;
      ttsCustomDirection?: string;
      ttsSpeed?: TtsSpeed;
    };
    res: TtsPreviewResult;
  };

  'generate:start': { req: GenerateRequest; res: StartGenerationResult };
  'generate:retry': { req: { bookId: string }; res: StartGenerationResult };
  'generate:cancel': { req: { jobId: string }; res: OperationResult };
  'usage:today': { req: void; res: DailyUsage };

  'pdf:export': { req: PdfExportRequest; res: PdfExportResult };

  'updates:status': { req: void; res: UpdateStatus };
  'updates:check': { req: void; res: UpdateStatus };
  'updates:install': { req: void; res: OperationResult };
  'updates:openRelease': { req: void; res: OperationResult };

  'app:info': { req: void; res: AppInfo };
  'app:openUserData': { req: void; res: OperationResult };

  'diagnostics:report': { req: void; res: DiagnosticsReport };
  'diagnostics:export': { req: { destination?: string }; res: DiagnosticsExportResult };
  'diagnostics:clear': { req: void; res: OperationResult };

  'cloud:getStatus': { req: void; res: CloudStatus };
  'cloud:activate': { req: CloudActivateParams; res: CloudStatus };
  'cloud:deactivate': { req: void; res: CloudStatus };
  'cloud:syncConfig': { req: void; res: CloudCachedConfigSummary | null };
  'cloud:getCachedConfig': { req: void; res: CloudCachedConfigSummary | null };
  'cloud:compileSkill': { req: { rawText: string }; res: CloudSkillCompileResult };
  'cloud:enqueueEvent': { req: CloudEventPayload; res: void };
  'feedback:submit': {
    req: FeedbackSubmitRequest;
    res: { queued: boolean; message: string };
  };
}

export {
  FEEDBACK_TYPES,
  FEEDBACK_RATINGS,
  FEEDBACK_TAGS,
  type FeedbackType,
  type FeedbackRating,
  type FeedbackTag,
  type FeedbackSubmitRequest,
} from './types';

export type IpcChannel = keyof IpcMap;
export type IpcRequest<K extends IpcChannel> = IpcMap[K]['req'];
export type IpcResponse<K extends IpcChannel> = IpcMap[K]['res'];

export const PROGRESS_EVENT = 'generate:progress';
export const UPDATE_EVENT = 'updates:changed';
export type ProgressListener = (progress: GenerationProgress) => void;
export type UpdateListener = (status: UpdateStatus) => void;

export const ASSET_SCHEME = 'bushi';

export type InvokeArgs<K extends IpcChannel> = IpcRequest<K> extends void ? [] : [request: IpcRequest<K>];

export interface BushiApi {
  invoke<K extends IpcChannel>(channel: K, ...args: InvokeArgs<K>): Promise<IpcResponse<K>>;
  onProgress(listener: ProgressListener): () => void;
  onUpdate(listener: UpdateListener): () => void;
  platform: string;
}

/** Local library asset URL served by the main process from app.getPath('userData'). */
export function assetUrl(bookId: string, file: string, version?: string | number | null): string {
  const base = `${ASSET_SCHEME}://app/library/${encodeURIComponent(bookId)}/${file}`;
  if (version === undefined || version === null || version === '') return base;
  return `${base}?v=${encodeURIComponent(String(version))}`;
}