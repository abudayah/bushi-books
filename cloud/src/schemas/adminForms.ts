import { z } from 'zod';
import { isModelCompatibleForSlot } from '../server/core/modelRegistry';
import type { AiProvider, RouteSlot } from '../server/core/types';

export const ROUTE_SLOTS: readonly RouteSlot[] = [
  'outline',
  'story',
  'cover',
  'pageImage',
  'pageSpotImage',
  'tts',
  'stt',
  'skillCompile',
];

export const AI_PROVIDERS: readonly AiProvider[] = ['alibaba', 'gemini', 'bedrock', 'bfl', 'recraft', 'inworld'];

export const SKILL_SCOPES = ['outline', 'story', 'cover'] as const;
export const BOOK_LANGUAGES = ['ar', 'en'] as const;
export const AGE_BANDS = ['toddler', 'early', 'middle', 'older'] as const;
export const INSTALLATION_MODES = ['teacher', 'family'] as const;

export const MAX_ROUTE_FALLBACKS = 3;
export const MAX_PAGES_LIMIT = 25;
export const MAX_THINKING_BUDGET = 24576;

const isEmail = (value: string) => z.email().safeParse(value).success;

const label = (field: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${field} is required.`)
    .max(max, `${field} must be ${max} characters or fewer.`);

/** Cloudscape inputs emit strings; whole-number fields are coerced at the schema boundary. */
const wholeNumber = (field: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${field} is required.`)
    .regex(/^-?\d+$/, `${field} must be a whole number.`)
    .transform((value) => Number(value))
    .pipe(
      z
        .number()
        .int(`${field} must be a whole number.`)
        .min(min, `${field} must be at least ${min}.`)
        .max(max, `${field} must be at most ${max}.`),
    );

const requiredEmail = z
  .string()
  .trim()
  .min(1, 'Enter your email address.')
  .max(254, 'Email address must be 254 characters or fewer.')
  .refine(isEmail, 'Enter a valid email address.');

const optionalEmail = z
  .string()
  .trim()
  .max(254, 'Email address must be 254 characters or fewer.')
  .refine((value) => value === '' || isEmail(value), 'Enter a valid email address.');

const httpsUrl = (field: string) =>
  z
    .string()
    .trim()
    .min(1, `${field} is required.`)
    .max(500, `${field} must be 500 characters or fewer.`)
    .refine((value) => {
      try {
        return new URL(value).protocol === 'https:';
      } catch {
        return false;
      }
    }, `${field} must be a valid https:// URL.`);

const provider = z.enum(['alibaba', 'gemini', 'bedrock', 'bfl', 'recraft', 'inworld']);
const optionalHttpsUrl = (field: string) =>
  z.string().trim().max(500, `${field} must be 500 characters or fewer.`).refine((value) => {
    if (!value) return true;
    try { return new URL(value).protocol === 'https:'; } catch { return false; }
  }, `${field} must be a valid https:// URL.`);

const optionalRegion = z.string().trim().max(64, 'Bedrock region must be 64 characters or fewer.').refine(
  (value) => !value || /^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(value),
  'Bedrock region must be a valid AWS region.',
);

const modelId = z
  .string()
  .trim()
  .min(1, 'Select a model.')
  .max(120, 'Model id must be 120 characters or fewer.');

const routeCandidate = z.object({ provider, model: modelId });

export const aiCapabilitiesSchema = z.object({
  canGenerateStories: z.boolean(),
  canTranscribeVoice: z.boolean(),
  canGenerateImages: z.boolean(),
  canRegenerateImages: z.boolean(),
  canUseReadAloud: z.boolean(),
  canPreviewVoices: z.boolean(),
  developerModeEnabled: z.boolean(),
});

const fallbacksSchema = z.object({
  outline: z.array(routeCandidate).max(MAX_ROUTE_FALLBACKS),
  story: z.array(routeCandidate).max(MAX_ROUTE_FALLBACKS),
  cover: z.array(routeCandidate).max(MAX_ROUTE_FALLBACKS),
  pageImage: z.array(routeCandidate).max(MAX_ROUTE_FALLBACKS),
  pageSpotImage: z.array(routeCandidate).max(MAX_ROUTE_FALLBACKS),
  tts: z.array(routeCandidate).max(MAX_ROUTE_FALLBACKS),
  stt: z.array(routeCandidate).max(MAX_ROUTE_FALLBACKS),
  skillCompile: z.array(routeCandidate).max(MAX_ROUTE_FALLBACKS),
});

const slotShape = {
  alibabaBaseUrl: httpsUrl('Alibaba base URL'),
  geminiBaseUrl: httpsUrl('Gemini base URL'),
  bedrockRegion: optionalRegion,
  bflBaseUrl: optionalHttpsUrl('BFL base URL'),
  recraftBaseUrl: optionalHttpsUrl('Recraft base URL'),
  inworldBaseUrl: optionalHttpsUrl('Inworld base URL'),
  outlineProvider: provider,
  outlineModel: modelId,
  storyProvider: provider,
  storyModel: modelId,
  coverProvider: provider,
  coverModel: modelId,
  pageImageProvider: provider,
  pageImageModel: modelId,
  pageSpotImageProvider: provider,
  pageSpotImageModel: modelId,
  ttsProvider: provider,
  ttsModel: modelId,
  sttProvider: provider,
  sttModel: modelId,
  skillCompileProvider: provider,
  skillCompileModel: modelId,
  allowedModels: z
    .array(z.string().trim().min(1, 'Model ids cannot be empty.'))
    .min(1, 'Allow at least one model.')
    .max(60, 'Allow at most 60 models.'),
  geminiThinkingBudget: wholeNumber('Gemini thinking budget', -1, MAX_THINKING_BUDGET),
  fallbacks: fallbacksSchema,
};

const slotModelField: Record<RouteSlot, keyof typeof slotShape> = {
  outline: 'outlineModel',
  story: 'storyModel',
  cover: 'coverModel',
  pageImage: 'pageImageModel',
  pageSpotImage: 'pageSpotImageModel',
  tts: 'ttsModel',
  stt: 'sttModel',
  skillCompile: 'skillCompileModel',
};

const slotProviderField: Record<RouteSlot, keyof typeof slotShape> = {
  outline: 'outlineProvider',
  story: 'storyProvider',
  cover: 'coverProvider',
  pageImage: 'pageImageProvider',
  pageSpotImage: 'pageSpotImageProvider',
  tts: 'ttsProvider',
  stt: 'sttProvider',
  skillCompile: 'skillCompileProvider',
};

export const modelRoutingSchema = z.object(slotShape).superRefine((routing, ctx) => {
  const allowed = new Set(routing.allowedModels);
  for (const slot of ROUTE_SLOTS) {
    const modelField = slotModelField[slot];
    const model = routing[modelField] as string;
    const routeProvider = routing[slotProviderField[slot]] as AiProvider;
    if (!allowed.has(model)) {
      ctx.addIssue({
        code: 'custom',
        path: [modelField],
        message: `${model} must be included in Allowed models.`,
      });
    } else if (!isModelCompatibleForSlot(routeProvider, model, slot)) {
      ctx.addIssue({
        code: 'custom',
        path: [modelField],
        message: `${model} cannot serve ${routeProvider} ${slot} requests.`,
      });
    }
    for (const [index, candidate] of (routing.fallbacks?.[slot] ?? []).entries()) {
      if (!allowed.has(candidate.model)) {
        ctx.addIssue({
          code: 'custom',
          path: ['fallbacks', slot, index, 'model'],
          message: `${candidate.model} must be included in Allowed models.`,
        });
      } else if (!isModelCompatibleForSlot(candidate.provider, candidate.model, slot)) {
        ctx.addIssue({
          code: 'custom',
          path: ['fallbacks', slot, index, 'model'],
          message: `${candidate.model} cannot serve ${candidate.provider} ${slot} requests.`,
        });
      }
    }
  }
});

/** Form 4 — AI routing, global capabilities and the safety policy in one save. */
export const aiRoutingFormSchema = z.object({
  routing: modelRoutingSchema,
  capabilities: aiCapabilitiesSchema,
  maxPages: wholeNumber('Max pages per book', 1, MAX_PAGES_LIMIT),
});

/** Form 1 — Better Auth owner sign-in. */
export const signInSchema = z.object({
  email: requiredEmail,
  password: z
    .string()
    .min(1, 'Enter your password.')
    .max(256, 'Password must be 256 characters or fewer.'),
});

/** Form 2a — issue a fresh activation code (creates its own entitlement group). */
export const issueCodeSchema = z.object({
  label: label('Label', 80),
  mode: z.enum(INSTALLATION_MODES),
  dailyBookLimit: wholeNumber('Daily book limit', 0, 1000),
  dailySecondaryLimit: wholeNumber('Daily secondary limit', 0, 5000),
});

/** Form 2b — edit an activation group, including optional capability overrides. */
export const activationGroupSchema = z.object({
  label: label('Label', 80),
  dailyBookLimit: wholeNumber('Daily book limit', 0, 1000),
  dailySecondaryLimit: wholeNumber('Daily secondary limit', 0, 5000),
  redemptionsPaused: z.boolean(),
  developerModeEnabled: z.boolean(),
  revoked: z.boolean(),
  overrideCapabilities: z.boolean(),
  capabilities: aiCapabilitiesSchema,
});

/** Form 3 — edit an installation. */
export const installationSchema = z.object({
  label: label('Label', 80),
  displayName: z.string().trim().max(60, 'Display name must be 60 characters or fewer.'),
  email: optionalEmail,
  mode: z.enum(INSTALLATION_MODES),
  dailyBookLimit: wholeNumber('Daily book limit', 0, 1000),
  dailySecondaryLimit: wholeNumber('Daily secondary limit', 0, 5000),
  revoked: z.boolean(),
  developerModeEnabled: z.boolean(),
});

/** Form 5a — built-in prompt skill. */
export const builtinSkillSchema = z.object({
  id: label('Skill id', 80),
  name: label('Name', 80),
  description: label('Description', 300),
  enabled: z.boolean(),
  appliesTo: z
    .array(z.enum(SKILL_SCOPES))
    .min(1, 'Select at least one stage.')
    .max(3, 'Select at most three stages.'),
  languages: z
    .array(z.enum(BOOK_LANGUAGES))
    .min(1, 'Select at least one language.')
    .max(2, 'Select at most two languages.'),
  body: label('Skill instructions', 4000),
});

const tagsField = z
  .string()
  .trim()
  .max(200, 'Tags must be 200 characters or fewer.')
  .transform((value) =>
    value
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
  )
  .pipe(
    z
      .array(z.string().min(1).max(24, 'Each tag must be 24 characters or fewer.'))
      .max(8, 'Use at most eight tags.'),
  );

/** Form 5b — verified dua / hadith reference (Arabic text stays verbatim). */
export const verifiedReferenceSchema = z.object({
  id: label('Reference id', 80),
  category: z.enum(['dua', 'hadith']),
  titleAr: label('Arabic title', 120),
  titleEn: label('English title', 120),
  arabic: label('Arabic text', 2000),
  english: label('English translation', 2000),
  source: label('Source', 160),
  tags: tagsField,
  ageBands: z
    .array(z.enum(AGE_BANDS))
    .min(1, 'Select at least one age band.')
    .max(4, 'Select at most four age bands.'),
  enabled: z.boolean(),
});

export type SignInInput = z.input<typeof signInSchema>;
export type IssueCodeInput = z.input<typeof issueCodeSchema>;
export type ActivationGroupInput = z.input<typeof activationGroupSchema>;
export type InstallationInput = z.input<typeof installationSchema>;
export type AiRoutingFormInput = z.input<typeof aiRoutingFormSchema>;
export type BuiltinSkillInput = z.input<typeof builtinSkillSchema>;
export type VerifiedReferenceInput = z.input<typeof verifiedReferenceSchema>;

export type IssueCodeValues = z.output<typeof issueCodeSchema>;
export type ActivationGroupValues = z.output<typeof activationGroupSchema>;
export type InstallationValues = z.output<typeof installationSchema>;
export type AiRoutingFormValues = z.output<typeof aiRoutingFormSchema>;
export type BuiltinSkillValues = z.output<typeof builtinSkillSchema>;
export type VerifiedReferenceValues = z.output<typeof verifiedReferenceSchema>;


const optionalRate = z.preprocess(
  (val) => (val === '' || val === null || val === undefined ? undefined : val),
  z.coerce.number().min(0).optional(),
);

export const customPricingSchema = z.object({
  model: z.string().trim().min(1, 'Model is required'),
  inputPerMillionUsd: optionalRate,
  cachedInputPerMillionUsd: optionalRate,
  cacheWritePerMillionUsd: optionalRate,
  outputPerMillionUsd: optionalRate,
  perImageUsd: optionalRate,
  perRefImageUsd: optionalRate,
  audioTokensPerMillionUsd: optionalRate,
  charsPerMillionUsd: optionalRate,
});

export type CustomPricingFormValues = z.infer<typeof customPricingSchema>;
