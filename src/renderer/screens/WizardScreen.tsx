import { useState } from 'react';
import { VoiceInput } from '../components/VoiceInput';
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
  const [ideaIndex, setIdeaIndex] = useState(0);

  const surprise = () => {
    setIdea(IDEAS[ideaIndex % IDEAS.length]);
    setIdeaIndex((value) => value + 1);
  };

  const limitReached = usage?.remaining !== null && usage?.remaining !== undefined && usage.remaining <= 0;
  const usingGemini = config?.api.storyProvider === 'gemini';
  const hasStoryKey = usingGemini ? Boolean(config?.api.hasGeminiApiKey) : Boolean(config?.api.hasApiKey);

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
    <div className="fade-in mx-auto max-w-2xl space-y-4">
      {!hasStoryKey ? (
        <div className="rounded-2xl border-2 border-ink bg-gold px-4 py-3 text-sm font-bold text-ink">
          {usingGemini
            ? 'Dad hasn’t added the Google Gemini API key yet. Ask Dad to open Settings (PIN) → API & Endpoints.'
            : 'Dad hasn’t added the Alibaba API key yet. Ask Dad to open Settings (PIN) → API & Endpoints.'}
        </div>
      ) : null}
      {limitReached ? (
        <div className="rounded-2xl border-2 border-ink bg-[#FFE4E6] px-4 py-3 text-sm font-bold text-[#BE123C]">
          Today’s book limit is reached. Dad can raise it in Settings → Limits.
        </div>
      ) : null}

      <div className="card space-y-5 p-6">
        <div className="flex items-center gap-4">
          <img
            src="./icon.png"
            alt="Bushi"
            className="h-14 w-14 rounded-2xl border-2 border-ink shadow-[0_3px_0_#2D1B4E]"
          />
          <div>
            <h1 className="text-2xl font-extrabold text-ink">Let’s make a book!</h1>
            <p className="text-sm text-ink-muted">Bushi picks the best models automatically — you just choose the story.</p>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-bold text-ink">Book title <span className="font-medium text-ink-muted">(optional)</span></label>
          <input
            className="field text-lg"
            placeholder="Leave blank and let Bushi dream up a title"
            value={title}
            maxLength={90}
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
          />
          <p className="mt-1 text-xs text-ink-muted">Bushi can invent a title for you, too.</p>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label className="text-sm font-bold text-ink">
              Story idea <span className="font-medium text-ink-muted">(optional)</span>
            </label>
            <button type="button" className="chip chip-gold cursor-pointer" onClick={surprise}>
              ✨ Surprise me
            </button>
          </div>
          <p className="mb-2 text-sm text-ink-muted">Tell Bushi what you would like to happen in your story.</p>
          <VoiceInput
            language={language}
            disabled={!hasStoryKey}
            onTranscript={(transcript) => setIdea((current) => ((current.trim() ? current.trim() + ' ' : '') + transcript).slice(0, 400))}
          />
          <textarea
            className="field mt-3 min-h-24 resize-y"
            placeholder="Talk to Bushi or type your idea here. You can mix both!"
            value={idea}
            maxLength={400}
            onChange={(event) => setIdea(event.target.value)}
          />
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">
            Ask a grown-up before using the microphone. Your recording is sent to {usingGemini ? 'Google Gemini' : 'Alibaba Cloud'} for transcription and is not saved by Bushi. You can edit the words before creating your book.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label className="mb-2 block text-sm font-bold text-ink">Format</label>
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
                  className={`tile p-3 text-center ${format === option.value ? 'tile-selected' : ''}`}
                >
                  <span className="block text-2xl">{option.emoji}</span>
                  <span className="mt-1 block text-xs font-extrabold">{option.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-2 block text-sm font-bold text-ink">Language</label>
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
                  className={`tile p-3 text-center ${language === option.value ? 'tile-selected' : ''}`}
                >
                  <span className="block text-lg font-extrabold">{option.label}</span>
                  <span className="mt-0.5 block text-[11px] font-semibold text-ink-muted">{option.hint}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-bold text-ink">Genre</label>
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
            <label className="mb-1.5 block text-sm font-bold text-ink">
              Pages <span className="text-purple-dark">{pageCount}</span>
            </label>
            <input
              type="range"
              min={MIN_PAGES}
              max={maxPages}
              value={pageCount}
              className="w-full accent-[#8B5CF6]"
              onChange={(event) => setPageCount(Number(event.target.value))}
            />
            <div className="mt-1 flex justify-between text-xs font-semibold text-ink-muted">
              <span>{MIN_PAGES}</span>
              <span>{maxPages} max</span>
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-bold text-ink">
              Reader age <span className="text-purple-dark">{age}</span>
            </label>
            <input
              type="range"
              min={1}
              max={12}
              value={age}
              className="w-full accent-[#8B5CF6]"
              onChange={(event) => setAge(Number(event.target.value))}
            />
            <div className="mt-1 flex justify-between text-xs font-semibold text-ink-muted">
              <span>1</span>
              <span>12</span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t-2 border-subtle pt-4">
          <p className="text-sm text-ink-muted">
            Written by <span className="font-extrabold text-ink">{activeProfile?.name ?? '—'}</span>
          </p>
          <div className="flex gap-2">
            <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>
              Back
            </button>
            <button className="btn btn-gold" disabled={busy || limitReached} onClick={() => void start()}>
              {busy ? 'Starting…' : '✨ Create my book'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}