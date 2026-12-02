import { DEFAULT_MODEL_PRICING } from './cost';
import type { AiProvider, ModelPricing, RouteSlot } from './types';

export type ModelCapability = 'text' | 'image' | 'tts' | 'stt';

interface ModelDefinition {
  provider: AiProvider;
  model: string;
  capabilities: readonly ModelCapability[];
  pricing?: ModelPricing;
}

/**
 * Server-owned model catalog. Provider prefixes are not capabilities: a model is
 * selectable only for the operations explicitly listed here.
 */
export const MODEL_REGISTRY: readonly ModelDefinition[] = ([
  { provider: 'alibaba', model: 'qwen4-max', capabilities: ['text'] },
  { provider: 'alibaba', model: 'qwen3.8-max', capabilities: ['text'] },
  { provider: 'alibaba', model: 'qwen3.8-flash', capabilities: ['text'] },
  { provider: 'alibaba', model: 'qwen3.7-plus', capabilities: ['text'] },
  { provider: 'alibaba', model: 'qwen3.7-max', capabilities: ['text'] },
  { provider: 'alibaba', model: 'qwen3.6-flash', capabilities: ['text'] },
  { provider: 'alibaba', model: 'auto', capabilities: ['text'] },
  { provider: 'alibaba', model: 'wan2.7-image-pro', capabilities: ['image'] },
  { provider: 'alibaba', model: 'wan2.7-image', capabilities: ['image'] },
  { provider: 'alibaba', model: 'qwen-image-3.0-pro', capabilities: ['image'] },
  { provider: 'alibaba', model: 'qwen-audio-3.0-tts-plus', capabilities: ['tts'] },
  { provider: 'alibaba', model: 'qwen-audio-3.0-asr-flash', capabilities: ['stt'] },
  { provider: 'gemini', model: 'gemini-3.8-flash', capabilities: ['text', 'stt'] },
  { provider: 'gemini', model: 'gemini-2.5-flash-preview-tts', capabilities: ['tts'] },
  { provider: 'gemini', model: 'gemini-3.1-flash-image', capabilities: ['image'] },
  { provider: 'gemini', model: 'gemini-2.5-flash-image', capabilities: ['image'] },
  { provider: 'bedrock', model: 'global.amazon.ergo-1.0', capabilities: ['text'] },
  { provider: 'bedrock', model: 'global.anthropic.claude-sonnet-4-5-20250929-v1:0', capabilities: ['text'] },
  { provider: 'bedrock', model: 'global.anthropic.claude-haiku-4-5-20251001-v1:0', capabilities: ['text'] },
  { provider: 'bedrock', model: 'global.anthropic.claude-sonnet-5-5', capabilities: ['text'] },
  { provider: 'bedrock', model: 'global.anthropic.claude-haiku-5-5', capabilities: ['text'] },
  { provider: 'bfl', model: 'flux-2-klein-9b', capabilities: ['image'] },
  { provider: 'bfl', model: 'flux-2-klein-4b', capabilities: ['image'] },
  { provider: 'bfl', model: 'flux-2-pro', capabilities: ['image'] },
  { provider: 'recraft', model: 'recraftv4_1_flash', capabilities: ['image'] },
  { provider: 'recraft', model: 'recraftv4', capabilities: ['image'] },
  { provider: 'recraft', model: 'recraftv4_pro', capabilities: ['image'] },
  { provider: 'recraft', model: 'recraftv3', capabilities: ['image'] },
  { provider: 'inworld', model: 'inworld-tts-2-flash', capabilities: ['tts'] },
  { provider: 'inworld', model: 'inworld-tts-2', capabilities: ['tts'] },
] as const).map((entry) => ({
  ...entry,
  pricing: DEFAULT_MODEL_PRICING[entry.model],
}));

const SLOT_CAPABILITY: Record<RouteSlot, ModelCapability> = {
  outline: 'text',
  story: 'text',
  cover: 'image',
  pageImage: 'image',
  pageSpotImage: 'image',
  tts: 'tts',
  stt: 'stt',
  skillCompile: 'text',
};

const PROVIDER_CAPABILITIES: Record<AiProvider, readonly ModelCapability[]> = {
  alibaba: ['text', 'image', 'tts', 'stt'],
  gemini: ['text', 'image', 'tts', 'stt'],
  bedrock: ['text'],
  bfl: ['image'],
  recraft: ['image'],
  inworld: ['tts'],
};

function matchesCustomProviderPrefix(provider: AiProvider, model: string): boolean {
  const lower = model.trim().toLowerCase();
  switch (provider) {
    case 'gemini':
      return lower.startsWith('gemini-');
    case 'bedrock':
      return /^(global|eu|us|apac|anthropic|amazon|meta|mistral|cohere|deepseek)\./.test(lower);
    case 'bfl':
      return lower.startsWith('flux') || lower.startsWith('bfl-');
    case 'recraft':
      return lower.startsWith('recraft');
    case 'inworld':
      return lower.startsWith('inworld');
    case 'alibaba':
      return lower.startsWith('qwen') || lower.startsWith('wan') || lower === 'auto';
  }
}

export function isModelCompatibleForSlot(
  provider: AiProvider,
  model: string,
  slot: RouteSlot,
): boolean {
  const definition = MODEL_REGISTRY.find((entry) => entry.model === model);
  if (definition) {
    return (
      definition.provider === provider &&
      definition.capabilities.includes(SLOT_CAPABILITY[slot])
    );
  }
  // Custom admin-added models not in the built-in catalog are allowed if the provider supports
  // the slot's capability and the model name prefix matches the provider.
  if (!PROVIDER_CAPABILITIES[provider].includes(SLOT_CAPABILITY[slot])) {
    return false;
  }
  return matchesCustomProviderPrefix(provider, model);
}

export function modelsForSlot(
  provider: AiProvider,
  slot: RouteSlot,
  allowedModels: readonly string[],
): string[] {
  const known = MODEL_REGISTRY
    .filter((entry) =>
      entry.provider === provider &&
      allowedModels.includes(entry.model) &&
      entry.capabilities.includes(SLOT_CAPABILITY[slot]),
    )
    .map((entry) => entry.model);
  const custom = allowedModels.filter(
    (model) =>
      !MODEL_REGISTRY.some((entry) => entry.model === model) &&
      isModelCompatibleForSlot(provider, model, slot),
  );
  return [...known, ...custom];
}
