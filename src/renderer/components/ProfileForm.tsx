import { useState } from 'react';
import { MAX_AGE, MIN_AGE } from '../../shared/limits';
import { AVATARS } from '../../shared/types';
import { useI18n } from '../i18n';
import { formatNumber } from '../lib/api';
import { AvatarIcon } from './AvatarIcon';

const MAX_READER_NAME = 30;

export interface ProfileDraft {
  name: string;
  age: number;
  avatar: string;
}

interface Props {
  initial?: ProfileDraft;
  submitLabel: string;
  busy?: boolean;
  onSubmit: (draft: ProfileDraft) => void;
}

export function ProfileForm({ initial, submitLabel, busy, onSubmit }: Props) {
  const { t, lang } = useI18n();
  const [name, setName] = useState(initial?.name ?? '');
  const [age, setAge] = useState(initial?.age ?? 7);
  const [avatar, setAvatar] = useState(initial?.avatar ?? AVATARS[0]);
  const trimmedName = name.trim().slice(0, MAX_READER_NAME);
  const canSubmit = !busy && trimmedName.length > 0;

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!trimmedName) return;
        onSubmit({ name: trimmedName, age, avatar });
      }}
    >
      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label className="block text-sm font-bold text-ink">{t('profile.nameQuestion')}</label>
          <span className="text-[11px] font-semibold text-ink-muted">
            {t('profile.nameLimit', {
              count: formatNumber(trimmedName.length, lang),
              max: formatNumber(MAX_READER_NAME, lang),
            })}
          </span>
        </div>
        <input
          className="field text-lg"
          value={name}
          maxLength={MAX_READER_NAME}
          autoFocus
          placeholder={t('profile.namePlaceholder')}
          onChange={(event) => setName(event.target.value.slice(0, MAX_READER_NAME))}
        />
      </div>

      <div>
        <label className="mb-2 block text-sm font-bold text-ink">{t('profile.ageQuestion')}</label>
        <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-ink bg-subtle px-3 py-2">
          <button
            type="button"
            className="btn btn-ghost h-11 w-12 px-0 text-xl font-extrabold"
            aria-label={t('profile.ageDecrease')}
            disabled={age <= MIN_AGE}
            onClick={() => setAge((current) => Math.max(MIN_AGE, current - 1))}
          >
            −
          </button>
          <span className="min-w-12 text-center text-2xl font-extrabold text-purple-dark tabular-nums">
            {formatNumber(age, lang)}
          </span>
          <button
            type="button"
            className="btn btn-ghost h-11 w-12 px-0 text-xl font-extrabold"
            aria-label={t('profile.ageIncrease')}
            disabled={age >= MAX_AGE}
            onClick={() => setAge((current) => Math.min(MAX_AGE, current + 1))}
          >
            +
          </button>
        </div>
      </div>

      <div>
        <label className="mb-2 block text-sm font-bold text-ink">{t('profile.pickBuddy')}</label>
        <div className="grid grid-cols-6 gap-2">
          {AVATARS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={avatar === option}
              onClick={() => setAvatar(option)}
              className={`rounded-2xl border-2 border-ink py-2 transition ${
                avatar === option ? 'bg-gold shadow-ink-sm' : 'bg-subtle hover:bg-surface'
              }`}
            >
              <AvatarIcon avatar={option} className="mx-auto h-7 w-7 text-ink" />
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <button className="btn btn-gold w-full text-base" disabled={!canSubmit} type="submit">
          {submitLabel}
        </button>
        {!trimmedName ? (
          <p className="text-center text-xs font-semibold text-ink-muted">{t('profile.nameHint')}</p>
        ) : null}
      </div>
    </form>
  );
}
