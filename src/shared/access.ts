/**
 * Unified MVP access model: one application, two entitlement states.
 * Capabilities are granted by the server only; anything unrecognised fails closed.
 */
export type AccessState = 'read-only' | 'activated';

export interface AiCapabilities {
  canGenerateStories: boolean;
  canTranscribeVoice: boolean;
  canGenerateImages: boolean;
  canRegenerateImages: boolean;
  canUseReadAloud: boolean;
  canPreviewVoices: boolean;
  developerModeEnabled: boolean;
}

export const NO_AI_CAPABILITIES: AiCapabilities = {
  canGenerateStories: false,
  canTranscribeVoice: false,
  canGenerateImages: false,
  canRegenerateImages: false,
  canUseReadAloud: false,
  canPreviewVoices: false,
  developerModeEnabled: false,
};

export const AI_OPERATIONS = [
  'generateStory',
  'explainWord',
  'transcribeVoice',
  'generateImage',
  'regenerateImage',
  'readAloud',
  'previewVoice',
] as const;
export type AiOperation = (typeof AI_OPERATIONS)[number];

/** Word explanation is a text-generation task, so it shares the story entitlement. */
export const OPERATION_CAPABILITY: Record<AiOperation, keyof AiCapabilities> = {
  generateStory: 'canGenerateStories',
  explainWord: 'canGenerateStories',
  transcribeVoice: 'canTranscribeVoice',
  generateImage: 'canGenerateImages',
  regenerateImage: 'canRegenerateImages',
  readAloud: 'canUseReadAloud',
  previewVoice: 'canPreviewVoices',
};

export type AccessDenialReason =
  | 'activation-required'
  | 'revoked'
  | 'offline'
  | 'capability-disabled'
  | 'config-unavailable';

/** IPC only forwards error messages, so denials travel as a stable token the renderer localises. */
export const ACCESS_DENIAL_PREFIX = 'bushi-access:';

export function accessDeniedMessage(reason: AccessDenialReason): string {
  return `${ACCESS_DENIAL_PREFIX}${reason}`;
}

export function parseAccessDenied(message: unknown): AccessDenialReason | null {
  if (typeof message !== 'string' || !message.startsWith(ACCESS_DENIAL_PREFIX)) return null;
  const reason = message.slice(ACCESS_DENIAL_PREFIX.length).trim();
  return reason === 'activation-required' ||
    reason === 'revoked' ||
    reason === 'offline' ||
    reason === 'capability-disabled' ||
    reason === 'config-unavailable'
    ? reason
    : null;
}

/** Only an explicit `true` from the server grants a capability. */
export function normalizeCapabilities(input: unknown): AiCapabilities | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  return {
    canGenerateStories: raw.canGenerateStories === true,
    canTranscribeVoice: raw.canTranscribeVoice === true,
    canGenerateImages: raw.canGenerateImages === true,
    canRegenerateImages: raw.canRegenerateImages === true,
    canUseReadAloud: raw.canUseReadAloud === true,
    canPreviewVoices: raw.canPreviewVoices === true,
    developerModeEnabled: raw.developerModeEnabled === true,
  };
}

export interface AccessInput {
  /** A per-installation credential is stored on this device. */
  hasCredential: boolean;
  revoked: boolean;
  /** `capabilities` from the versioned server config; null when never synced. */
  serverCapabilities: unknown;
}

export interface AccessResolution {
  accessState: AccessState;
  capabilities: AiCapabilities;
}

/**
 * Entitlement comes from the credential; capabilities come from validated server config.
 * A missing capability set never grants AI access, but it also never demotes an activated
 * installation to read-only — that distinction drives the offline vs. activate messaging.
 */
export function resolveAccess(input: AccessInput): AccessResolution {
  const accessState: AccessState = input.hasCredential && !input.revoked ? 'activated' : 'read-only';
  const capabilities =
    accessState === 'activated' ? (normalizeCapabilities(input.serverCapabilities) ?? { ...NO_AI_CAPABILITIES }) : { ...NO_AI_CAPABILITIES };
  return { accessState, capabilities };
}

export function canPerform(capabilities: AiCapabilities, operation: AiOperation): boolean {
  return capabilities[OPERATION_CAPABILITY[operation]] === true;
}

/**
 * Activated installations route AI calls through the managed cloud proxy, so no local
 * provider API key is required in the wizard or voice input.
 */
export function hasStoryCredentials(input: {
  accessState: AccessState;
  storyProvider?: 'alibaba' | 'gemini';
  hasApiKey?: boolean;
  hasGeminiApiKey?: boolean;
}): boolean {
  if (input.accessState === 'activated') return true;
  return input.storyProvider === 'gemini' ? Boolean(input.hasGeminiApiKey) : Boolean(input.hasApiKey);
}

/** Display names are installation labels, never identities: trimmed, bounded, single line. */
export const MAX_DISPLAY_NAME_LENGTH = 60;

export function normalizeDisplayName(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DISPLAY_NAME_LENGTH);
}