import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BookGenerator } from '../src/main/ai/generator';
import {
  matchVerifiedReferences,
  normalizeVerifiedReferences,
  outlineMessages,
  storyMessages,
  systemPrompt,
  verifiedReferencesPromptBlock,
} from '../src/main/ai/prompts';
import { customSkillsPromptBlock, loadSkills, selectCustomSkills, skillsPromptBlock } from '../src/main/skills';
import { ConfigStore } from '../src/main/store/configStore';
import { CustomSkillsStore, normalizeCustomSkill } from '../src/main/store/customSkillsStore';
import { DiagnosticsStore } from '../src/main/store/diagnosticsStore';
import { LibraryStore, normalizeBook } from '../src/main/store/libraryStore';
import { ProfileStore } from '../src/main/store/profileStore';
import { StateStore } from '../src/main/store/stateStore';
import { compileLocalCustomSkill, normalizeCompiledSkill } from '../src/shared/customSkills';
import {
  MAX_ACTIVE_CUSTOM_SKILLS,
  MAX_CUSTOM_SKILL_INSTRUCTION_CHARS,
  type Book,
  type CustomSkill,
  type GenerateRequest,
  type VerifiedReferenceEntry,
} from '../src/shared/types';

const shippedSkills = loadSkills(fileURLToPath(new URL('../skills', import.meta.url)));

function customSkill(id: string, overrides: Partial<CustomSkill> = {}): CustomSkill {
  return {
    id,
    rawText: 'Teach gratitude gently.',
    title: `Skill ${id}`,
    appliesTo: ['outline', 'story'],
    ageBands: ['toddler', 'early', 'middle', 'older'],
    languages: ['en', 'ar'],
    instruction: 'The hero says thank you after each small kindness.',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const DUA: VerifiedReferenceEntry = {
  id: 'dua-bedtime',
  category: 'dua',
  titleAr: 'دعاء النوم',
  titleEn: 'Bedtime Dua',
  arabic: 'بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا',
  english: 'In Your name, O Allah, I die and I live.',
  source: 'Sahih al-Bukhari 6324',
  tags: ['bedtime', 'sleep', 'night', 'نوم'],
  ageBands: ['toddler', 'early', 'middle', 'older'],
  enabled: true,
};

const HADITH: VerifiedReferenceEntry = {
  id: 'hadith-kindness',
  category: 'hadith',
  titleAr: 'الكلمة الطيبة',
  titleEn: 'The Good Word',
  arabic: 'وَالْكَلِمَةُ الطَّيِّبَةُ صَدَقَةٌ',
  english: 'A good word is charity.',
  source: 'Sahih al-Bukhari 2989',
  tags: ['kindness', 'charity', 'words', 'لطف'],
  ageBands: ['early', 'middle', 'older'],
  enabled: true,
};

const REFERENCES = [DUA, HADITH];

function request(overrides: Partial<GenerateRequest> = {}): GenerateRequest {
  return {
    profileId: 'p1',
    title: 'The Sleepy Moon',
    idea: 'A small fox helps the moon find its way back to bed',
    format: 'chapter',
    genre: 'bedtime',
    language: 'en',
    pageCount: 4,
    age: 7,
    ...overrides,
  };
}

function storyBook(overrides: Partial<Book> = {}): Book {
  const base = normalizeBook({
    id: 'b1',
    title: 'The Sleepy Moon',
    idea: 'A small fox helps the moon find its way back to bed',
    language: 'en',
    age: 7,
    pageCount: 4,
    outline: 'A small fox helps the moon find its way back to bed.',
    bible: { setting: 'a starry hillside', style: 'warm 2D gouache', palette: ['#FFD166'], characters: [] },
    pages: [],
  })!;
  return { ...base, ...overrides };
}

describe('prompt-cache-safe custom skill ordering', () => {
  const options = { task: 'story' as const, language: 'en' as const, format: 'chapter' as const, age: 8 };
  const skill = customSkill('c1', { title: 'Gratitude Habit' });

  it('always places every built-in skill strictly before the trailing custom section', () => {
    const builtIn = skillsPromptBlock(shippedSkills, options);
    const combined = skillsPromptBlock(shippedSkills, {
      ...options,
      customSkills: [skill],
      customSkillIds: [skill.id],
    });
    expect(combined.startsWith(builtIn)).toBe(true);
    expect(combined.lastIndexOf('### SKILL:')).toBeLessThan(combined.indexOf('### CUSTOM SKILLS'));
    expect(combined).toContain('#### CUSTOM SKILL: Gratitude Habit');
    expect(combined).toContain(skill.instruction);
  });

  it('keeps the built-in prompt byte-identical when no custom skill is selected', () => {
    const builtIn = skillsPromptBlock(shippedSkills, options);
    expect(skillsPromptBlock(shippedSkills, { ...options, customSkills: [skill], customSkillIds: [] })).toBe(builtIn);
    expect(skillsPromptBlock(shippedSkills, { ...options, customSkills: [skill] })).toBe(builtIn);
    expect(customSkillsPromptBlock([skill], undefined, options)).toBe('');
  });

  it('keeps guardrails and built-ins ahead of custom skills and dynamic MCP material in the system prompt', () => {
    const sys = systemPrompt({
      skills: skillsPromptBlock(shippedSkills, { ...options, customSkills: [skill], customSkillIds: [skill.id] }),
      steering: [],
      mcpContext: 'PER_BOOK_DYNAMIC_REF',
    });
    expect(sys.indexOf('NON-NEGOTIABLE SAFETY RULES')).toBeLessThan(sys.indexOf('### SKILL:'));
    expect(sys.indexOf('### CUSTOM SKILLS')).toBeLessThan(sys.indexOf('PER_BOOK_DYNAMIC_REF'));
  });

  it('enforces the max 3 active custom skills cap even when more ids are passed', () => {
    const skills = ['c1', 'c2', 'c3', 'c4', 'c5'].map((id) => customSkill(id));
    const ids = skills.map((s) => s.id);
    const selected = selectCustomSkills(skills, ids, options);
    expect(selected).toHaveLength(MAX_ACTIVE_CUSTOM_SKILLS);
    const block = skillsPromptBlock(shippedSkills, { ...options, customSkills: skills, customSkillIds: ids });
    expect(block).toContain('#### CUSTOM SKILL: Skill c1');
    expect(block).toContain('#### CUSTOM SKILL: Skill c3');
    expect(block).not.toContain('#### CUSTOM SKILL: Skill c4');
    expect(block).not.toContain('#### CUSTOM SKILL: Skill c5');
  });

  it('orders custom skills deterministically regardless of selection order', () => {
    const skills = [customSkill('c3'), customSkill('c1'), customSkill('c2')];
    const forward = skillsPromptBlock(shippedSkills, { ...options, customSkills: skills, customSkillIds: ['c1', 'c2', 'c3'] });
    const reversed = skillsPromptBlock(shippedSkills, { ...options, customSkills: skills, customSkillIds: ['c3', 'c2', 'c1'] });
    expect(forward).toBe(reversed);
  });

  it('never injects a custom skill into cover prompts unless appliesTo includes cover', () => {
    const storyOnly = customSkill('c-story', { title: 'Story Only', appliesTo: ['story'] });
    const coverSkill = customSkill('c-cover', { title: 'Cover Palette', appliesTo: ['cover'] });
    const skills = [storyOnly, coverSkill];
    const ids = skills.map((s) => s.id);

    const coverBlock = skillsPromptBlock(shippedSkills, { ...options, task: 'cover', customSkills: skills, customSkillIds: ids });
    expect(coverBlock).toContain('#### CUSTOM SKILL: Cover Palette');
    expect(coverBlock).not.toContain('#### CUSTOM SKILL: Story Only');

    const storyBlock = skillsPromptBlock(shippedSkills, { ...options, customSkills: skills, customSkillIds: ids });
    expect(storyBlock).toContain('#### CUSTOM SKILL: Story Only');
    expect(storyBlock).not.toContain('#### CUSTOM SKILL: Cover Palette');

    const outlineBlock = skillsPromptBlock(shippedSkills, { ...options, task: 'outline', customSkills: skills, customSkillIds: ids });
    expect(outlineBlock).not.toContain('#### CUSTOM SKILL: Story Only');
    expect(outlineBlock).not.toContain('#### CUSTOM SKILL: Cover Palette');
  });

  it('filters custom skills by age band and language, and skips disabled skills', () => {
    const toddlerOnly = customSkill('c-toddler', { title: 'Toddler Rhyme', ageBands: ['toddler'] });
    const arabicOnly = customSkill('c-ar', { title: 'Arabic Adab', languages: ['ar'] });
    const disabled = customSkill('c-off', { title: 'Switched Off', enabled: false });
    const skills = [toddlerOnly, arabicOnly, disabled];
    const ids = skills.map((s) => s.id);

    const middleGradeEn = skillsPromptBlock(shippedSkills, { ...options, customSkills: skills, customSkillIds: ids });
    expect(middleGradeEn).not.toContain('Toddler Rhyme');
    expect(middleGradeEn).not.toContain('Arabic Adab');
    expect(middleGradeEn).not.toContain('Switched Off');

    const toddlerAr = skillsPromptBlock(shippedSkills, {
      ...options,
      language: 'ar',
      age: 2,
      customSkills: skills,
      customSkillIds: ids,
    });
    expect(toddlerAr).toContain('#### CUSTOM SKILL: Toddler Rhyme');
    expect(toddlerAr).toContain('#### CUSTOM SKILL: Arabic Adab');
    expect(toddlerAr).not.toContain('Switched Off');
  });

  it('caps each custom instruction at 600 characters to protect token cost', () => {
    const long = customSkill('c-long', { instruction: `${'a'.repeat(MAX_CUSTOM_SKILL_INSTRUCTION_CHARS)}TAIL_MARKER ${'b'.repeat(900)}` });
    const block = customSkillsPromptBlock([long], [long.id], options);
    expect(block).toContain('a'.repeat(MAX_CUSTOM_SKILL_INSTRUCTION_CHARS));
    expect(block).not.toContain('TAIL_MARKER');
    expect(block.length).toBeLessThan(MAX_CUSTOM_SKILL_INSTRUCTION_CHARS + 200);
  });
});

describe('verified Kitab & Sunnah matching', () => {
  it('returns nothing when both story toggles are off', () => {
    expect(matchVerifiedReferences(REFERENCES, { language: 'en', age: 7, premise: 'bedtime sleep kindness' })).toEqual([]);
    expect(
      matchVerifiedReferences(REFERENCES, { language: 'en', age: 7, premise: 'bedtime', includeAdhkar: false, includeHadith: false }),
    ).toEqual([]);
  });

  it('matches only the requested categories and at most one of each when both are on', () => {
    const duaOnly = matchVerifiedReferences(REFERENCES, { language: 'en', age: 7, premise: 'bedtime', includeAdhkar: true });
    expect(duaOnly.map((entry) => entry.id)).toEqual(['dua-bedtime']);
    const hadithOnly = matchVerifiedReferences(REFERENCES, { language: 'en', age: 7, premise: 'kindness', includeHadith: true });
    expect(hadithOnly.map((entry) => entry.id)).toEqual(['hadith-kindness']);
    const both = matchVerifiedReferences(REFERENCES, {
      language: 'en',
      age: 7,
      premise: 'bedtime kindness',
      includeAdhkar: true,
      includeHadith: true,
    });
    expect(both).toHaveLength(2);
    expect(both.map((entry) => entry.category).sort()).toEqual(['dua', 'hadith']);
  });

  it('honours age bands, the enabled flag, and ranks by Arabic and English tags', () => {
    expect(
      matchVerifiedReferences(REFERENCES, { language: 'en', age: 2, premise: 'kindness', includeHadith: true }),
    ).toEqual([]);
    expect(
      matchVerifiedReferences([{ ...DUA, enabled: false }], { language: 'en', age: 7, premise: 'bedtime', includeAdhkar: true }),
    ).toEqual([]);

    const foodDua: VerifiedReferenceEntry = { ...DUA, id: 'dua-food', tags: ['food', 'eating', 'طعام'] };
    const ranked = matchVerifiedReferences([foodDua, DUA], {
      language: 'en',
      age: 7,
      premise: 'a bedtime story about sleep at night',
      includeAdhkar: true,
    });
    expect(ranked[0].id).toBe('dua-bedtime');

    const arabicRanked = matchVerifiedReferences([foodDua, DUA], {
      language: 'ar',
      age: 7,
      premise: 'قصة عن النوم في الليل',
      includeAdhkar: true,
    });
    expect(arabicRanked[0].id).toBe('dua-bedtime');
  });

  it('drops malformed cached entries instead of guessing text', () => {
    const normalized = normalizeVerifiedReferences([
      DUA,
      { id: 'bad-category', category: 'poem', arabic: 'x', english: 'y' },
      { id: 'empty-text', category: 'dua', arabic: '   ', english: '' },
      { category: 'dua', arabic: 'no id' },
      null,
      'junk',
    ]);
    expect(normalized).toHaveLength(1);
    expect(normalized[0].id).toBe('dua-bedtime');
    expect(normalizeVerifiedReferences(undefined)).toEqual([]);
    expect(normalizeVerifiedReferences({})).toEqual([]);
  });
});

describe('verbatim Dua & Hadith prompt injection', () => {
  it('quotes the exact Arabic text and canonical source in the outline prompt after the static prefix', () => {
    const messages = outlineMessages(
      request({ includeAdhkar: true, includeHadith: true }),
      'Layla',
      { skills: 'STATIC_SKILLS', steering: [], verifiedReferences: REFERENCES },
    );
    const user = messages[1].content;
    expect(user).toContain(DUA.arabic);
    expect(user).toContain(HADITH.arabic);
    expect(user).toContain(DUA.english);
    expect(user).toContain(HADITH.english);
    expect(user).toContain(DUA.source);
    expect(user).toContain(HADITH.source);
    expect(user).toContain('VERIFIED KITAB & SUNNAH REFERENCES');
    expect(user).toMatch(/never change, paraphrase, shorten, reorder, or invent a single word/i);
    expect(user.indexOf('Book request:')).toBeLessThan(user.indexOf('VERIFIED KITAB & SUNNAH REFERENCES'));
    expect(messages[0].content).toContain('STATIC_SKILLS');
  });

  it('quotes the exact text in the story prompt and keeps the cached prefix ahead of the quote block', () => {
    const messages = storyMessages(
      storyBook({ includeAdhkar: true, includeHadith: true }),
      [{ title: 'Opening', beat: 'The fox meets the moon', layout: 'chapter-opener' }],
      1,
      { skills: 'STATIC_SKILLS', steering: [], verifiedReferences: REFERENCES },
      '',
    );
    const user = messages[1].content;
    expect(user).toContain(DUA.arabic);
    expect(user).toContain(HADITH.arabic);
    expect(user).toContain('Sahih al-Bukhari 6324');
    expect(user).toContain('Sahih al-Bukhari 2989');
    expect(user.indexOf('Page plan:')).toBeLessThan(user.indexOf('VERIFIED KITAB & SUNNAH REFERENCES'));
  });

  it('injects no reference block when the toggles are off or nothing is cached', () => {
    const off = outlineMessages(request(), 'Layla', { skills: '', steering: [], verifiedReferences: REFERENCES });
    expect(off[1].content).not.toContain('VERIFIED KITAB & SUNNAH REFERENCES');
    expect(off[1].content).not.toContain(DUA.arabic);

    const empty = storyMessages(
      storyBook({ includeAdhkar: true, includeHadith: true }),
      [{ title: 'Opening', beat: 'The fox meets the moon' }],
      1,
      { skills: '', steering: [], verifiedReferences: [] },
      '',
    );
    expect(empty[1].content).not.toContain('VERIFIED KITAB & SUNNAH REFERENCES');
    expect(verifiedReferencesPromptBlock([], 'ar', 'full')).toBe('');
  });

  it('protects the quoted diacritics from the Arabic tashkeel setting', () => {
    const block = verifiedReferencesPromptBlock([DUA], 'ar', 'full');
    expect(block).toContain(DUA.arabic);
    expect(block).toContain('original diacritics');
    expect(block).toContain('tashkeel setting (full)');
    expect(verifiedReferencesPromptBlock([DUA], 'en')).not.toContain('tashkeel setting');
  });

  it('respects full, light and auto tashkeel levels in Arabic story prompts', () => {
    const arabicBook = (tashkeelLevel: Book['tashkeelLevel'], age: number) =>
      storyMessages(
        storyBook({ language: 'ar', age, tashkeelLevel }),
        [{ title: 'البداية', beat: 'الثعلب يقابل القمر' }],
        1,
        { skills: '', steering: [] },
        '',
      )[1].content;

    expect(arabicBook('full', 11)).toContain('vocalize EVERY Arabic word');
    expect(arabicBook('light', 5)).toContain('Light or zero tashkeel');
    expect(arabicBook('auto', 5)).toContain('vocalize EVERY Arabic word');
    expect(arabicBook('auto', 11)).toContain('Light or zero tashkeel');
    expect(arabicBook(undefined, 5)).toContain('Light or zero tashkeel');

    const english = storyMessages(
      storyBook({ tashkeelLevel: 'full' }),
      [{ title: 'Opening', beat: 'The fox meets the moon' }],
      1,
      { skills: '', steering: [] },
      '',
    )[1].content;
    expect(english).not.toContain('vocalize EVERY Arabic word');
  });
});

describe('classroom & story toggle persistence', () => {
  it('preserves isClassroom and the new optional metadata on normalizeBook', () => {
    const book = normalizeBook({
      id: 'b1',
      title: 'Classroom Kindness',
      isClassroom: true,
      includeAdhkar: true,
      includeHadith: true,
      tashkeelLevel: 'full',
      customSkillIds: ['c1', 'c2'],
    })!;
    expect(book.isClassroom).toBe(true);
    expect(book.includeAdhkar).toBe(true);
    expect(book.includeHadith).toBe(true);
    expect(book.tashkeelLevel).toBe('full');
    expect(book.customSkillIds).toEqual(['c1', 'c2']);
  });

  it('stays backwards compatible with older books and rejects malformed values', () => {
    const legacy = normalizeBook({ id: 'old', title: 'An old book' })!;
    expect(legacy.isClassroom).toBeUndefined();
    expect(legacy.includeAdhkar).toBeUndefined();
    expect(legacy.includeHadith).toBeUndefined();
    expect(legacy.tashkeelLevel).toBeUndefined();
    expect(legacy.customSkillIds).toBeUndefined();

    const messy = normalizeBook({
      id: 'messy',
      title: 'Messy',
      isClassroom: 'yes',
      includeAdhkar: 1,
      tashkeelLevel: 'extra-heavy',
      customSkillIds: ['c1', 'c1', 'c2', 'c3', 'c4', 7, '  '],
    })!;
    expect(messy.isClassroom).toBeUndefined();
    expect(messy.includeAdhkar).toBeUndefined();
    expect(messy.tashkeelLevel).toBeUndefined();
    expect(messy.customSkillIds).toEqual(['c1', 'c2', 'c3']);
  });

  it('keeps the fields through a real save/load round trip', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bushi-lib-'));
    try {
      const library = new LibraryStore(dir);
      library.save(
        storyBook({
          isClassroom: true,
          includeAdhkar: true,
          includeHadith: false,
          tashkeelLevel: 'light',
          customSkillIds: ['c1'],
        }),
      );
      const reloaded = library.get('b1')!;
      expect(reloaded.isClassroom).toBe(true);
      expect(reloaded.includeAdhkar).toBe(true);
      expect(reloaded.includeHadith).toBeUndefined();
      expect(reloaded.tashkeelLevel).toBe('light');
      expect(reloaded.customSkillIds).toEqual(['c1']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('custom skills store & local compilation', () => {
  let dir = '';
  let store: CustomSkillsStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bushi-skills-store-'));
    store = new CustomSkillsStore(dir);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('persists skills in userData and survives a fresh store instance', () => {
    const saved = store.save({ rawText: 'Practise gratitude on every page.', title: 'Gratitude' });
    expect(saved.id).toBeTruthy();
    expect(saved.enabled).toBe(true);
    expect(saved.appliesTo).toEqual(['outline', 'story']);
    expect(existsSync(join(dir, 'custom-skills.json'))).toBe(true);

    const reopened = new CustomSkillsStore(dir);
    expect(reopened.list().map((skill) => skill.id)).toEqual([saved.id]);
    expect(reopened.get(saved.id)?.title).toBe('Gratitude');
  });

  it('updates chips and the enabled flag without losing createdAt, and deletes cleanly', () => {
    const saved = store.save({ rawText: 'Teach the letter س.', title: 'Letter Seen' });
    const updated = store.save({
      id: saved.id,
      rawText: saved.rawText,
      title: 'Letter Seen',
      appliesTo: ['story', 'cover'],
      ageBands: ['early'],
      languages: ['ar'],
      instruction: 'Highlight the letter س in three words per page.',
      enabled: false,
    });
    expect(updated.id).toBe(saved.id);
    expect(updated.createdAt).toBe(saved.createdAt);
    expect(updated.appliesTo).toEqual(['story', 'cover']);
    expect(updated.ageBands).toEqual(['early']);
    expect(updated.languages).toEqual(['ar']);
    expect(updated.enabled).toBe(false);
    expect(store.list()).toHaveLength(1);

    expect(store.remove(saved.id)).toBe(true);
    expect(store.remove(saved.id)).toBe(false);
    expect(store.list()).toEqual([]);
    expect(new CustomSkillsStore(dir).list()).toEqual([]);
  });

  it('refuses empty skills and normalizes malformed stored records', () => {
    expect(() => store.save({ rawText: '   ' })).toThrow(/plain words/i);
    expect(normalizeCustomSkill(null)).toBeNull();
    expect(normalizeCustomSkill({ title: 'no id' })).toBeNull();
    const normalized = normalizeCustomSkill({ id: 'c1', rawText: 'Be kind.', enabled: false })!;
    expect(normalized.instruction).toBe('Be kind.');
    expect(normalized.ageBands).toEqual(['toddler', 'early', 'middle', 'older']);
    expect(normalized.languages).toEqual(['en', 'ar']);
    expect(normalized.enabled).toBe(false);
  });

  it('compiles plain text locally into the same structured shape the cloud returns', () => {
    const compiled = compileLocalCustomSkill('Practise gratitude. The hero says thank you on every page.');
    expect(compiled.title).toBe('Practise gratitude');
    expect(compiled.instruction).toBe('Practise gratitude. The hero says thank you on every page.');
    expect(compileLocalCustomSkill('Practise gratitude: the hero says thank you on every page.').title).toBe(
      'Practise gratitude',
    );
    expect(compileLocalCustomSkill('تدرّب على الشكر: يقول البطل الحمد لله في كل صفحة.').title).toBe('تدرّب على الشكر');
    expect(compiled.appliesTo).toEqual(['outline', 'story']);
    expect(compiled.ageBands).toHaveLength(4);
    expect(compiled.languages).toEqual(['en', 'ar']);
    expect(compileLocalCustomSkill('x'.repeat(1200)).instruction.length).toBeLessThanOrEqual(
      MAX_CUSTOM_SKILL_INSTRUCTION_CHARS,
    );
  });

  it('accepts structured cloud output, legacy string payloads, and junk without any casting', () => {
    const structured = normalizeCompiledSkill(
      {
        title: 'Kindness',
        appliesTo: ['story', 'cover', 'bogus'],
        ageBands: ['early', 'bogus'],
        languages: ['ar'],
        instruction: 'Help one animal per page.',
        safetyWarning: 'Keep it gentle.',
      },
      'raw text',
    );
    expect(structured.title).toBe('Kindness');
    expect(structured.appliesTo).toEqual(['story', 'cover']);
    expect(structured.ageBands).toEqual(['early']);
    expect(structured.languages).toEqual(['ar']);
    expect(structured.safetyWarning).toBe('Keep it gentle.');

    const legacy = normalizeCompiledSkill('# Compiled skill\n\nKeep every page warm.', 'raw text');
    expect(legacy.instruction).toBe('Compiled skill Keep every page warm.');
    expect(legacy.instruction).not.toContain('#');

    const junk = normalizeCompiledSkill(null, 'Fallback plain text.');
    expect(junk.instruction).toBe('Fallback plain text.');
    expect(junk.title).toBe('Fallback plain text');
  });
});

describe('BookGenerator classroom metadata', () => {
  let root = '';
  let library: LibraryStore;
  let generator: BookGenerator;
  let profileId = '';

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'bushi-gen-classroom-'));
    const config = new ConfigStore(root);
    const profiles = new ProfileStore(root);
    library = new LibraryStore(root);
    profileId = profiles.create({ name: 'Layla', age: 7, avatar: '🦊' }).id;
    generator = new BookGenerator({
      config,
      skills: () => shippedSkills,
      customSkills: () => [customSkill('c1'), customSkill('c2'), customSkill('c3'), customSkill('c4')],
      verifiedReferences: () => REFERENCES,
      library,
      profiles,
      state: new StateStore(root),
      diagnostics: new DiagnosticsStore(root, config),
      emit: () => {},
    });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 120));

  it('stamps isClassroom, story toggles and a capped skill selection onto the new book', async () => {
    const { bookId } = generator.start(
      request({
        profileId,
        language: 'ar',
        isClassroom: true,
        includeAdhkar: true,
        includeHadith: true,
        tashkeelLevel: 'full',
        customSkillIds: ['c1', 'c2', 'c3', 'c4'],
      }),
    );
    const book = library.get(bookId)!;
    expect(book.isClassroom).toBe(true);
    expect(book.includeAdhkar).toBe(true);
    expect(book.includeHadith).toBe(true);
    expect(book.tashkeelLevel).toBe('full');
    expect(book.customSkillIds).toEqual(['c1', 'c2', 'c3']);
    await settle();
    expect(library.get(bookId)!.isClassroom).toBe(true);
    expect(library.get(bookId)!.customSkillIds).toEqual(['c1', 'c2', 'c3']);
  });

  it('leaves family books unmarked when the toggles are off', async () => {
    const { bookId } = generator.start(request({ profileId }));
    const book = library.get(bookId)!;
    expect(book.isClassroom).toBeUndefined();
    expect(book.includeAdhkar).toBeUndefined();
    expect(book.customSkillIds).toBeUndefined();
    await settle();
  });
});