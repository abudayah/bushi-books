import { useState } from 'react';
import { MAX_AGE, MIN_AGE } from '../../shared/limits';
import { AVATARS } from '../../shared/types';
import { useI18n } from '../i18n';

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
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? '');
  const [age, setAge] = useState(initial?.age ?? 7);
  const [avatar, setAvatar] = useState(initial?.avatar ?? AVATARS[0]);

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        onSubmit({ name: name.trim(), age, avatar });
      }}
    >
      <div>
        <label className="mb-1.5 block text-sm font-bold text-ink">{t('profile.nameQuestion')}</label>
        <input
          className="field text-lg"
          value={name}
          maxLength={40}
          autoFocus
          placeholder={t('profile.namePlaceholder')}
          onChange={(event) => setName(event.target.value)}
        />
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-bold text-ink">
          {t('profile.ageQuestion')} <span className="text-purple-dark">{age}</span>
        </label>
        <input
          type="range"
          min={MIN_AGE}
          max={MAX_AGE}
          value={age}
          className="range-accent w-full"
          onChange={(event) => setAge(Number(event.target.value))}
        />
        <div className="mt-1 flex justify-between text-xs font-semibold text-ink-muted">
          <span>{MIN_AGE}</span>
          <span>{MAX_AGE}</span>
        </div>
      </div>

      <div>
        <label className="mb-2 block text-sm font-bold text-ink">{t('profile.pickBuddy')}</label>
        <div className="grid grid-cols-6 gap-2">
          {AVATARS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setAvatar(option)}
              className={`rounded-2xl border-2 border-ink py-2 text-2xl transition ${
                avatar === option ? 'bg-gold shadow-ink-sm' : 'bg-subtle hover:bg-surface'
              }`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <button className="btn btn-gold w-full text-base" disabled={busy || !name.trim()} type="submit">
        {submitLabel}
      </button>
    </form>
  );
}
