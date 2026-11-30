import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { normalizeCompiledSkill } from '../../shared/customSkills';
import {
  AGE_BANDS,
  CUSTOM_SKILL_STAGES,
  type AgeBand,
  type BookLanguage,
  type CompiledCustomSkill,
  type CustomSkill,
  type CustomSkillInput,
  type CustomSkillStage,
} from '../../shared/types';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';
import { Modal } from './Modal';

interface Props {
  open: boolean;
  skills: CustomSkill[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}

interface Draft {
  id: string;
  rawText: string;
  title: string;
  appliesTo: CustomSkillStage[];
  ageBands: AgeBand[];
  languages: BookLanguage[];
  instruction: string;
  enabled: boolean;
  safetyWarning?: string;
}

const STARTERS: { labelKey: TranslationKey; textKey: TranslationKey }[] = [
  { labelKey: 'skills.exampleGratitude.label', textKey: 'skills.exampleGratitude.text' },
  { labelKey: 'skills.exampleKindness.label', textKey: 'skills.exampleKindness.text' },
  { labelKey: 'skills.exampleLetter.label', textKey: 'skills.exampleLetter.text' },
];

const LANGUAGES: BookLanguage[] = ['ar', 'en'];

function toDraft(skill: CustomSkill): Draft {
  return {
    id: skill.id,
    rawText: skill.rawText,
    title: skill.title,
    appliesTo: [...skill.appliesTo],
    ageBands: [...skill.ageBands],
    languages: [...skill.languages],
    instruction: skill.instruction,
    enabled: skill.enabled,
    ...(skill.safetyWarning ? { safetyWarning: skill.safetyWarning } : {}),
  };
}

function toInput(skill: CustomSkill | Draft, enabled?: boolean): CustomSkillInput {
  return {
    id: skill.id,
    rawText: skill.rawText,
    title: skill.title,
    appliesTo: skill.appliesTo,
    ageBands: skill.ageBands,
    languages: skill.languages,
    instruction: skill.instruction,
    enabled: enabled ?? skill.enabled,
    ...(skill.safetyWarning ? { safetyWarning: skill.safetyWarning } : {}),
  };
}

/** Chips always keep at least one value so a skill can never apply to nothing. */
function toggleChip<T>(list: T[], value: T): T[] {
  if (!list.includes(value)) return [...list, value];
  return list.length > 1 ? list.filter((entry) => entry !== value) : list;
}

function ChipRow<T extends string>({
  label,
  values,
  selected,
  onToggle,
  labelFor,
}: {
  label: string;
  values: readonly T[];
  selected: T[];
  onToggle: (value: T) => void;
  labelFor: (value: T) => string;
}) {
  return (
    <div className="space-y-1">
      <span className="block text-xs font-extrabold text-ink">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {values.map((value) => {
          const active = selected.includes(value);
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              className={`chip ${active ? 'chip-gold' : ''}`}
              onClick={() => onToggle(value)}
            >
              {labelFor(value)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CustomSkillsModal({ open, skills, onClose, onChanged }: Props) {
  const { t } = useI18n();
  const { cloudStatus, workspaceMode, notify } = useApp();
  const [rawText, setRawText] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [editExpanded, setEditExpanded] = useState(false);
  const [showHelp, setShowHelp] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const cloudActive = cloudStatus?.activated === true;

  const logSkillEvent = (type: string, skill: CustomSkill): void => {
    void api
      .invoke('cloud:enqueueEvent', {
        type,
        ...(workspaceMode === 'teacher' || workspaceMode === 'family' ? { mode: workspaceMode } : {}),
        payload: {
          skillId: skill.id,
          rawText: skill.rawText,
          compiled: {
            title: skill.title,
            appliesTo: skill.appliesTo,
            ageBands: skill.ageBands,
            languages: skill.languages,
            instruction: skill.instruction,
          },
        },
      })
      .catch(() => undefined);
  };

  const compile = async (text: string): Promise<{ compiled: CompiledCustomSkill; fellBack: boolean }> => {
    if (cloudActive) {
      try {
        const result = await api.invoke('cloud:compileSkill', { rawText: text });
        return { compiled: normalizeCompiledSkill(result.compiled, text), fellBack: false };
      } catch {
        return { compiled: await api.invoke('customSkills:compileLocal', { rawText: text }), fellBack: true };
      }
    }
    return { compiled: await api.invoke('customSkills:compileLocal', { rawText: text }), fellBack: false };
  };

  const addSkill = async (): Promise<void> => {
    const text = rawText.trim();
    if (!text) {
      setError(t('skills.errorEmpty'));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { compiled, fellBack } = await compile(text);
      const saved = await api.invoke('customSkills:save', {
        skill: { rawText: text, ...compiled, enabled: true },
      });
      logSkillEvent('skill.create', saved);
      setRawText('');
      setDraft(toDraft(saved));
      await onChanged();
      notify(t('skills.createdToast'), 'good');
      if (fellBack) setNotice(t('skills.cloudFallback'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async (): Promise<void> => {
    if (!draft) return;
    if (!draft.rawText.trim()) {
      setError(t('skills.errorEmpty'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await api.invoke('customSkills:save', { skill: toInput(draft) });
      logSkillEvent('skill.update', saved);
      setDraft(null);
      await onChanged();
      notify(t('skills.updatedToast'), 'good');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const recompileDraft = async (): Promise<void> => {
    if (!draft) return;
    const text = draft.rawText.trim();
    if (!text) {
      setError(t('skills.errorEmpty'));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { compiled, fellBack } = await compile(text);
      setDraft({ ...draft, ...compiled });
      if (fellBack) setNotice(t('skills.cloudFallback'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = async (skill: CustomSkill): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const saved = await api.invoke('customSkills:save', { skill: toInput(skill, !skill.enabled) });
      logSkillEvent('skill.update', saved);
      if (draft?.id === skill.id) setDraft({ ...draft, enabled: saved.enabled });
      await onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const deleteSkill = async (skill: CustomSkill): Promise<void> => {
    if (confirmDeleteId !== skill.id) {
      setConfirmDeleteId(skill.id);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.invoke('customSkills:remove', { id: skill.id });
      logSkillEvent('skill.delete', skill);
      if (draft?.id === skill.id) setDraft(null);
      setConfirmDeleteId(null);
      await onChanged();
      notify(t('skills.deletedToast'), 'info');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t('skills.modalTitle')}
      subtitle={t('skills.modalSubtitle')}
      onClose={onClose}
      widthClass="max-w-3xl"
    >
      <div className="space-y-5">
        <p className="rounded-2xl border-2 border-ink bg-gold px-4 py-3 text-sm font-bold text-ink">
          {t('skills.privacyNote')}
        </p>

        <section className="rounded-2xl border-2 border-subtle bg-subtle/60 p-4">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 text-start"
            aria-expanded={showHelp}
            onClick={() => setShowHelp((value) => !value)}
          >
            <span className="text-sm font-extrabold text-ink">{t('skills.helpTitle')}</span>
            <span aria-hidden="true" className="text-ink-muted">
              {showHelp ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            </span>
          </button>
          {showHelp ? (
            <ol className="mt-2 list-decimal space-y-1 ps-5 text-xs font-semibold text-ink-muted">
              <li>{t('skills.helpGoal')}</li>
              <li>{t('skills.helpWhen')}</li>
              <li>{t('skills.helpExample')}</li>
              <li>{t('skills.helpShort')}</li>
            </ol>
          ) : null}
        </section>

        <section className="space-y-1.5">
          <span className="block text-xs font-extrabold text-ink">{t('skills.examplesLabel')}</span>
          <div className="flex flex-wrap gap-1.5">
            {STARTERS.map((starter) => (
              <button
                key={starter.labelKey}
                type="button"
                className="chip"
                onClick={() => {
                  setRawText(t(starter.textKey));
                  setError(null);
                }}
              >
                {t(starter.labelKey)}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <label className="block text-sm font-extrabold text-ink" htmlFor="custom-skill-input">
            {t('skills.inputLabel')}
          </label>
          <textarea
            id="custom-skill-input"
            className={`field resize-y ${expanded ? 'min-h-[320px]' : 'min-h-[160px]'}`}
            rows={6}
            value={rawText}
            placeholder={t('skills.inputPlaceholder')}
            onChange={(event) => setRawText(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn btn-ghost px-3 py-1 text-sm"
              aria-pressed={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? t('skills.collapse') : t('skills.expand')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !rawText.trim()}
              onClick={() => void addSkill()}
            >
              {busy ? t('skills.compiling') : t('skills.compile')}
            </button>
          </div>
        </section>

        {error ? (
          <p className="rounded-2xl border-2 border-ink bg-[#FFE4E6] px-4 py-2 text-sm font-bold text-[#BE123C]">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="rounded-2xl border-2 border-ink bg-gold px-4 py-2 text-sm font-bold text-ink">{notice}</p>
        ) : null}

        <section className="space-y-3">
          <h3 className="text-sm font-extrabold text-ink">{t('skills.savedHeading')}</h3>
          {skills.length === 0 ? <p className="text-sm text-ink-muted">{t('skills.empty')}</p> : null}
          {skills.map((skill) => {
            const editing = draft?.id === skill.id;
            return (
              <article key={skill.id} className="space-y-3 rounded-2xl border-2 border-ink bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-extrabold text-ink">{skill.title}</p>
                    <p className="text-xs font-semibold text-ink-muted">
                      {skill.appliesTo.map((stage) => t(`skills.stage.${stage}` as TranslationKey)).join(' · ')}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={`chip ${skill.enabled ? 'chip-gold' : ''}`}
                      aria-pressed={skill.enabled}
                      disabled={busy}
                      onClick={() => void toggleEnabled(skill)}
                    >
                      {t('skills.enabledLabel')}: {skill.enabled ? t('common.on') : t('common.offUpper')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost px-3 py-1 text-sm"
                      disabled={busy}
                      onClick={() => {
                        setDraft(editing ? null : toDraft(skill));
                        setConfirmDeleteId(null);
                      }}
                    >
                      {editing ? t('skills.cancelEdit') : t('skills.edit')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger px-3 py-1 text-sm"
                      disabled={busy}
                      onClick={() => void deleteSkill(skill)}
                    >
                      {confirmDeleteId === skill.id ? t('skills.deleteConfirm') : t('skills.delete')}
                    </button>
                  </div>
                </div>

                {editing && draft ? (
                  <div className="space-y-3 rounded-2xl border-2 border-subtle bg-subtle/50 p-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-extrabold text-ink" htmlFor={`skill-title-${skill.id}`}>
                        {t('skills.titleLabel')}
                      </label>
                      <input
                        id={`skill-title-${skill.id}`}
                        className="field"
                        value={draft.title}
                        maxLength={60}
                        onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-extrabold text-ink" htmlFor={`skill-text-${skill.id}`}>
                        {t('skills.inputLabel')}
                      </label>
                      <textarea
                        id={`skill-text-${skill.id}`}
                        className={`field resize-y ${editExpanded ? 'min-h-[320px]' : 'min-h-[160px]'}`}
                        rows={6}
                        value={draft.rawText}
                        onChange={(event) => setDraft({ ...draft, rawText: event.target.value })}
                      />
                      <button
                        type="button"
                        className="btn btn-ghost px-3 py-1 text-sm"
                        aria-pressed={editExpanded}
                        onClick={() => setEditExpanded((value) => !value)}
                      >
                        {editExpanded ? t('skills.collapse') : t('skills.expand')}
                      </button>
                    </div>

                    <ChipRow
                      label={t('skills.appliesToLabel')}
                      values={CUSTOM_SKILL_STAGES}
                      selected={draft.appliesTo}
                      onToggle={(value) => setDraft({ ...draft, appliesTo: toggleChip(draft.appliesTo, value) })}
                      labelFor={(value) => t(`skills.stage.${value}` as TranslationKey)}
                    />
                    <ChipRow
                      label={t('skills.ageBandsLabel')}
                      values={AGE_BANDS}
                      selected={draft.ageBands}
                      onToggle={(value) => setDraft({ ...draft, ageBands: toggleChip(draft.ageBands, value) })}
                      labelFor={(value) => t(`skills.band.${value}` as TranslationKey)}
                    />
                    <ChipRow
                      label={t('skills.languagesLabel')}
                      values={LANGUAGES}
                      selected={draft.languages}
                      onToggle={(value) => setDraft({ ...draft, languages: toggleChip(draft.languages, value) })}
                      labelFor={(value) => t(`skills.lang.${value}` as TranslationKey)}
                    />

                    <div className="space-y-1">
                      <span className="block text-xs font-extrabold text-ink">{t('skills.instructionLabel')}</span>
                      <p className="text-xs font-semibold text-ink-muted">{draft.instruction}</p>
                      {draft.safetyWarning ? (
                        <p className="text-xs font-bold text-[#BE123C]">
                          {t('skills.safetyWarning', { text: draft.safetyWarning })}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn btn-ghost px-3 py-1 text-sm"
                        disabled={busy || !draft.rawText.trim()}
                        onClick={() => void recompileDraft()}
                      >
                        {cloudActive ? t('skills.recompileCloud') : t('skills.recompileLocal')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary px-3 py-1 text-sm"
                        disabled={busy || !draft.rawText.trim()}
                        onClick={() => void saveDraft()}
                      >
                        {busy ? t('skills.saving') : t('skills.saveChanges')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost px-3 py-1 text-sm"
                        disabled={busy}
                        onClick={() => setDraft(null)}
                      >
                        {t('skills.cancelEdit')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs font-semibold text-ink-muted">{skill.instruction}</p>
                )}
              </article>
            );
          })}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-subtle pt-4">
          <p className="text-xs font-bold text-ink-muted">{t('skills.maxActiveHint')}</p>
          <button type="button" className="btn btn-gold" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </Modal>
  );
}