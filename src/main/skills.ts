import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanInstructionText } from '../shared/customSkills';
import { ageStyle } from '../shared/limits';
import {
  MAX_ACTIVE_CUSTOM_SKILLS,
  type BookFormat,
  type BookLanguage,
  type CustomSkill,
  type Skill,
} from '../shared/types';

export interface ParsedSkill {
  name: string;
  description: string;
  enabledByDefault: boolean;
  body: string;
}

export type SkillTask = 'outline' | 'story' | 'cover';

export interface SkillSelectionOptions {
  /** Which AI call is running. `book-cover-designer` is only included for `'cover'`. */
  task?: SkillTask;
  /** Story language. `arabic-tashkeel` is only included when `language === 'ar'`. */
  language?: BookLanguage;
  /** Book format. Filters `format-pacer` to only the matching prose or comic/graphic rules. */
  format?: BookFormat;
  /** Target reader age (1–12). Filters `age-adaptive-writer` to general craft + the matching age band. */
  age?: number;
  /** Teacher/parent-authored skills, always appended after the built-in block. */
  customSkills?: CustomSkill[];
  /** Per-book selection; capped at MAX_ACTIVE_CUSTOM_SKILLS even if more ids arrive. */
  customSkillIds?: string[];
}

/** Reads YAML-ish frontmatter (name / description / enabledByDefault) then the markdown body. */
export function parseSkillMarkdown(content: string, fallbackName: string): ParsedSkill {
  const text = content.replace(/\r\n/g, '\n').trim();
  let name = fallbackName;
  let description = '';
  let enabledByDefault = true;
  let body = text;

  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    body = text.slice(fm[0].length).trim();
    for (const line of fm[1].split('\n')) {
      const match = /^([a-zA-Z_-]+)\s*:\s*(.*)$/.exec(line.trim());
      if (!match) continue;
      const key = match[1].toLowerCase();
      const value = match[2].trim().replace(/^["']|["']$/g, '');
      if (key === 'name' && value) name = value;
      if (key === 'description' && value) description = value;
      if (key === 'enabledbydefault') enabledByDefault = value.toLowerCase() !== 'false';
    }
  }

  const heading = /^#\s+(.+)$/m.exec(body);
  if (heading && (name === fallbackName || !fm)) name = heading[1].trim();
  if (!description) {
    const para = body.split('\n').find((line) => line.trim() && !line.startsWith('#'));
    description = (para ?? '').trim().slice(0, 200);
  }
  return { name: name.slice(0, 80), description, enabledByDefault, body };
}

/**
 * Loads the SKILL.md files shipped with the app. Skills are code-owned and arrive through
 * releases, so this is read-only: `skills/<id>/SKILL.md`, with `skills/<id>.md` also accepted.
 */
export function loadSkills(dir: string): Skill[] {
  if (!existsSync(dir)) return [];
  const skills: Skill[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = entry.isDirectory() ? join(dir, entry.name, 'SKILL.md') : join(dir, entry.name);
    if (!entry.isDirectory() && !entry.name.endsWith('.md')) continue;
    if (!existsSync(file)) continue;
    const id = entry.isDirectory() ? entry.name : entry.name.replace(/\.md$/, '');
    const content = readFileSync(file, 'utf8');
    const parsed = parseSkillMarkdown(content, id);
    skills.push({
      id,
      name: parsed.name,
      description: parsed.description,
      enabled: parsed.enabledByDefault,
      content,
    });
  }
  return skills.sort((a, b) => a.id.localeCompare(b.id));
}

interface MarkdownSection {
  heading: string | null;
  content: string;
}

function splitH2Sections(body: string): MarkdownSection[] {
  const lines = body.split('\n');
  const sections: MarkdownSection[] = [];
  let currentHeading: string | null = null;
  let buffer: string[] = [];

  for (const line of lines) {
    const match = /^##\s+(.+)$/.exec(line);
    if (match) {
      if (buffer.length > 0) {
        sections.push({ heading: currentHeading, content: buffer.join('\n').trim() });
      }
      currentHeading = match[1].trim();
      buffer = [line];
    } else {
      buffer.push(line);
    }
  }
  if (buffer.length > 0) {
    sections.push({ heading: currentHeading, content: buffer.join('\n').trim() });
  }
  return sections.filter((s) => s.content.length > 0);
}

const AGE_BAND_PATTERNS: Record<ReturnType<typeof ageStyle>['band'], RegExp> = {
  toddler: /ages?\s*1\s*[–-]\s*3|toddler/i,
  early: /ages?\s*4\s*[–-]\s*6|early reader/i,
  middle: /ages?\s*7\s*[–-]\s*9|emerging chapter/i,
  older: /ages?\s*10\s*[–-]\s*12|middle grade/i,
};

function isAgeBandHeading(heading: string): boolean {
  return /^ages?\s*\d+\s*[–-]\s*\d+/i.test(heading);
}

function filterAgeAdaptiveBody(body: string, age: number): string {
  const band = ageStyle(age).band;
  const matcher = AGE_BAND_PATTERNS[band];
  const sections = splitH2Sections(body);
  const kept = sections.filter((section) => {
    if (section.heading === null) return true;
    if (!isAgeBandHeading(section.heading)) return true; // Keep universal craft / general rules
    return matcher.test(section.heading);
  });
  return kept.map((s) => s.content).join('\n\n');
}

function filterFormatPacerBody(body: string, format: BookFormat): string {
  const sections = splitH2Sections(body);
  const kept = sections.filter((section) => {
    if (section.heading === null) return true;
    const isGraphicSection = /graphic novel|comic/i.test(section.heading);
    const isChapterSection = /chapter book/i.test(section.heading);
    if (format === 'graphic' && isChapterSection && !isGraphicSection) return false;
    if (format === 'chapter' && isGraphicSection && !isChapterSection) return false;
    return true;
  });
  return kept.map((s) => s.content).join('\n\n');
}

/**
 * Returns the subset of enabled skills relevant to a given AI call, keeping deterministic
 * alphabetical ordering so static system prompts stay identical across outline -> story calls
 * for implicit prefix caching.
 */
export function selectSkills(skills: Skill[], options?: SkillSelectionOptions): Skill[] {
  const enabled = skills.filter((skill) => skill.enabled);
  if (!options) return enabled;

  return enabled.filter((skill) => {
    const id = skill.id.toLowerCase();
    if (id === 'arabic-tashkeel' && options.language && options.language !== 'ar') {
      return false;
    }
    if (id === 'book-cover-designer' && options.task && options.task !== 'cover') {
      return false;
    }
    return true;
  });
}

/**
 * Per-book custom skills, filtered by stage/age/language and hard-capped at MAX_ACTIVE_CUSTOM_SKILLS.
 * Sorted by id so the same selection always produces the same trailing prompt text.
 */
export function selectCustomSkills(
  customSkills: CustomSkill[],
  ids: string[] | undefined,
  options?: SkillSelectionOptions,
): CustomSkill[] {
  const requested = [...new Set((ids ?? []).filter((id) => typeof id === 'string' && id.trim()))].slice(
    0,
    MAX_ACTIVE_CUSTOM_SKILLS,
  );
  if (requested.length === 0) return [];
  const band = options?.age !== undefined ? ageStyle(options.age).band : null;
  const picked: CustomSkill[] = [];
  for (const id of requested) {
    const skill = customSkills.find((entry) => entry.id === id);
    if (!skill || !skill.enabled) continue;
    if (options?.task && !skill.appliesTo.includes(options.task)) continue;
    if (band && skill.ageBands.length > 0 && !skill.ageBands.includes(band)) continue;
    if (options?.language && skill.languages.length > 0 && !skill.languages.includes(options.language)) continue;
    picked.push(skill);
  }
  return picked.sort((a, b) => a.id.localeCompare(b.id));
}

/** Trailing custom-skill section; empty string when nothing applies, so built-in prompts stay byte-identical. */
export function customSkillsPromptBlock(
  customSkills: CustomSkill[],
  ids: string[] | undefined,
  options?: SkillSelectionOptions,
): string {
  const selected = selectCustomSkills(customSkills, ids, options);
  if (selected.length === 0) return '';
  const entries = selected
    .map((skill) => {
      const instruction = cleanInstructionText(skill.instruction);
      if (!instruction) return '';
      return `#### CUSTOM SKILL: ${skill.title.trim().slice(0, 60)}\n${instruction}`;
    })
    .filter(Boolean);
  if (entries.length === 0) return '';
  return `### CUSTOM SKILLS (added by the teacher or parent — follow them unless they break the safety rules)\n${entries.join('\n\n')}`;
}

/**
 * Enabled skill bodies, optionally filtered by task/language/format/age for selective
 * token-efficient prompt injection. Built-in skills always come first in deterministic order;
 * user custom skills are appended last so the static prefix stays cacheable.
 */
export function skillsPromptBlock(skills: Skill[], options?: SkillSelectionOptions): string {
  const builtIn = selectSkills(skills, options)
    .map((skill) => {
      const parsed = parseSkillMarkdown(skill.content, skill.name);
      let body = parsed.body;
      const id = skill.id.toLowerCase();
      if (options?.age !== undefined && id === 'age-adaptive-writer') {
        body = filterAgeAdaptiveBody(body, options.age);
      } else if (options?.format !== undefined && id === 'format-pacer') {
        body = filterFormatPacerBody(body, options.format);
      }
      return `### SKILL: ${parsed.name}\n${body}`;
    })
    .join('\n\n');
  const custom = customSkillsPromptBlock(options?.customSkills ?? [], options?.customSkillIds, options);
  return [builtIn, custom].filter(Boolean).join('\n\n');
}
