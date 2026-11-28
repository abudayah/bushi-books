import { useState } from 'react';
import { AVATARS } from '../../shared/types';
import { MAX_AGE, MIN_AGE } from '../../shared/limits';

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
        <label className="mb-1.5 block text-sm font-semibold text-lav-soft">What is your name?</label>
        <input
          className="field text-lg"
          value={name}
          maxLength={40}
          autoFocus
          placeholder="Layla"
          onChange={(event) => setName(event.target.value)}
        />
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-semibold text-lav-soft">
          How old are you? <span className="text-gold">{age}</span>
        </label>
        <input
          type="range"
          min={MIN_AGE}
          max={MAX_AGE}
          value={age}
          className="w-full accent-[#A855F7]"
          onChange={(event) => setAge(Number(event.target.value))}
        />
        <div className="mt-1 flex justify-between text-xs text-lav-soft/60">
          <span>{MIN_AGE}</span>
          <span>{MAX_AGE}</span>
        </div>
      </div>

      <div>
        <label className="mb-2 block text-sm font-semibold text-lav-soft">Pick your buddy</label>
        <div className="grid grid-cols-6 gap-2">
          {AVATARS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setAvatar(option)}
              className={`rounded-2xl border py-2 text-2xl transition ${
                avatar === option
                  ? 'border-gold bg-gold/20 glow-gold'
                  : 'border-lav/25 bg-ink/60 hover:border-lav/60'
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