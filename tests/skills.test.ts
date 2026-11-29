import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSkills, parseSkillMarkdown, skillsPromptBlock } from '../src/main/skills';

const shippedSkills = fileURLToPath(new URL('../skills', import.meta.url));

describe('shipped skills', () => {
  const skills = loadSkills(shippedSkills);

  it('loads all six built-in SKILL.md files', () => {
    expect(skills.map((s) => s.id).sort()).toEqual([
      'age-adaptive-writer',
      'arabic-tashkeel',
      'book-cover-designer',
      'character-continuity',
      'format-pacer',
      'muslim-kids-values',
    ]);
  });

  it('enables every built-in skill by default', () => {
    expect(skills.every((s) => s.enabled)).toBe(true);
  });

  it('reads names and descriptions from frontmatter', () => {
    for (const skill of skills) {
      expect(skill.name.length).toBeGreaterThan(0);
      expect(skill.description.length).toBeGreaterThan(0);
    }
  });

  it('keeps the Muslim kids guardrails in the prompt block', () => {
    const block = skillsPromptBlock(skills);
    expect(block).toContain('Muslim Kids Values');
    expect(block).toMatch(/modest/i);
    expect(block).toMatch(/Prophets/i);
  });

  it('includes age, format, character continuity, and Arabic guidance', () => {
    const block = skillsPromptBlock(skills);
    expect(block).toContain('Age-Adaptive Writer');
    expect(block).toContain('Graphic Novel Pacer');
    expect(block).toContain('Character Continuity Lock');
    expect(block).toContain('visualAnchor');
    expect(block).toMatch(/tashkeel/i);
    expect(block).toMatch(/Strict Arabic Language Lock/i);
  });
});

describe('parseSkillMarkdown', () => {
  it('parses frontmatter and strips it from the body', () => {
    const parsed = parseSkillMarkdown(
      '---\nname: Test Skill\ndescription: Does a thing.\nenabledByDefault: false\n---\n\n# Heading\n\nBody text.',
      'fallback',
    );
    expect(parsed.name).toBe('Test Skill');
    expect(parsed.description).toBe('Does a thing.');
    expect(parsed.enabledByDefault).toBe(false);
    expect(parsed.body.startsWith('# Heading')).toBe(true);
    expect(parsed.body).not.toContain('---');
  });

  it('falls back to the first heading and paragraph without frontmatter', () => {
    const parsed = parseSkillMarkdown('# My Skill\n\nSome guidance here.', 'file-name');
    expect(parsed.name).toBe('My Skill');
    expect(parsed.description).toBe('Some guidance here.');
    expect(parsed.enabledByDefault).toBe(true);
  });

  it('excludes disabled skills from the prompt block', () => {
    const block = skillsPromptBlock([
      { id: 'a', name: 'On', description: '', enabled: true, content: '# On\nKeep this.' },
      { id: 'b', name: 'Off', description: '', enabled: false, content: '# Off\nDrop this.' },
    ]);
    expect(block).toContain('Keep this.');
    expect(block).not.toContain('Drop this.');
  });
});

describe('loadSkills robustness', () => {
  it('returns nothing for a missing directory', () => {
    expect(loadSkills(join(tmpdir(), 'bushi-does-not-exist-xyz'))).toEqual([]);
  });

  it('accepts both folder and flat markdown layouts and ignores other files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bushi-skills-'));
    try {
      mkdirSync(join(dir, 'folder-skill'));
      writeFileSync(join(dir, 'folder-skill', 'SKILL.md'), '# Folder Skill\n\nA.', 'utf8');
      writeFileSync(join(dir, 'flat-skill.md'), '# Flat Skill\n\nB.', 'utf8');
      writeFileSync(join(dir, 'notes.txt'), 'ignore me', 'utf8');
      mkdirSync(join(dir, 'empty-skill'));
      const ids = loadSkills(dir).map((s) => s.id);
      expect(ids).toEqual(['flat-skill', 'folder-skill']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});