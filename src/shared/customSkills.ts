import {
  AGE_BANDS,
  CUSTOM_SKILL_STAGES,
  MAX_CUSTOM_SKILL_INSTRUCTION_CHARS,
  type AgeBand,
  type BookLanguage,
  type CompiledCustomSkill,
  type CustomSkillStage,
} from './types';

const DEFAULT_STAGES: CustomSkillStage[] = ['outline', 'story'];
const DEFAULT_AGE_BANDS: AgeBand[] = [...AGE_BANDS];
const DEFAULT_LANGUAGES: BookLanguage[] = ['en', 'ar'];

function pickAllowed<T extends string>(value: unknown, allowed: readonly T[], fallback: T[]): T[] {
  if (!Array.isArray(value)) return [...fallback];
  const picked = allowed.filter((entry) => value.includes(entry));
  return picked.length > 0 ? picked : [...fallback];
}

/** Plain-language instruction only: markdown fences, headings and bullet syntax never reach a prompt. */
export function cleanInstructionText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CUSTOM_SKILL_INSTRUCTION_CHARS);
}

function titleFromText(text: string): string {
  const cleaned = cleanInstructionText(text);
  if (!cleaned) return 'Custom skill';
  const firstClause = (cleaned.split(/[.!?؟۔:،,]\s/)[0] ?? cleaned).replace(/[.!?؟۔:،,]+$/, '').trim();
  return (firstClause || cleaned).slice(0, 60).trim() || 'Custom skill';
}

/** Offline/local-mode compiler: turns plain text into the same structured shape the cloud returns. */
export function compileLocalCustomSkill(rawText: string): CompiledCustomSkill {
  const instruction = cleanInstructionText(rawText);
  return {
    title: titleFromText(rawText),
    appliesTo: [...DEFAULT_STAGES],
    ageBands: [...DEFAULT_AGE_BANDS],
    languages: [...DEFAULT_LANGUAGES],
    instruction,
  };
}

/** Accepts the structured cloud object, a legacy string payload, or junk — always returns a usable skill. */
export function normalizeCompiledSkill(value: unknown, rawText: string): CompiledCustomSkill {
  const local = compileLocalCustomSkill(rawText);
  if (typeof value === 'string') {
    const instruction = cleanInstructionText(value);
    if (!instruction) return local;
    return { ...local, title: titleFromText(value), instruction };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return local;
  const raw = value as Partial<CompiledCustomSkill>;
  const instruction = cleanInstructionText(raw.instruction) || local.instruction;
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 60) : local.title;
  const safetyWarning =
    typeof raw.safetyWarning === 'string' && raw.safetyWarning.trim()
      ? raw.safetyWarning.trim().slice(0, 240)
      : undefined;
  return {
    title,
    appliesTo: pickAllowed(raw.appliesTo, CUSTOM_SKILL_STAGES, DEFAULT_STAGES),
    ageBands: pickAllowed(raw.ageBands, AGE_BANDS, DEFAULT_AGE_BANDS),
    languages: pickAllowed(raw.languages, ['en', 'ar'] as const, DEFAULT_LANGUAGES),
    instruction,
    ...(safetyWarning ? { safetyWarning } : {}),
  };
}