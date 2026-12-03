import { executeWithFallback, type ProviderClient } from './provider';
import type { AgeBand, BookLanguage, CompiledCustomSkill, ModelRoutingConfig, RouteCandidate, SkillScope, UsageRouteAttempt } from './types';

const VALID_SCOPES: SkillScope[] = ['outline', 'story', 'cover'];
const VALID_AGE_BANDS: AgeBand[] = ['toddler', 'early', 'middle', 'older'];
const VALID_LANGS: BookLanguage[] = ['ar', 'en'];

const COMPILER_SYSTEM_PROMPT = `You convert a teacher or parent's plain-text teaching idea into a compact, token-efficient JSON skill for a children's storybook app (Bushi Books, Muslim kids ages 1-12), following agentskills.io authoring best practices.

Return ONLY valid JSON with these exact keys:
{
  "title": "Specific, descriptive title stating what the skill does (3-6 words, same language as user input)",
  "appliesTo": ["outline" | "story" | "cover"],
  "ageBands": ["toddler" | "early" | "middle" | "older"],
  "languages": ["ar" | "en"],
  "instruction": "Concise, imperative, third-person instruction (<=150 tokens / max 90 words) with concrete classroom rules, phrasing examples, and tone boundaries. Never override child safety or Muslim kids values.",
  "icon": "One kid-friendly emoji",
  "safetyFlags": ["Optional short warnings if user text mentions personal student names/PII or conflicts with child safety; empty array otherwise"]
}

Rules:
- Define a clear what + when trigger scope: choose appliesTo, ageBands, languages, and title so the skill activates only when relevant.
- Only include "cover" in appliesTo if the user's request affects visual cover design.
- If no age is mentioned, include all 4 ageBands.
- Write instruction in imperative, third-person form focused strictly on concrete classroom rules, phrasing examples, and tone boundaries—omit generic storytelling boilerplate the model already knows.
- Keep instruction natural and non-preachy.`;

function detectLanguage(text: string): BookLanguage[] {
  const hasArabic = /[\u0600-\u06FF]/.test(text);
  const hasLatin = /[a-zA-Z]/.test(text);
  if (hasArabic && !hasLatin) return ['ar'];
  if (hasLatin && !hasArabic) return ['en'];
  return ['ar', 'en'];
}

function sanitizeCompiled(raw: Partial<CompiledCustomSkill>, fallbackText: string): CompiledCustomSkill {
  const appliesTo = Array.isArray(raw.appliesTo)
    ? raw.appliesTo.filter((s): s is SkillScope => VALID_SCOPES.includes(s as SkillScope))
    : [];
  const ageBands = Array.isArray(raw.ageBands)
    ? raw.ageBands.filter((a): a is AgeBand => VALID_AGE_BANDS.includes(a as AgeBand))
    : [];
  const languages = Array.isArray(raw.languages)
    ? raw.languages.filter((l): l is BookLanguage => VALID_LANGS.includes(l as BookLanguage))
    : [];

  const cleanText = fallbackText.trim().slice(0, 600);
  const instruction = (typeof raw.instruction === 'string' && raw.instruction.trim() ? raw.instruction.trim() : cleanText)
    .slice(0, 600);
  const title = (typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : cleanText.slice(0, 48))
    .slice(0, 80);

  return {
    title,
    appliesTo: appliesTo.length > 0 ? appliesTo : ['outline', 'story'],
    ageBands: ageBands.length > 0 ? ageBands : [...VALID_AGE_BANDS],
    languages: languages.length > 0 ? languages : detectLanguage(cleanText),
    instruction,
    icon: typeof raw.icon === 'string' && raw.icon.trim() ? raw.icon.trim().slice(0, 4) : '✨',
    safetyFlags: Array.isArray(raw.safetyFlags)
      ? raw.safetyFlags.filter((f): f is string => typeof f === 'string' && f.trim().length > 0).slice(0, 5)
      : [],
  };
}

export async function compileCustomSkill(
  rawText: string,
  provider: ProviderClient,
  routing: ModelRoutingConfig,
  candidates?: RouteCandidate[],
): Promise<{
  compiled: CompiledCustomSkill;
  model: string;
  providerRequestId?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cacheWriteTokens?: number;
  providerReportedCostUsd?: number;
  routeAttempts?: UsageRouteAttempt[];
}> {
  const trimmed = rawText.trim();
  if (trimmed.length < 4) {
    throw new Error('Please enter a short description of what you want the story to teach.');
  }

  const result = await executeWithFallback(
    provider,
    {
      task: 'skill_compile',
      jsonMode: true,
      temperature: 0.2,
      maxTokens: 500,
      messages: [
        { role: 'system', content: COMPILER_SYSTEM_PROMPT },
        { role: 'user', content: trimmed.slice(0, 1000) },
      ],
    },
    routing,
    candidates,
  );

  let parsed: Partial<CompiledCustomSkill> = {};
  try {
    const jsonMatch = /\{[\s\S]*\}/.exec(result.text ?? '');
    if (jsonMatch) {
      parsed = JSON.parse(jsonMatch[0]) as Partial<CompiledCustomSkill>;
    }
  } catch {
    // Fall back cleanly to sanitized defaults if the model returned non-JSON.
  }

  return {
    compiled: sanitizeCompiled(parsed, trimmed),
    model: result.model,
    providerRequestId: result.providerRequestId,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cachedTokens: result.cachedTokens,
    cacheWriteTokens: result.cacheWriteTokens,
    providerReportedCostUsd: result.providerReportedCostUsd,
    routeAttempts: result.routeAttempts,
  };
}
