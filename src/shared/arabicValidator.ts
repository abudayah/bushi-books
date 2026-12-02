import type { TashkeelLevel, VerifiedReferenceEntry } from './types';

export interface TashkeelDensity {
  arabicLetters: number;
  diacritics: number;
  ratio: number;
}

export interface ArabicPageValidationOptions {
  tashkeelLevel: TashkeelLevel;
  expectedReferences?: VerifiedReferenceEntry[];
}

export interface ArabicPageValidationResult {
  valid: boolean;
  issues: string[];
}

const ARABIC_LETTERS = /[\u0621-\u064A]/gu;
// eslint-disable-next-line no-misleading-character-class
const HARAKAT = /[\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652\u0670]/gu;
// eslint-disable-next-line no-misleading-character-class
const ARABIC_WORDS = /[\u0621-\u064A\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652\u0670]+/gu;

export function measureTashkeelDensity(text: string): TashkeelDensity {
  const arabicLetters = text.match(ARABIC_LETTERS)?.length ?? 0;
  const diacritics = text.match(HARAKAT)?.length ?? 0;
  return {
    arabicLetters,
    diacritics,
    ratio: arabicLetters === 0 ? 0 : diacritics / arabicLetters,
  };
}

function arabicSignature(text: string, keepHarakat: boolean): string {
  const normalized = text.normalize('NFC').replace(/\u0640/g, '');
  // eslint-disable-next-line no-misleading-character-class
  const pattern = keepHarakat ? /[^\u0621-\u064A\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652\u0670]/gu : /[^\u0621-\u064A]/gu;
  return normalized.replace(pattern, '');
}

function addIssue(issues: string[], issue: string): void {
  if (!issues.includes(issue)) issues.push(issue);
}

export function validateArabicPageText(
  text: string,
  options: ArabicPageValidationOptions,
): ArabicPageValidationResult {
  const issues: string[] = [];
  const density = measureTashkeelDensity(text);
  const arabicWords = text.match(ARABIC_WORDS)?.length ?? 0;
  const minimumRatio = options.tashkeelLevel === 'full' ? 0.45 : options.tashkeelLevel === 'light' ? 0.12 : null;

  if (minimumRatio !== null && arabicWords >= 4 && density.ratio < minimumRatio) {
    addIssue(
      issues,
      `Tashkeel density is ${density.ratio.toFixed(3)}; expected at least ${minimumRatio.toFixed(2)} for "${options.tashkeelLevel}" text.`,
    );
  }
  if (/[A-Za-z]{3,}/.test(text)) addIssue(issues, 'Remove stray Latin words from this Arabic page.');
  if (/\x60{3}/.test(text)) addIssue(issues, 'Remove raw Markdown code fences from this Arabic page.');
  if (/\b(?:visualIntensity|sceneType)\b/.test(text)) {
    addIssue(issues, 'Remove leaked JSON keys such as visualIntensity or sceneType from page copy.');
  }

  const pageBase = arabicSignature(text, false);
  const pageExact = arabicSignature(text, true);
  for (const entry of options.expectedReferences ?? []) {
    if (!entry.enabled) continue;
    const referenceBase = arabicSignature(entry.arabic, false);
    if (!referenceBase || !pageBase.includes(referenceBase)) continue;
    const referenceExact = arabicSignature(entry.arabic, true);
    if (!pageExact.includes(referenceExact)) {
      addIssue(issues, `Quoted reference "${entry.id}" must match its verified Arabic wording and harakat exactly.`);
    }
  }
  return { valid: issues.length === 0, issues };
}
