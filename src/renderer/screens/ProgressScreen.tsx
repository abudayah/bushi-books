import { useEffect, useRef } from 'react';
import type { DebugLogEntry, GenerationPhase, GenerationProgress, RouteTask } from '../../shared/types';
import { imageUrl } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  progress: GenerationProgress;
  onCancel: () => void;
  onOpen: (bookId: string) => void;
  onBack: () => void;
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

export function ProgressScreen({ progress, onCancel, onOpen, onBack, onDismiss }: Props) {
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
          <>
            <button className="btn btn-ghost" onClick={onBack}>
              ← Back to bookshelf
            </button>
            <button className="btn btn-danger" onClick={onCancel}>
              Stop (keep what’s made)
            </button>
          </>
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
  start: 'bg-amber-100 text-amber-900 border-amber-300',
  ok: 'bg-emerald-100 text-emerald-900 border-emerald-300',
  fallback: 'bg-sky-100 text-sky-900 border-sky-300',
  error: 'bg-rose-100 text-rose-900 border-rose-300',
};

function logTime(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : date.toTimeString().slice(0, 8);
}

/** Plain, non-cartoon utility log box for Dad Debug Mode. */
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
    <div className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 text-left font-sans text-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Debug Output</span>
        <button
          className="rounded border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          onClick={copyLog}
          disabled={entries.length === 0}
        >
          Copy log
        </button>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-mono">
        {MODEL_TASKS.map(({ task, label, phase }) => {
          const running = !finished && progress.phase === phase;
          const model = running ? (progress.activeModel ?? book?.modelsUsed[task] ?? null) : (book?.modelsUsed[task] ?? null);
          return (
            <span
              key={task}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 ${
                running
                  ? 'border-amber-400 bg-amber-50 text-amber-900'
                  : model
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                    : 'border-slate-200 bg-white text-slate-500'
              }`}
            >
              <span className="font-semibold">{label}:</span>
              <span>{running ? (model ?? 'starting…') : (model ?? '—')}</span>
            </span>
          );
        })}
      </div>

      {progress.usage &&
      (progress.usage.inputTokens > 0 || progress.usage.outputTokens > 0 || progress.usage.imageCount > 0) ? (
        <div className="mt-2 flex flex-wrap gap-2 font-mono text-[11px] text-slate-700">
          <span className="rounded border border-slate-200 bg-white px-2 py-0.5">
            In: {progress.usage.inputTokens.toLocaleString()}
          </span>
          <span className="rounded border border-slate-200 bg-white px-2 py-0.5">
            Out: {progress.usage.outputTokens.toLocaleString()}
          </span>
          {progress.usage.cachedTokens > 0 ? (
            <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800">
              Cached: {progress.usage.cachedTokens.toLocaleString()}
            </span>
          ) : null}
          {progress.usage.thinkingTokens ? (
            <span className="rounded border border-slate-200 bg-white px-2 py-0.5">
              Thinking: {progress.usage.thinkingTokens.toLocaleString()}
            </span>
          ) : null}
          <span className="rounded border border-slate-200 bg-white px-2 py-0.5">
            Images: {progress.usage.imageCount}
          </span>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        className="mt-2 max-h-72 space-y-1.5 overflow-y-auto rounded border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-800"
      >
        {entries.length === 0 ? (
          <p className="text-slate-400">Waiting for debug events…</p>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="border-b border-slate-100 pb-1.5 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-400">{logTime(entry.at)}</span>
                <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
                  {entry.phase}
                </span>
                <span className={`rounded border px-1.5 py-0.5 text-[10px] ${STATUS_STYLE[entry.status]}`}>
                  {entry.status}
                </span>
                {entry.model ? (
                  <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-700">
                    {entry.model}
                  </span>
                ) : null}
                {entry.durationMs !== undefined ? <span className="text-slate-500">{entry.durationMs}ms</span> : null}
                <span className="font-semibold text-slate-800">{entry.title}</span>
              </div>
              {entry.detail ? (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[10px] text-slate-500">detail</summary>
                  <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-slate-50 p-1.5 text-[10px] leading-relaxed text-slate-700">
                    {entry.detail}
                  </pre>
                </details>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}