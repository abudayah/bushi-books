import { useCallback, useEffect, useState } from 'react';
import { formatLabel } from '../../shared/limits';
import { GENRE_LABELS, type BookSummary } from '../../shared/types';
import { api, errorMessage, formatDate, summaryCoverUrl } from '../lib/api';
import { useApp } from '../state/AppContext';
import { BookCover } from '../components/BookCover';
import { Modal } from '../components/Modal';

interface Props {
  onOpen: (bookId: string) => void;
  onCreate: () => void;
}

export function LibraryScreen({ onOpen, onCreate }: Props) {
  const { activeProfile, activeProfileId, notify } = useApp();
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<BookSummary | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.invoke('library:list', {
        profileId: scope === 'mine' ? activeProfileId : null,
        search,
      });
      setBooks(list);
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setLoading(false);
    }
  }, [scope, activeProfileId, search, notify]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 160);
    return () => clearTimeout(timer);
  }, [load]);

  const toggleFavorite = async (book: BookSummary) => {
    try {
      await api.invoke('library:favorite', { id: book.id, favorite: !book.favorite });
      await load();
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  };

  const exportPdf = async (book: BookSummary) => {
    setExporting(book.id);
    try {
      const result = await api.invoke('pdf:export', { bookId: book.id });
      if (result.ok) notify(`Saved ${result.filePath}`, 'good');
      else if (!result.cancelled) notify(result.message, 'bad');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setExporting(null);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await api.invoke('library:remove', { id: pendingDelete.id });
      setPendingDelete(null);
      notify('Book deleted.', 'info');
      await load();
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  };

  return (
    <div className="fade-in space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-56 flex-1">
          <input
            className="field pl-10"
            placeholder="Search your bookshelf…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-lav-soft/60">⌕</span>
        </div>
        <div className="flex rounded-full border border-lav/30 bg-ink/60 p-1">
          {(['mine', 'all'] as const).map((option) => (
            <button
              key={option}
              onClick={() => setScope(option)}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                scope === option ? 'bg-lav text-white' : 'text-lav-soft hover:text-cream'
              }`}
            >
              {option === 'mine' ? (activeProfile?.name ?? 'Mine') : 'Everyone'}
            </button>
          ))}
        </div>
        <button className="btn btn-gold" onClick={onCreate}>
          ✨ Make a new book
        </button>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="card h-72 animate-pulse opacity-40" />
          ))}
        </div>
      ) : books.length === 0 ? (
        <div className="card flex flex-col items-center gap-4 px-6 py-16 text-center">
          <img src="./icon.png" alt="Bushi" className="sparkle-float h-24 w-24 rounded-3xl" />
          <h2 className="text-2xl font-bold text-cream">Your bookshelf is waiting</h2>
          <p className="max-w-md text-lav-soft/80">
            {search
              ? 'No books match that search yet.'
              : 'Bushi will write and illustrate a brand-new story just for you. Pick a title and let the magic begin.'}
          </p>
          <button className="btn btn-primary" onClick={onCreate}>
            Create my first book
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {books.map((book) => (
            <div key={book.id} className="card group flex flex-col overflow-hidden p-3 transition hover:border-lav/60">
              <button onClick={() => onOpen(book.id)} className="block text-left">
                <BookCover
                  src={summaryCoverUrl(book)}
                  title={book.title}
                  author={book.author}
                  placeholder={book.coverSource === 'placeholder'}
                  className="aspect-square w-full transition group-hover:scale-[1.02]"
                />
              </button>
              <div className="mt-3 flex flex-1 flex-col">
                <p className="line-clamp-2 text-sm font-bold text-cream">{book.title}</p>
                <p className="mt-0.5 text-xs text-lav-soft/70">
                  {book.author} · {formatDate(book.createdAt)}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  <span className="chip">{formatLabel(book.format)}</span>
                  <span className="chip chip-gold">{book.language === 'ar' ? 'عربي' : 'EN'}</span>
                  <span className="chip">
                    {book.readyPages}/{book.pageCount} pages
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-lav-soft/50">{GENRE_LABELS[book.genre]}</p>
                {book.status !== 'complete' ? (
                  <p className="mt-1 text-[11px] font-semibold text-gold">
                    {book.status === 'generating' ? 'Still writing…' : book.status === 'cancelled' ? 'Stopped early' : 'Needs another try'}
                  </p>
                ) : null}
                <div className="mt-3 flex items-center gap-1">
                  <button className="btn btn-primary min-w-0 flex-1 px-2 py-1.5 text-xs" onClick={() => onOpen(book.id)}>
                    Read
                  </button>
                  <button
                    className="btn btn-ghost px-2 py-1.5 text-xs"
                    title="Download PDF"
                    disabled={exporting === book.id}
                    onClick={() => void exportPdf(book)}
                  >
                    {exporting === book.id ? '…' : 'PDF'}
                  </button>
                  <button
                    className={`btn px-2 py-1.5 text-xs ${book.favorite ? 'btn-gold' : 'btn-ghost'}`}
                    title="Favourite"
                    onClick={() => void toggleFavorite(book)}
                  >
                    {book.favorite ? '★' : '☆'}
                  </button>
                  <button className="btn btn-danger px-2 py-1.5 text-xs" title="Delete" onClick={() => setPendingDelete(book)}>
                    🗑
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={pendingDelete !== null}
        title="Delete this book?"
        subtitle={pendingDelete ? `"${pendingDelete.title}" and all its pictures will be removed from this computer.` : ''}
        onClose={() => setPendingDelete(null)}
      >
        <div className="flex gap-3">
          <button className="btn btn-ghost flex-1" onClick={() => setPendingDelete(null)}>
            Keep it
          </button>
          <button className="btn btn-danger flex-1" onClick={() => void confirmDelete()}>
            Delete book
          </button>
        </div>
      </Modal>
    </div>
  );
}