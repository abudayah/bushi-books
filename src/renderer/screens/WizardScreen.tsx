import { useState } from 'react';
import { HARD_MAX_PAGES, MIN_PAGES } from '../../shared/limits';
import { GENRES, GENRE_LABELS, type BookFormat, type BookLanguage, type Genre } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  onStarted: (jobId: string, bookId: string) => void;
  onCancel: () => void;
}

const IDEAS = [
  'A little fox who learns to share the last date at iftar.',
  'A glass telescope that shows the kindness people did today.',
  'The library cat who guards a door to a glowing garden.',
  'A young inventor in Baghdad who builds a flying water clock.',
];

export function WizardScreen({ onStarted, onCancel }: Props) {
  const { activeProfile, config, usage, notify, refreshUsage } = useApp();
  const maxPages = Math.min(HARD_MAX_PAGES, config?.limits.maxPages ?? HARD_MAX_PAGES);
  const [title, setTitle] = useState('');
  const [idea, setIdea] = useState('');
  const [format, setFormat] = useState<BookFormat>('chapter');
  const [genre, setGenre] = useState<Genre>('adventure');
  const [language, setLanguage] = useState<BookLanguage>('en');
  const [pageCount, setPageCount] = useState(Math.min(8, maxPages));
  const [age, setAge] = useState(activeProfile?.age ?? 7);
  const [busy, setBusy] = useState(false);

  const limitReached = usage?.remaining !== null && usage?.remaining !== undefined && usage.remaining <= 0;

  const start = async () => {
    if (!activeProfile) {
      notify('Pick a reader first.', 'bad');
      return;
    }
    setBusy(true);
    try {
      const result = await api.invoke('generate:start', {
        profileId: activeProfile.id,
        title,
        idea,
        format,
        genre,
        language,
        pageCount,
        age,
      });
      await refreshUsage();
      onStarted(result.jobId, result.bookId);
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fade-in mx-auto max-w-3xl space-y-6">
      <div className="flex items-center gap-4">
        <img src="./icon.png" alt="Bushi" className="pulse-glow h-16 w-16 rounded-2xl" />
        <div>
          <h1 className="text-2xl font-bold text-cream">Let’s make a book!</h1>
          <p className="text-sm text-lav-soft/80">
            Bushi picks the best models automatically — you just choose the story.
          </p>
        </div>
      </div>

      {!config?.api.hasApiKey ? (
        <div className="rounded-2xl border border-gold/40 bg-gold/10 px-4 py-3 text-sm text-gold">
          Dad hasn’t added the Alibaba API key yet. Ask Dad to open Settings (PIN) → API &amp; Endpoints.
        </div>
      ) : null}
      {limitReached ? (
        <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          Today’s book limit is reached. Dad can raise it in Settings → Limits.
        </div>
      ) : null}

      <div className="card space-y-5 p-6">
        <div>
          <label className="mb-1.5 block text-sm font-semibold text-lav-soft">Book title</label>
          <input
            className="field text-lg"
            placeholder="The Moon That Forgot to Sleep"
            value={title}
            maxLength={90}
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-semibold text-lav-soft">
            Story idea <span className="font-normal text-lav-soft/50">(optional)</span>
          </label>
          <textarea
            className="field min-h-20 resize-y"
            placeholder="One or two sentences — or leave it blank and let Bushi imagine it."
            value={idea}
            maxLength={400}
            onChange={(event) => setIdea(event.target.value)}
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {IDEAS.map((sample) => (
              <button
                key={sample}
                className="chip cursor-pointer hover:border-gold/60 hover:text-gold"
                onClick={() => setIdea(sample)}
                type="button"
              >
                {sample.slice(0, 34)}…
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="mb-2 block text-sm font-semibold text-lav-soft">Format</label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: 'chapter', label: 'Chapter Book', emoji: '📖' },
                  { value: 'graphic', label: 'Graphic Novel', emoji: '💬' },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setFormat(option.value)}
                  className={`rounded-2xl border p-3 text-center transition ${
                    format === option.value
                      ? 'border-gold bg-gold/15 text-gold'
                      : 'border-lav/25 bg-ink/60 text-lav-soft hover:border-lav/60'
                  }`}
                >
                  <span className="block text-2xl">{option.emoji}</span>
                  <span className="mt-1 block text-xs font-bold">{option.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-2 block text-sm font-semibold text-lav-soft">Language</label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: 'en', label: 'English', hint: 'Left → right' },
                  { value: 'ar', label: 'العربية', hint: 'Right → left' },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setLanguage(option.value)}
                  className={`rounded-2xl border p-3 text-center transition ${
                    language === option.value
                      ? 'border-gold bg-gold/15 text-gold'
                      : 'border-lav/25 bg-ink/60 text-lav-soft hover:border-lav/60'
                  }`}
                >
                  <span className="block text-lg font-bold">{option.label}</span>
                  <span className="mt-0.5 block text-[11px] opacity-70">{option.hint}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-semibold text-lav-soft">Genre</label>
          <select className="field" value={genre} onChange={(event) => setGenre(event.target.value as Genre)}>
            {GENRES.map((option) => (
              <option key={option} value={option}>
                {GENRE_LABELS[option]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-lav-soft">
              Pages <span className="text-gold">{pageCount}</span>
            </label>
            <input
              type="range"
              min={MIN_PAGES}
              max={maxPages}
              value={pageCount}
              className="w-full accent-[#A855F7]"
              onChange={(event) => setPageCount(Number(event.target.value))}
            />
            <div className="mt-1 flex justify-between text-xs text-lav-soft/60">
              <span>{MIN_PAGES}</span>
              <span>{maxPages} max</span>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-lav-soft">
              Reader age <span className="text-gold">{age}</span>
            </label>
            <input
              type="range"
              min={1}
              max={12}
              value={age}
              className="w-full accent-[#A855F7]"
              onChange={(event) => setAge(Number(event.target.value))}
            />
            <div className="mt-1 flex justify-between text-xs text-lav-soft/60">
              <span>1</span>
              <span>12</span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-lav/20 pt-4">
          <p className="text-sm text-lav-soft/70">
            Written by <span className="font-bold text-gold">{activeProfile?.name ?? '—'}</span>
          </p>
          <div className="flex gap-2">
            <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>
              Back
            </button>
            <button className="btn btn-gold" disabled={busy || !title.trim() || limitReached} onClick={() => void start()}>
              {busy ? 'Starting…' : '✨ Create my book'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}