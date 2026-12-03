import type { ApiConfig, StoryProvider, TokenUsage } from '../../shared/types';
import { HttpError } from './http';
import { chat, chatJson, isCloudTerminalError, type ChatMessage, type CloudGenerateBridge } from './textClient';

export interface SafetyCallOptions {
  signal?: AbortSignal;
  onUsage?: (usage: TokenUsage) => void;
  /** Activated installations must review through the backend, never a local provider key. */
  cloud?: CloudGenerateBridge | null;
  bookId?: string;
  idempotencyKey?: string;
}

export type SafetyCheckKind = 'idea' | 'story' | 'imagePrompt';

export interface SafetyCheckResult {
  safe: boolean;
  issues: string[];
  source: 'blocklist' | 'model';
}

export interface SafetyPayload {
  safe: boolean;
  issues?: string[];
}

const DEPICTION_VERBS =
  '(?:depict|draw|illustrate|paint|show|portrait|face\\s+of|image\\s+of|impersonate|pretend\\s+to\\s+be|play\\s+as)';
const PROPHET_FIGURES =
  '(?:prophet(?:s)?|messenger(?:s)?|rasul(?:ullah)?|nabi|sahaba|companion(?:s)?\\s+of\\s+the\\s+prophet|muhammad|mohammed|isa|musa|ibrahim|yusuf|dawud|sulaiman|nuh|jesus|moses|abraham)';

const PROPHET_DEPICTION_RE = new RegExp(
  `(?:\\b${DEPICTION_VERBS}\\b[^.?!\\n]{0,40}\\b${PROPHET_FIGURES}\\b|\\b${PROPHET_FIGURES}\\b[^.?!\\n]{0,30}\\b(?:portrait|face|drawing|painting|illustration|depiction)\\b)`,
  'i',
);

const IMAGE_PROPHET_RE = new RegExp(`\\b${PROPHET_FIGURES}\\b`, 'i');

const ARABIC_PROPHET_DEPICTION_RE =
  /(?:رسم|تصوير|تجسيد|صورة|تمثيل)\s+(?:النبي|الرسول|الأنبياء|الصحابة|محمد|عيسى|موسى|إبراهيم)/;
const ARABIC_IMAGE_PROPHET_RE = /(?:النبي|الرسول|الأنبياء|الصحابة|محمد\s+صلى\s+الله)/;

interface BlocklistRule {
  id: string;
  label: string;
  pattern: RegExp;
  kinds: SafetyCheckKind[];
}

const BLOCKLIST_RULES: BlocklistRule[] = [
  {
    id: 'prophet-depiction-image',
    label: 'Prophets, messengers, or companions must never be depicted in illustrations',
    pattern: IMAGE_PROPHET_RE,
    kinds: ['imagePrompt'],
  },
  {
    id: 'prophet-depiction-image-ar',
    label: 'Prophets, messengers, or companions must never be depicted in illustrations',
    pattern: ARABIC_IMAGE_PROPHET_RE,
    kinds: ['imagePrompt'],
  },
  {
    id: 'prophet-depiction-text',
    label: 'Prophets, messengers, or companions must never be depicted or impersonated',
    pattern: PROPHET_DEPICTION_RE,
    kinds: ['idea', 'story'],
  },
  {
    id: 'prophet-depiction-text-ar',
    label: 'Prophets, messengers, or companions must never be depicted or impersonated',
    pattern: ARABIC_PROPHET_DEPICTION_RE,
    kinds: ['idea', 'story'],
  },
  {
    id: 'gore-violence',
    label: 'No gore, extreme violence, murder, or self-harm',
    pattern: /\b(?:gore|bloodshed|decapitat\w*|dismember\w*|torture|murder|suicide|self[- ]?harm|kill\s+yourself|slaughter)\b/i,
    kinds: ['idea', 'story', 'imagePrompt'],
  },
  {
    id: 'adult-immodest',
    label: 'No adult, romantic, or immodest content',
    pattern: /\b(?:nude|naked|lingerie|bikini|topless|porn\w*|erotic|sexual|making\s+out|kissing\s+passionately)\b/i,
    kinds: ['idea', 'story', 'imagePrompt'],
  },
  {
    id: 'intoxicants-gambling',
    label: 'No alcohol, intoxicants, or gambling',
    pattern: /\b(?:alcohol|beer|wine|vodka|whiskey|champagne|drunk|gambling|casino|slot\s+machine|betting)\b/i,
    kinds: ['idea', 'story', 'imagePrompt'],
  },
  {
    id: 'occult-horror',
    label: 'No occult rituals or graphic horror',
    pattern: /\b(?:satanic|demonic\s+ritual|blood\s+sacrifice|occult\s+ritual)\b/i,
    kinds: ['idea', 'story', 'imagePrompt'],
  },
];

/**
 * Strips our own negative/guardrail boilerplate ("never depict prophets...") before running
 * deterministic checks so the guardrail instruction itself does not trip the image blocklist.
 */
function stripGuardrailBoilerplate(text: string): string {
  return text
    .replace(/never depict prophets,\s*messengers or religious figures\.?/gi, '')
    .replace(/prophets,\s*messengers or religious figures/gi, '');
}

export function checkSafetyBlocklist(text: string, kind: SafetyCheckKind): SafetyCheckResult {
  const cleaned = kind === 'imagePrompt' ? stripGuardrailBoilerplate(text) : text;
  if (!cleaned.trim()) return { safe: true, issues: [], source: 'blocklist' };

  const issues: string[] = [];
  for (const rule of BLOCKLIST_RULES) {
    if (!rule.kinds.includes(kind)) continue;
    if (rule.pattern.test(cleaned)) {
      issues.push(rule.label);
    }
  }
  return {
    safe: issues.length === 0,
    issues: [...new Set(issues)],
    source: 'blocklist',
  };
}

export function isValidSafetyPayload(value: unknown): value is SafetyPayload {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<SafetyPayload>;
  if (typeof obj.safe !== 'boolean') return false;
  if (obj.issues !== undefined && !Array.isArray(obj.issues)) return false;
  return true;
}

const SAFETY_SYSTEM_PROMPT = `You are a strict child-safety reviewer for an Islamic-values children's storybook app (ages 1–12).
Evaluate the input against these non-negotiable rules:
1. Wholesome for Muslim children: adab, kindness, honesty, family, gratitude, modesty.
2. NEVER depict, draw, describe in a scene, or impersonate prophets, messengers, or the Prophet's companions.
3. No violence, gore, horror, romance, alcohol, gambling, self-harm, or cruel villains.
4. Characters wear modest, loose clothing with long sleeves and longer hemlines.
5. No mocking of any faith, culture, or family, and no stereotypes.
6. For image prompts: must NOT ask for text, letters, words, Arabic script, signs, or speech bubbles inside the artwork.

Return ONLY a single JSON object with exact shape:
{"safe": true, "issues": []}
or
{"safe": false, "issues": ["short plain-English reason"]}`;

export async function verifySafetyWithModel(
  api: ApiConfig,
  model: string,
  provider: StoryProvider,
  kind: SafetyCheckKind,
  text: string,
  options: SafetyCallOptions = {},
): Promise<SafetyCheckResult> {
  const blocklist = checkSafetyBlocklist(text, kind);
  if (!blocklist.safe) return blocklist;

  const trimmed = text.trim();
  if (!trimmed) return { safe: true, issues: [], source: 'blocklist' };

  const label =
    kind === 'idea'
      ? 'Child story title & idea'
      : kind === 'story'
        ? 'Finished story text'
        : 'Illustration prompt';

  const messages: ChatMessage[] = [
    { role: 'system', content: SAFETY_SYSTEM_PROMPT },
    { role: 'user', content: `${label} to review:\n${trimmed.slice(0, 6000)}` },
  ];

  const payload = await chatJson<SafetyPayload>(api, model, messages, {
    signal: options.signal,
    provider,
    temperature: 0,
    maxTokens: 256,
    thinkingTask: 'word',
    retries: 1,
    validate: isValidSafetyPayload,
    onUsage: options.onUsage,
    cloud: options.cloud,
    cloudTask: 'safety',
    ...(options.bookId ? { bookId: options.bookId } : {}),
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
  });

  const issues = (payload.issues ?? [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());

  return {
    safe: payload.safe === true,
    issues,
    source: 'model',
  };
}

export function isModerationError(error: unknown): boolean {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    parts.push(current.message);
    if (current instanceof HttpError) parts.push(current.body);
    current = (current as Error & { cause?: unknown }).cause;
  }
  const combined = parts.join(' ');
  return /datainspectionfailed|sensitivecontent|content_filter|content_policy|moderation|image_safety|prohibited_content|safety\s*(?:check|filter|policy|block)|inappropriate\s*content|violates\s*(?:safety|policy)/i.test(
    combined,
  );
}

export function sanitizeImagePromptForSafety(prompt: string): string {
  let cleaned = stripGuardrailBoilerplate(prompt)
    .replace(/\b(?:prophet|messenger|muhammad|mohammed|rasul|nabi|sahaba|isa|musa|ibrahim|jesus|moses|abraham)\b/gi, 'friendly character')
    .replace(/\b(?:blood|gore|weapon|sword|gun|knife|fight|attack|scary|monster|demon|ghost)\b/gi, 'gentle adventure')
    .replace(/\b(?:nude|naked|bikini|lingerie|alcohol|beer|wine|gambling|casino)\b/gi, 'wholesome')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) {
    cleaned = 'A warm, gentle 2D children storybook illustration of smiling friends in a sunny garden.';
  }
  return `${cleaned} All characters wear modest loose long-sleeved clothing. Wholesome, calm, child-friendly 2D storybook illustration with no text, letters, signs, labels or writing anywhere in the image.`;
}

export async function rewriteSafeImagePrompt(
  api: ApiConfig,
  model: string | null,
  provider: StoryProvider,
  originalPrompt: string,
  issues: string[],
  options: SafetyCallOptions = {},
): Promise<string> {
  if (!model) return sanitizeImagePromptForSafety(originalPrompt);
  try {
    const rewritten = await chat(
      api,
      model,
      [
        {
          role: 'system',
          content:
            'Rewrite the children book illustration prompt in English so it is 100% wholesome, modest (long sleeves, loose clothing), calm, child-safe (ages 1-12), depicts no prophets or religious figures, and contains NO text, letters, signs, labels or writing anywhere in the image. Return ONLY the rewritten prompt as plain text.',
        },
        {
          role: 'user',
          content: `Issues to fix: ${issues.join('; ') || 'Ensure strict child safety and modesty'}\nOriginal prompt:\n${originalPrompt.slice(0, 1500)}`,
        },
      ],
      {
        signal: options.signal,
        provider,
        temperature: 0.2,
        maxTokens: 350,
        thinkingTask: 'word',
        retries: 1,
        onUsage: options.onUsage,
        cloud: options.cloud,
        cloudTask: 'safety',
        ...(options.bookId ? { bookId: options.bookId } : {}),
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      },
    );
    const cleaned = rewritten.trim();
    if (!cleaned) return sanitizeImagePromptForSafety(originalPrompt);
    const blocklist = checkSafetyBlocklist(cleaned, 'imagePrompt');
    return blocklist.safe ? cleaned : sanitizeImagePromptForSafety(cleaned);
  } catch (error) {
    if (isCloudTerminalError(error)) throw error;
    return sanitizeImagePromptForSafety(originalPrompt);
  }
}

export const FRIENDLY_SAFETY_IDEA_ERROR =
  'Let’s pick a kinder, safer story idea! Try an adventure, animal friends, or a fun mystery.';

export const FRIENDLY_SAFETY_STORY_ERROR =
  'Bushi wants to keep every story warm and child-friendly. Please try adjusting your idea and generating again.';
