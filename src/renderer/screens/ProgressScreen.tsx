import { useEffect, useRef } from 'react';
import type { DebugLogEntry, GenerationPhase, GenerationProgress, RouteTask } from '../../shared/types';
import { imageUrl } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  progress: GenerationProgress;
  onCancel: () => void;
  onOpen: (bookId: string) => void;
  onDismiss: () => void;
}

const PHASE_LABEL: Record<string, string> = {
  queued: 'Getting ready',
  outline: 'Imagining the story',
  story: 'Writing the pages',
  cover: 'Painting the cover',
  page: 'Illustrating',
  done: 'All done',
  cancelled: 'Stopped',
  error: 'Something went wrong',
};

export function ProgressScreen({ progress, onCancel, onOpen, onDismiss }: Props) {
  const { config } = useApp();
  const finished = progress.phase === 'done' || progress.phase === 'cancelled' || progress.phase === 'error';
  const book = progress.book;
  const cover = book ? imageUrl(book.id, book.cover) : null;
  const lastPage = book?.pages.filter((page) => page.image.file).slice(-1)[0];
  const preview = book && lastPage ? imageUrl(book.id, lastPage.image) : cover;

  return (
    <div className="fade-in mx-auto flex max-w-3xl flex-col items-center gap-6 py-6 text-center">
      <div className="relative">
        <img
          src="./icon.png"
          alt="Bushi"
          className={`h-28 w-28 rounded-3xl border-2 border-ink shadow-[0_4px_0_#2D1B4E] ${finished ? '' : 'bounce-soft'}`}
        />
        {!finished ? (
          <span className="sparkle-float absolute -right-3 -top-3 text-2xl">✨</span>
        ) : null}
      </div>

      <div>
        <h1 className="text-2xl font-extrabold text-ink">
          {progress.phase === 'done'
            ? 'Your book is ready!'
            : progress.phase === 'cancelled'
              ? 'Stopped — everything made so far is saved'
              : progress.phase === 'error'
                ? 'The magic hiccupped'
                : PHASE_LABEL[progress.phase]}
        </h1>
        <p className="mt-2 min-h-6 max-w-xl text-sm font-semibold text-ink-muted">{progress.message}</p>
      </div>

      <div className="w-full max-w-xl">
        <div className="h-3 w-full overflow-hidden rounded-full border-2 border-ink bg-subtle">
          <div
            className={`h-full rounded-full transition-all duration-500 ${finished && progress.phase === 'error' ? 'bg-coral' : 'bg-purple'}`}
            style={{ width: `${progress.percent}%` }}
          />
        </div>
        <div className="mt-2 flex justify-between text-xs font-semibold text-ink-muted">
          <span>{progress.percent}%</span>
          <span>
            {book ? `${book.pages.length}/${book.pageCount} pages` : ''}
          </span>
        </div>
      </div>

      {preview ? (
        <div className="card overflow-hidden p-3">
          <img src={preview} alt="Latest artwork" className="h-56 w-56 rounded-xl border-2 border-ink object-cover" />
          <p className="mt-2 text-xs font-semibold text-ink-muted">Fresh off the easel</p>
        </div>
      ) : null}

      {book && book.warnings.length > 0 ? (
        <details className="w-full max-w-xl rounded-2xl border-2 border-ink bg-cream px-4 py-3 text-left">
          <summary className="cursor-pointer text-sm font-bold text-ink">
            {book.warnings.length} note{book.warnings.length === 1 ? '' : 's'} from Bushi
          </summary>
          <ul className="mt-2 space-y-1 text-xs text-ink-muted">
            {book.warnings.slice(-8).map((warning, index) => (
              <li key={index}>• {warning}</li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="flex gap-3">
        {finished ? (
          <>
            <button className="btn btn-ghost" onClick={onDismiss}>
              Back to bookshelf
            </button>
            {book && book.pages.length > 0 ? (
              <button className="btn btn-gold" onClick={() => onOpen(book.id)}>
                📖 Read my book
              </button>
            ) : null}
          </>
        ) : (
          <button className="btn btn-danger" onClick={onCancel}>
            Stop (keep what’s made)
          </button>
        )}
      </div>

      {config?.debugMode ? <DebugPanel progress={progress} /> : null}
    </div>
  );
}

const MODEL_TASKS: { task: RouteTask; label: string; phase: GenerationPhase }[] = [
  { task: 'outline', label: 'Outline', phase: 'outline' },
  { task: 'story', label: 'Story', phase: 'story' },
  { task: 'cover', label: 'Cover', phase: 'cover' },
  { task: 'page', label: 'Pages', phase: 'page' },
];

const STATUS_STYLE: Record<DebugLogEntry['status'], string> = {
  start: 'bg-gold',
  ok: 'bg-mint/30',
  fallback: 'bg-sky/30',
  error: 'bg-coral/30',
};

function logTime(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : date.toTimeString().slice(0, 8);
}

function DebugPanel({ progress }: { progress: GenerationProgress }) {
  const { notify } = useApp();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const entries = progress.debugLog;
  const finished = progress.phase === 'done' || progress.phase === 'cancelled' || progress.phase === 'error';
  const book = progress.book;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries.length]);

  const copyLog = () => {
    const text = entries
      .map((entry) =>
        [
          `[${entry.at}] ${entry.phase} | ${entry.model ?? '—'} | ${entry.status}${entry.durationMs !== undefined ? ` | ${entry.durationMs}ms` : ''}${entry.transport ? ` | ${entry.transport}` : ''} | ${entry.title}`,
          entry.detail ? `    ${entry.detail.replace(/\n/g, '\n    ')}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .join('\n');
    void navigator.clipboard
      .writeText(text)
      .then(() => notify('Debug log copied.', 'good'))
      .catch(() => notify('Could not copy the log.', 'bad'));
  };

  return (
    <div className="w-full space-y-4 text-left">
      <div className="flex flex-wrap gap-2">
        {MODEL_TASKS.map(({ task, label, phase }) => {
          const running = !finished && progress.phase === phase;
          const model = running ? (progress.activeModel ?? book?.modelsUsed[task] ?? null) : (book?.modelsUsed[task] ?? null);
          return (
            <span
              key={task}
              className={`flex items-center gap-1.5 rounded-full border-2 border-ink px-3 py-1 text-xs font-bold text-ink ${
                running ? 'bg-gold' : model ? 'bg-mint/30' : 'bg-subtle'
              }`}
            >
              <span>{label}</span>
              <span className="font-mono font-semibold">
                {running ? (model ?? 'starting…') : (model ?? 'waiting')}
              </span>
              {running ? <span className="animate-pulse">●</span> : model ? <span>✓</span> : null}
            </span>
          );
        })}
      </div>

      <div className="card w-full p-4">
        <div className="flex items-center gap-2">
          <h3 className="flex-1 text-sm font-extrabold text-ink">🐞 Live Generation Debug</h3>
          <button className="btn btn-ghost px-3 py-1 text-xs" onClick={copyLog} disabled={entries.length === 0}>
            Copy log
          </button>
        </div>
        <div
          ref={scrollRef}
          className="mt-3 max-h-80 space-y-2 overflow-y-auto rounded-xl border-2 border-ink bg-subtle p-3 font-mono text-xs text-ink"
        >
          {entries.length === 0 ? (
            <p className="font-semibold text-ink-muted">Waiting for the first debug entry…</p>
          ) : (
            entries.map((entry) => (
              <div key={entry.id} className="rounded-lg border-2 border-ink bg-surface px-2.5 py-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-ink-muted">{logTime(entry.at)}</span>
                  <span className="chip">{entry.phase}</span>
                  <span className={`chip ${STATUS_STYLE[entry.status]}`}>{entry.status}</span>
                  {entry.model ? <span className="chip">{entry.model}</span> : null}
                  {entry.durationMs !== undefined ? (
                    <span className="font-bold text-ink-muted">{entry.durationMs}ms</span>
                  ) : null}
                  <span className="font-bold">{entry.title}</span>
                </div>
                {entry.detail ? (
                  <details className="mt-1">
                    <summary className="cursor-pointer font-semibold text-ink-muted">detail</summary>
                    <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-ink">
                      {entry.detail}
                    </pre>
                  </details>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}