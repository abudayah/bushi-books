import { useEffect, useRef } from 'react';
import { ArrowLeft, BookOpen, Sparkles } from 'lucide-react';
import { formatErrorForUser } from '../../shared/errors';
import type { DebugLogEntry, GenerationPhase, GenerationProgress, RouteTask } from '../../shared/types';
import { useI18n, type TranslationKey } from '../i18n';
import { imageUrl } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  progress: GenerationProgress;
  onCancel: () => void;
  onOpen: (bookId: string) => void;
  onBack: () => void;
  onDismiss: () => void;
  onRetry: (bookId: string) => void;
}

export function ProgressScreen({ progress, onCancel, onOpen, onBack, onDismiss, onRetry }: Props) {
  const { capabilities } = useApp();
  const { t } = useI18n();
  const finished = progress.phase === 'done' || progress.phase === 'cancelled' || progress.phase === 'error';
  const book = progress.book;
  const cover = book ? imageUrl(book.id, book.cover) : null;
  const lastPage = book?.pages.filter((page) => page.image.file).slice(-1)[0];
  const preview = book && lastPage ? imageUrl(book.id, lastPage.image) : cover;
  const displayMessage =
    progress.phase === 'error'
      ? formatErrorForUser(progress.message, {
          developerMode: capabilities.developerModeEnabled,
          translate: t,
          errorCode: progress.errorCode ?? null,
        })
      : progress.message;

  return (
    <div className="fade-in mx-auto flex max-w-3xl flex-col items-center gap-6 py-6 text-center">
      <div className="relative">
        <img
          src="./icon.png"
          alt="Bushi"
          className={`h-28 w-28 rounded-3xl border-2 border-ink shadow-ink-md ${finished ? '' : 'bounce-soft'}`}
        />
        {!finished ? (
          <span className="sparkle-float absolute -end-3 -top-3 text-gold-dark">
            <Sparkles className="h-7 w-7" aria-hidden="true" />
          </span>
        ) : null}
      </div>

      <div>
        <h1 className="text-2xl font-extrabold text-ink">
          {t(`progress.phase.${progress.phase}` as TranslationKey)}
        </h1>
        <p className="mt-2 min-h-6 max-w-xl text-sm font-semibold text-ink-muted">{displayMessage}</p>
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
            {book ? t('progress.pagesCount', { done: book.pages.length, total: book.pageCount }) : ''}
          </span>
        </div>
      </div>

      {preview ? (
        <div className="card overflow-hidden p-3">
          <img
            src={preview}
            alt={t('progress.latestArtAlt')}
            className="mx-auto max-h-60 max-w-full rounded-xl border-2 border-ink bg-cream object-contain"
          />
          <p className="mt-2 text-xs font-semibold text-ink-muted">{t('progress.freshArt')}</p>
        </div>
      ) : null}

      {capabilities.developerModeEnabled && book && book.warnings.length > 0 ? (
        <details className="w-full max-w-xl rounded-2xl border-2 border-ink bg-cream px-4 py-3 text-start">
          <summary className="cursor-pointer text-sm font-bold text-ink">
            {t('progress.notesFromBushi', { count: book.warnings.length })}
          </summary>
          <ul className="mt-2 space-y-1 text-xs text-ink-muted">
            {book.warnings.slice(-8).map((warning, index) => (
              <li key={index}>• {warning}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {book && (progress.phase === 'error' || progress.phase === 'cancelled') ? (
        <p className="w-full max-w-xl text-center text-xs font-semibold text-ink-muted">
          {t('progress.retryHint')}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-center gap-3">
        {finished ? (
          <>
            <button className="btn btn-ghost" onClick={onDismiss}>
              {t('progress.backToShelf')}
            </button>
            {book && (progress.phase === 'error' || progress.phase === 'cancelled') ? (
              <button className="btn btn-primary" onClick={() => onRetry(book.id)}>
                {t('progress.retry')}
              </button>
            ) : null}
            {book && book.pages.length > 0 ? (
              <button className="btn btn-gold flex items-center gap-2" onClick={() => onOpen(book.id)}>
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                {t('progress.readBook')}
              </button>
            ) : null}
          </>
        ) : (
          <>
            {progress.firstSpreadReady && book ? (
              <button className="btn btn-gold flex items-center gap-2" onClick={() => onOpen(book.id)}>
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                {t('progress.startReadingNow')}
              </button>
            ) : null}
            <button className="btn btn-ghost flex items-center gap-2" onClick={onBack}>
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              {t('progress.backToShelf')}
            </button>
            <button className="btn btn-danger" onClick={onCancel}>
              {t('progress.stopKeep')}
            </button>
          </>
        )}
      </div>

      {capabilities.developerModeEnabled ? <DebugPanel progress={progress} /> : null}
    </div>
  );
}

const MODEL_TASKS: { task: RouteTask; labelKey: TranslationKey; phase: GenerationPhase }[] = [
  { task: 'outline', labelKey: 'runtime.task.outline', phase: 'outline' },
  { task: 'story', labelKey: 'runtime.task.story', phase: 'story' },
  { task: 'cover', labelKey: 'runtime.task.cover', phase: 'cover' },
  { task: 'page', labelKey: 'runtime.task.page', phase: 'page' },
];

const STATUS_STYLE: Record<DebugLogEntry['status'], string> = {
  start: 'bg-[var(--warn-bg)] text-[var(--warn-text)] border-[var(--warn-text)]/40',
  ok: 'bg-[var(--good-bg)] text-[var(--good-text)] border-[var(--good-text)]/40',
  fallback: 'bg-subtle text-ink border-ink/25',
  error: 'bg-[var(--danger-bg)] text-[var(--danger-text)] border-[var(--danger-text)]/40',
};

function logTime(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : date.toTimeString().slice(0, 8);
}

/** Plain, non-cartoon utility log box for Dad Debug Mode. */
function DebugPanel({ progress }: { progress: GenerationProgress }) {
  const { notify } = useApp();
  const { t } = useI18n();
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
      .then(() => notify(t('progress.logCopied'), 'good'))
      .catch(() => notify(t('progress.logCopyFailed'), 'bad'));
  };

  return (
    <div className="w-full rounded-lg border border-ink/25 bg-subtle p-3 text-start font-sans text-ink">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/20 pb-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{t('progress.debugOutput')}</span>
        <button
          className="rounded border border-ink/25 bg-surface px-2.5 py-0.5 text-xs font-medium text-ink-muted hover:bg-subtle disabled:opacity-40"
          onClick={copyLog}
          disabled={entries.length === 0}
        >
          {t('progress.copyLog')}
        </button>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px]">
        {MODEL_TASKS.map(({ task, labelKey, phase }) => {
          const running = !finished && progress.phase === phase;
          const model = running ? (progress.activeModel ?? book?.modelsUsed[task] ?? null) : (book?.modelsUsed[task] ?? null);
          return (
            <span
              key={task}
              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 ${
                running
                  ? 'border-[var(--warn-text)]/40 bg-[var(--warn-bg)] text-[var(--warn-text)]'
                  : model
                    ? 'border-[var(--good-text)]/40 bg-[var(--good-bg)] text-[var(--good-text)]'
                    : 'border-ink/20 bg-surface text-ink-muted'
              }`}
            >
              <span className="font-semibold">{t(labelKey)}:</span>
              <span>{running ? (model ?? t('progress.starting')) : (model ?? '—')}</span>
            </span>
          );
        })}
      </div>

      {progress.usage &&
      (progress.usage.inputTokens > 0 || progress.usage.outputTokens > 0 || progress.usage.imageCount > 0) ? (
        <div className="mt-2 flex flex-wrap gap-2 font-mono text-[11px] text-ink-muted">
          <span className="rounded border border-ink/20 bg-surface px-2 py-0.5">
            {t('usage.in', { count: progress.usage.inputTokens.toLocaleString() })}
          </span>
          <span className="rounded border border-ink/20 bg-surface px-2 py-0.5">
            {t('usage.out', { count: progress.usage.outputTokens.toLocaleString() })}
          </span>
          {progress.usage.cachedTokens > 0 ? (
            <span className="rounded border border-[var(--good-text)]/40 bg-[var(--good-bg)] px-2 py-0.5 text-[var(--good-text)]">
              {t('usage.cached', { count: progress.usage.cachedTokens.toLocaleString() })}
            </span>
          ) : null}
          {progress.usage.thinkingTokens ? (
            <span className="rounded border border-ink/20 bg-surface px-2 py-0.5">
              {t('usage.thinking', { count: progress.usage.thinkingTokens.toLocaleString() })}
            </span>
          ) : null}
          <span className="rounded border border-ink/20 bg-surface px-2 py-0.5">
            {t('usage.images', { count: progress.usage.imageCount })}
          </span>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        dir="ltr"
        className="mt-2 max-h-72 space-y-1.5 overflow-y-auto rounded border border-ink/20 bg-surface p-2.5 text-left font-mono text-[11px] text-ink"
      >
        {entries.length === 0 ? (
          <p className="text-ink-muted">{t('progress.waitingDebug')}</p>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="border-b border-ink/15 pb-1.5 last:border-b-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-ink-muted">{logTime(entry.at)}</span>
                <span className="rounded border border-ink/20 bg-subtle px-1.5 py-0.5 text-[10px] text-ink-muted">
                  {entry.phase}
                </span>
                <span className={`rounded border px-1.5 py-0.5 text-[10px] ${STATUS_STYLE[entry.status]}`}>
                  {entry.status}
                </span>
                {entry.model ? (
                  <span className="rounded border border-ink/20 bg-subtle px-1.5 py-0.5 text-[10px] text-ink-muted">
                    {entry.model}
                  </span>
                ) : null}
                {entry.durationMs !== undefined ? <span className="text-ink-muted">{entry.durationMs}ms</span> : null}
                <span className="font-semibold text-ink">{entry.title}</span>
              </div>
              {entry.detail ? (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[10px] text-ink-muted">{t('progress.detail')}</summary>
                  <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-subtle p-1.5 text-[10px] leading-relaxed text-ink-muted">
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
