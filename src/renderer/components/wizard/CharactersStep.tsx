import { useState } from 'react';
import {
  Bot,
  Cat,
  Handshake,
  Home,
  PawPrint,
  Pencil,
  Plus,
  Sparkles,
  Star,
  Trash2,
  User,
  VenetianMask,
  Wand2,
  type LucideIcon,
} from 'lucide-react';
import { inventBushiCharacter } from '../../../shared/creative';
import {
  CHARACTER_ROLES,
  CHARACTER_TYPES,
  MAX_CHARACTERS,
  PERSONALITY_TRAITS,
  type BookLanguage,
  type CharacterRole,
  type CharacterType,
  type StoryCharacter,
} from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import { Modal } from '../Modal';
import { VoiceInput } from '../VoiceInput';

const ROLE_ICONS: Record<CharacterRole, LucideIcon> = {
  main: Star,
  friend: Handshake,
  family: Home,
  pet: PawPrint,
  villain: VenetianMask,
};

const TYPE_ICONS: Record<CharacterType, LucideIcon> = {
  human: User,
  animal: Cat,
  robot: Bot,
  fantasy: Wand2,
  custom: Sparkles,
};

interface DraftState {
  id: string | null;
  name: string;
  role: CharacterRole;
  type: CharacterType;
  customType: string;
  appearance: string;
  personality: string[];
}

function emptyDraft(defaultRole: CharacterRole): DraftState {
  return {
    id: null,
    name: '',
    role: defaultRole,
    type: 'human',
    customType: '',
    appearance: '',
    personality: [],
  };
}

interface Props {
  characters: StoryCharacter[];
  storyLanguage: BookLanguage;
  hasApiKey: boolean;
  onChange: (characters: StoryCharacter[]) => void;
}

export function CharactersStep({ characters, storyLanguage, hasApiKey, onChange }: Props) {
  const { t } = useI18n();
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<DraftState>(() => emptyDraft('main'));
  const [inventSeed, setInventSeed] = useState(0);

  const canAddMore = characters.length < MAX_CHARACTERS;

  const openNew = () => {
    const defaultRole: CharacterRole = characters.some((c) => c.role === 'main') ? 'friend' : 'main';
    setDraft(emptyDraft(defaultRole));
    setEditorOpen(true);
  };

  const openEdit = (character: StoryCharacter) => {
    setDraft({
      id: character.id,
      name: character.name,
      role: character.role,
      type: character.type,
      customType: character.customType ?? '',
      appearance: character.appearance,
      personality: [...character.personality],
    });
    setEditorOpen(true);
  };

  const remove = (id: string) => {
    onChange(characters.filter((c) => c.id !== id));
  };

  const invent = () => {
    if (!canAddMore) return;
    const invented = inventBushiCharacter(
      storyLanguage,
      characters.map((c) => c.name),
      inventSeed,
    );
    setInventSeed((n) => n + 1);
    onChange([...characters, invented]);
  };

  const toggleTrait = (trait: string) => {
    setDraft((current) => {
      const exists = current.personality.includes(trait);
      if (exists) return { ...current, personality: current.personality.filter((item) => item !== trait) };
      if (current.personality.length >= 4) return current;
      return { ...current, personality: [...current.personality, trait] };
    });
  };

  const saveDraft = () => {
    const cleanName = draft.name.trim().slice(0, 50);
    if (!cleanName) return;
    const nextChar: StoryCharacter = {
      id: draft.id ?? `char_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      role: draft.role,
      type: draft.type,
      ...(draft.type === 'custom' && draft.customType.trim()
        ? { customType: draft.customType.trim().slice(0, 40) }
        : {}),
      appearance: draft.appearance.trim().slice(0, 240),
      personality: draft.personality,
    };
    if (draft.id) {
      onChange(characters.map((c) => (c.id === draft.id ? nextChar : c)));
    } else if (canAddMore) {
      onChange([...characters, nextChar]);
    }
    setEditorOpen(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-ink">{t('wizard.chars.heading')}</h2>
          <p className="mt-0.5 text-sm text-ink-muted">{t('wizard.chars.subtitle')}</p>
        </div>
        <span className="chip">{t('wizard.chars.count', { count: characters.length, max: MAX_CHARACTERS })}</span>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn btn-primary flex items-center gap-2" disabled={!canAddMore} onClick={openNew}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('wizard.chars.addButton')}
        </button>
        <button type="button" className="btn btn-gold flex items-center gap-2" disabled={!canAddMore} onClick={invent}>
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {t('wizard.chars.inventButton')}
        </button>
      </div>

      {!canAddMore ? (
        <p className="text-xs font-semibold text-ink-muted">{t('wizard.chars.maxReached')}</p>
      ) : null}

      {characters.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-ink/35 bg-subtle/60 px-6 py-8 text-center">
          <p className="flex items-center justify-center gap-3 text-purple-dark" aria-hidden="true">
            <Star className="h-7 w-7" />
            <Cat className="h-7 w-7" />
            <Bot className="h-7 w-7" />
            <Wand2 className="h-7 w-7" />
          </p>
          <p className="mt-2 text-base font-extrabold text-ink">{t('wizard.chars.emptyTitle')}</p>
          <p className="mt-1 text-sm text-ink-muted">{t('wizard.chars.emptyBody')}</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {characters.map((character) => {
            const TypeIcon = TYPE_ICONS[character.type];
            const RoleIcon = ROLE_ICONS[character.role];
            return (
            <div
              key={character.id}
              className="flex flex-col justify-between gap-3 rounded-2xl border-2 border-ink bg-surface p-4 shadow-ink-sm"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border-2 border-ink bg-subtle">
                      <TypeIcon className="h-6 w-6 text-purple-dark" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-extrabold text-ink">{character.name}</h3>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        <span className="chip chip-gold inline-flex items-center gap-1 text-[10px]">
                          <RoleIcon className="h-3 w-3" aria-hidden="true" />
                          {t(`wizard.chars.role.${character.role}` as TranslationKey)}
                        </span>
                        <span className="chip text-[10px]">
                          {character.type === 'custom' && character.customType
                            ? character.customType
                            : t(`wizard.chars.type.${character.type}` as TranslationKey)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {character.appearance ? (
                  <p className="line-clamp-3 text-xs leading-relaxed text-ink-muted">{character.appearance}</p>
                ) : null}

                {character.personality.length > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {character.personality.map((trait) => (
                      <span key={trait} className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-bold text-ink">
                        {PERSONALITY_TRAITS.includes(trait as (typeof PERSONALITY_TRAITS)[number])
                          ? t(`wizard.chars.trait.${trait}` as TranslationKey)
                          : trait}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="flex justify-end gap-2 border-t border-subtle pt-2">
                <button
                  type="button"
                  className="btn btn-ghost flex items-center gap-1.5 px-3 py-1 text-xs"
                  onClick={() => openEdit(character)}
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('common.edit')}
                </button>
                <button
                  type="button"
                  className="btn btn-danger flex items-center gap-1.5 px-3 py-1 text-xs"
                  onClick={() => remove(character.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('common.remove')}
                </button>
              </div>
            </div>
            );
          })}
        </div>
      )}

      <Modal
        open={editorOpen}
        title={draft.id ? t('wizard.chars.editorEditTitle') : t('wizard.chars.editorNewTitle')}
        onClose={() => setEditorOpen(false)}
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-bold text-ink">{t('wizard.chars.nameLabel')}</label>
            <input
              className="field"
              dir={storyLanguage === 'ar' ? 'rtl' : 'ltr'}
              placeholder={t('wizard.chars.namePlaceholder')}
              value={draft.name}
              maxLength={50}
              autoFocus
              onChange={(event) => setDraft((c) => ({ ...c, name: event.target.value }))}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-bold text-ink">{t('wizard.chars.roleLabel')}</label>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {CHARACTER_ROLES.map((role) => {
                const RoleIcon = ROLE_ICONS[role];
                return (
                <button
                  key={role}
                  type="button"
                  onClick={() => setDraft((c) => ({ ...c, role }))}
                  className={`tile flex flex-col items-center gap-0.5 px-2 py-2 text-center ${
                    draft.role === role ? 'tile-selected' : ''
                  }`}
                >
                  <RoleIcon className="h-5 w-5 text-purple-dark" aria-hidden="true" />
                  <span className="text-[11px] font-extrabold">
                    {t(`wizard.chars.role.${role}` as TranslationKey)}
                  </span>
                </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-bold text-ink">{t('wizard.chars.typeLabel')}</label>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {CHARACTER_TYPES.map((type) => {
                const TypeIcon = TYPE_ICONS[type];
                return (
                <button
                  key={type}
                  type="button"
                  onClick={() => setDraft((c) => ({ ...c, type }))}
                  className={`tile flex flex-col items-center gap-0.5 px-2 py-2 text-center ${
                    draft.type === type ? 'tile-selected' : ''
                  }`}
                >
                  <TypeIcon className="h-5 w-5 text-purple-dark" aria-hidden="true" />
                  <span className="text-[11px] font-extrabold">
                    {t(`wizard.chars.type.${type}` as TranslationKey)}
                  </span>
                </button>
                );
              })}
            </div>
            {draft.type === 'custom' ? (
              <input
                className="field mt-2"
                dir={storyLanguage === 'ar' ? 'rtl' : 'ltr'}
                placeholder={t('wizard.chars.customTypePlaceholder')}
                value={draft.customType}
                maxLength={40}
                onChange={(event) => setDraft((c) => ({ ...c, customType: event.target.value }))}
              />
            ) : null}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="text-sm font-bold text-ink">
                {t('wizard.chars.appearanceLabel')}{' '}
                <span className="font-medium text-ink-muted">{t('common.optional')}</span>
              </label>
            </div>
            <VoiceInput
              language={storyLanguage}
              disabled={!hasApiKey}
              compact
              onTranscript={(transcript) =>
                setDraft((c) => ({
                  ...c,
                  appearance: ((c.appearance.trim() ? c.appearance.trim() + ' ' : '') + transcript).slice(0, 240),
                }))
              }
            />
            <textarea
              className="field mt-2 min-h-20 resize-y text-sm"
              dir={storyLanguage === 'ar' ? 'rtl' : 'ltr'}
              placeholder={t('wizard.chars.appearancePlaceholder')}
              value={draft.appearance}
              maxLength={240}
              onChange={(event) => setDraft((c) => ({ ...c, appearance: event.target.value }))}
            />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-bold text-ink">
              {t('wizard.chars.personalityLabel')}{' '}
              <span className="font-medium text-ink-muted">{t('common.optional')}</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {PERSONALITY_TRAITS.map((trait) => {
                const selected = draft.personality.includes(trait);
                return (
                  <button
                    key={trait}
                    type="button"
                    onClick={() => toggleTrait(trait)}
                    className={`chip cursor-pointer transition ${selected ? 'chip-gold shadow-ink-sm' : 'hover:bg-surface'}`}
                  >
                    {t(`wizard.chars.trait.${trait}` as TranslationKey)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn btn-ghost" onClick={() => setEditorOpen(false)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn-gold"
              disabled={!draft.name.trim()}
              onClick={saveDraft}
            >
              {t('wizard.chars.saveChar')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
