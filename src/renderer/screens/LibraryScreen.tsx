import { useCallback, useEffect, useState } from 'react';
import { formatShort } from '../../shared/limits';
import type { BookSummary } from '../../shared/types';
import { BookCover } from '../components/BookCover';
import { Modal } from '../components/Modal';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage, formatDate, summaryCoverUrl } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  onOpen: (bookId: string) => void;
  onCreate: () => void;
  onRetry: (bookId: string) => void;
}

export function LibraryScreen({ onOpen, onCreate, onRetry }: Props) {
  const { activeProfile, activeProfileId, profiles, notify } = useApp();
  const { t, lang } = useI18n();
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
      if (result.ok) notify(t('library.toastSavedPdf', { path: result.filePath ?? '' }), 'good');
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
      notify(t('library.toastDeleted'), 'info');
      await load();
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  };

  const showSearch = books.length >= 4 || search.trim().length > 0;
  const showScope = profiles.length > 1;

  return (
    <div className="fade-in space-y-6">
      {showSearch || showScope ? (
        <div className="flex flex-wrap items-center gap-3">
          {showSearch ? (
            <div className="relative min-w-56 flex-1">
              <input
                className="field ps-10"
                placeholder={t('library.searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <span className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-lg text-ink-muted">⌕</span>
            </div>
          ) : null}
          {showScope ? (
            <div className="flex rounded-full border-2 border-ink bg-subtle p-1">
              {(['mine', 'all'] as const).map((option) => (
                <button
                  key={option}
                  onClick={() => setScope(option)}
                  className={`rounded-full px-4 py-1.5 text-sm font-bold transition ${
                    scope === option ? 'bg-purple text-surface' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {option === 'mine' ? (activeProfile?.name ?? t('library.scopeMineFallback')) : t('library.scopeEveryone')}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="aspect-[3/4] animate-pulse rounded-[6px_18px_18px_6px] border-2 border-ink/20 bg-subtle" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:grid-cols-4">
            <button className="hardcover-new aspect-[3/4]" onClick={onCreate}>
              <span className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-purple bg-subtle text-3xl font-extrabold text-purple-dark">
                +
              </span>
              <span className="px-3 text-center text-sm font-extrabold text-purple-dark">
                {t('library.makeNewBook')}
              </span>
            </button>

            {books.map((book) => (
              <div key={book.id} className="group flex flex-col">
                <BookCover src={summaryCoverUrl(book)} title={book.title} onOpen={() => onOpen(book.id)} />
                <div className="mt-4 px-1 text-center">
                  <p
                    className={`story-text line-clamp-2 text-sm font-bold text-ink ${book.language === 'ar' ? 'arabic' : ''}`}
                    dir={book.language === 'ar' ? 'rtl' : 'ltr'}
                  >
                    {book.title}
                  </p>
                  <p className="mt-0.5 text-[11px] font-semibold text-ink-muted">
                    {t('library.byAuthor', { author: book.author })} · {t('library.ageShort', { age: book.age })} ·{' '}
                    {t('library.pagesShort', { count: book.pageCount })} · {formatShort(book.format, lang)} ·{' '}
                    {book.language === 'ar' ? 'AR' : 'EN'}
                  </p>
                  <p className="mt-0.5 text-[10px] font-medium text-ink-muted/80">
                    {book.bundled ? `${t('library.starter')} · ` : ''}
                    {t(`genre.${book.genre}` as TranslationKey)} · {formatDate(book.createdAt, lang)}
                    {book.status !== 'complete'
                      ? ` · ${
                          book.status === 'generating'
                            ? t('library.statusWriting')
                            : book.status === 'cancelled'
                              ? t('library.statusStopped')
                              : t('library.statusRetry')
                        }`
                      : ''}
                  </p>
                  <div className="mt-2 flex items-center justify-center gap-1 opacity-75 transition group-hover:opacity-100">
                    {book.status === 'failed' || book.status === 'cancelled' ? (
                      <button
                        className="btn btn-primary px-2.5 py-1 text-[11px]"
                        title={t('library.retryBook')}
                        onClick={() => onRetry(book.id)}
                      >
                        {t('progress.retry')}
                      </button>
                    ) : null}
                    <button className="btn btn-primary px-2.5 py-1 text-[11px]" onClick={() => onOpen(book.id)}>
                      {t('library.read')}
                    </button>
                    <button
                      className="btn btn-gold px-2 py-1 text-[11px]"
                      title={t('library.downloadPdf')}
                      disabled={exporting === book.id}
                      onClick={() => void exportPdf(book)}
                    >
                      {exporting === book.id ? '…' : t('library.pdf')}
                    </button>
                    <button
                      className={`btn px-2 py-1 text-[11px] ${book.favorite ? 'btn-gold' : 'btn-ghost'}`}
                      title={t('library.favourite')}
                      onClick={() => void toggleFavorite(book)}
                    >
                      {book.favorite ? '★' : '☆'}
                    </button>
                    {!book.bundled ? (
                      <button
                        className="btn btn-danger px-2 py-1 text-[11px]"
                        title={t('common.delete')}
                        onClick={() => setPendingDelete(book)}
                      >
                        🗑
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {books.length === 0 ? (
            <div className="card mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-8 text-center">
              <img src="./icon.png" alt="Bushi" className="sparkle-float h-20 w-20 rounded-2xl border-2 border-ink" />
              <h2 className="text-xl font-extrabold text-ink">
                {search ? t('library.emptySearchTitle') : t('library.emptyShelfTitle')}
              </h2>
              <p className="text-sm text-ink-muted">
                {search ? t('library.emptySearchBody') : t('library.emptyShelfBody')}
              </p>
            </div>
          ) : null}
        </>
      )}

      <Modal
        open={pendingDelete !== null}
        title={t('library.deleteTitle')}
        subtitle={pendingDelete ? t('library.deleteSubtitle', { title: pendingDelete.title }) : ''}
        onClose={() => setPendingDelete(null)}
      >
        <div className="flex gap-3">
          <button className="btn btn-ghost flex-1" onClick={() => setPendingDelete(null)}>
            {t('library.keepBook')}
          </button>
          <button className="btn btn-danger flex-1" onClick={() => void confirmDelete()}>
            {t('library.deleteConfirm')}
          </button>
        </div>
      </Modal>
    </div>
  );
}
