import type { GenerationProgress } from '../../shared/types';
import { imageUrl } from '../lib/api';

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
    </div>
  );
}