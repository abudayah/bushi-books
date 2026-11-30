import { join } from 'node:path';
import { normalizeCompiledSkill } from '../../shared/customSkills';
import type { CustomSkill, CustomSkillInput } from '../../shared/types';
import { newId, readJson, writeJson } from './json';

const MAX_RAW_TEXT_CHARS = 2000;

export function normalizeCustomSkill(input: unknown): CustomSkill | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<CustomSkill>;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
  const rawText = typeof raw.rawText === 'string' ? raw.rawText.trim().slice(0, MAX_RAW_TEXT_CHARS) : '';
  const compiled = normalizeCompiledSkill(raw, rawText);
  const now = new Date().toISOString();
  return {
    id: raw.id.trim(),
    rawText,
    ...compiled,
    enabled: raw.enabled !== false,
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
  };
}

/** Teacher/parent-authored skills live in userData/custom-skills.json, separate from code-owned SKILL.md files. */
export class CustomSkillsStore {
  private cache: CustomSkill[] | null = null;

  constructor(private readonly root: string) {}

  get file(): string {
    return join(this.root, 'custom-skills.json');
  }

  list(): CustomSkill[] {
    if (this.cache) return this.cache;
    const stored = readJson<unknown>(this.file, []);
    const skills = (Array.isArray(stored) ? stored : [])
      .map(normalizeCustomSkill)
      .filter((skill): skill is CustomSkill => skill !== null);
    this.cache = skills.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    return this.cache;
  }

  get(id: string): CustomSkill | null {
    return this.list().find((skill) => skill.id === id) ?? null;
  }

  save(input: CustomSkillInput): CustomSkill {
    const rawText = typeof input?.rawText === 'string' ? input.rawText.trim().slice(0, MAX_RAW_TEXT_CHARS) : '';
    if (!rawText) throw new Error('Write the skill in plain words first.');
    const existing = typeof input.id === 'string' && input.id ? this.get(input.id) : null;
    const compiled = normalizeCompiledSkill({ ...existing, ...input }, rawText);
    const now = new Date().toISOString();
    const skill: CustomSkill = {
      id: existing?.id ?? newId('skill'),
      rawText,
      ...compiled,
      title: typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 60) : compiled.title,
      enabled: input.enabled !== undefined ? input.enabled === true : (existing?.enabled ?? true),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const next = [...this.list().filter((entry) => entry.id !== skill.id), skill];
    this.cache = next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
    writeJson(this.file, this.cache);
    return skill;
  }

  remove(id: string): boolean {
    const next = this.list().filter((skill) => skill.id !== id);
    if (next.length === this.list().length) return false;
    this.cache = next;
    writeJson(this.file, next);
    return true;
  }
}