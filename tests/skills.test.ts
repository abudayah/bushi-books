import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSkills, parseSkillMarkdown, selectSkills, skillsPromptBlock } from '../src/main/skills';
import { systemPrompt } from '../src/main/ai/prompts';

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

describe('selective skill injection for token efficiency & prefix caching', () => {
  const skills = loadSkills(shippedSkills);

  it('injects arabic-tashkeel ONLY for Arabic books and never book-cover-designer in outline/story calls', () => {
    const enIds = selectSkills(skills, { task: 'outline', language: 'en', format: 'chapter', age: 8 }).map((s) => s.id);
    expect(enIds).not.toContain('arabic-tashkeel');
    expect(enIds).not.toContain('book-cover-designer');
    expect(enIds).toContain('age-adaptive-writer');
    expect(enIds).toContain('character-continuity');
    expect(enIds).toContain('format-pacer');
    expect(enIds).toContain('muslim-kids-values');

    const arIds = selectSkills(skills, { task: 'story', language: 'ar', format: 'chapter', age: 8 }).map((s) => s.id);
    expect(arIds).toContain('arabic-tashkeel');
    expect(arIds).not.toContain('book-cover-designer');

    const coverIds = selectSkills(skills, { task: 'cover', language: 'en', format: 'chapter', age: 8 }).map((s) => s.id);
    expect(coverIds).toContain('book-cover-designer');
    expect(coverIds).not.toContain('arabic-tashkeel');
  });

  it('includes the book-cover-designer skill in cover-only prompt blocks', () => {
    const coverBlock = skillsPromptBlock(
      skills.filter((skill) => skill.id === 'book-cover-designer'),
      { task: 'cover', language: 'en', format: 'chapter', age: 8 },
    );
    expect(coverBlock).toContain('Main Characters & Visual Hierarchy');
    expect(coverBlock).toContain('55–70% of the canvas height');
  });

  it('filters format-pacer to comic rules for graphic novels and chapter rules for prose books', () => {
    const chapterBlock = skillsPromptBlock(skills, { task: 'story', language: 'en', format: 'chapter', age: 9 });
    expect(chapterBlock).toContain('## Chapter Book Pacing');
    expect(chapterBlock).not.toContain('## Graphic Novel Pacing & Comics Script Craft');

    const graphicBlock = skillsPromptBlock(skills, { task: 'story', language: 'en', format: 'graphic', age: 9 });
    expect(graphicBlock).toContain('## Graphic Novel Pacing & Comics Script Craft');
    expect(graphicBlock).not.toContain('## Chapter Book Pacing');
  });

  it('filters age-adaptive-writer to only the matching age band plus Universal Story Craft', () => {
    const toddler = skillsPromptBlock(skills, { task: 'story', language: 'en', format: 'chapter', age: 2 });
    expect(toddler).toContain('## Ages 1–3');
    expect(toddler).toContain('## Universal Story Craft');
    expect(toddler).not.toContain('## Ages 4–6');
    expect(toddler).not.toContain('## Ages 7–9');
    expect(toddler).not.toContain('## Ages 10–12');

    const middleGrade = skillsPromptBlock(skills, { task: 'story', language: 'en', format: 'chapter', age: 11 });
    expect(middleGrade).toContain('## Ages 10–12');
    expect(middleGrade).toContain('## Universal Story Craft');
    expect(middleGrade).not.toContain('## Ages 1–3');
    expect(middleGrade).not.toContain('## Ages 4–6');
    expect(middleGrade).not.toContain('## Ages 7–9');
  });

  it('keeps static selected skills identical between outline and story and before dynamic MCP context', () => {
    const full = skillsPromptBlock(skills);
    const outlineSkills = skillsPromptBlock(skills, { task: 'outline', language: 'en', format: 'chapter', age: 8 });
    const storySkills = skillsPromptBlock(skills, { task: 'story', language: 'en', format: 'chapter', age: 8 });

    expect(outlineSkills).toBe(storySkills);
    expect(outlineSkills.length).toBeLessThan(full.length * 0.72);

    const sys = systemPrompt({
      skills: outlineSkills,
      steering: [],
      mcpContext: 'PER_BOOK_DYNAMIC_REF',
    });
    expect(sys.indexOf('ACTIVE SKILLS')).toBeGreaterThan(0);
    expect(sys.indexOf('ACTIVE SKILLS')).toBeLessThan(sys.indexOf('PER_BOOK_DYNAMIC_REF'));
  });
});