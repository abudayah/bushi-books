import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Skill } from '../shared/types';

export interface ParsedSkill {
  name: string;
  description: string;
  enabledByDefault: boolean;
  body: string;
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

/** Enabled skill bodies, concatenated for prompt injection. */
export function skillsPromptBlock(skills: Skill[]): string {
  return skills
    .filter((skill) => skill.enabled)
    .map((skill) => {
      const parsed = parseSkillMarkdown(skill.content, skill.name);
      return `### SKILL: ${parsed.name}\n${parsed.body}`;
    })
    .join('\n\n');
}