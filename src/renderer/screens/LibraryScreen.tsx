import { useCallback, useEffect, useState } from 'react';
import { FileText, Lock, School, Search, Star, Trash2 } from 'lucide-react';
import { formatShort } from '../../shared/limits';
import type { BookSummary } from '../../shared/types';
import { BookCover } from '../components/BookCover';
import { Modal } from '../components/Modal';
import { PinPad } from '../components/PinPad';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage, formatDate, formatNumber, summaryCoverThumbUrl, summaryCoverUrl } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  onOpen: (bookId: string) => void;
  onCreate: () => void;
  onRetry: (bookId: string) => void;
}

function isClassroomBook(book: BookSummary): boolean {
  return (book as BookSummary & { isClassroom?: boolean }).isClassroom === true;
}

export function LibraryScreen({ onOpen, onCreate, onRetry }: Props) {
  const { activeProfile, activeProfileId, profiles, workspaceMode, libraryClassroomOnly, setLibraryClassroomOnly, notify } =
    useApp();
  const { t, lang } = useI18n();
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<BookSummary | null>(null);
  const [deletePinError, setDeletePinError] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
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

  const closeDeleteModal = () => {
    setPendingDelete(null);
    setDeletePinError('');
    setDeleteBusy(false);
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    try {
      await api.invoke('library:remove', { id: pendingDelete.id });
      closeDeleteModal();
      notify(t('library.toastDeleted'), 'info');
      await load();
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmDeleteWithPin = async (pin: string) => {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    setDeletePinError('');
    try {
      const check = await api.invoke('pin:verify', { pin });
      if (!check.ok || !check.token) {
        setDeletePinError(check.message);
        return;
      }
      void api.invoke('pin:lock', { token: check.token });
      await api.invoke('library:remove', { id: pendingDelete.id });
      closeDeleteModal();
      notify(t('library.toastDeleted'), 'info');
      await load();
    } catch (error) {
      setDeletePinError(errorMessage(error));
    } finally {
      setDeleteBusy(false);
    }
  };

  const hasClassroomBooks = books.some(isClassroomBook);
  const filteredBooks = libraryClassroomOnly ? books.filter(isClassroomBook) : books;
  const showSearch = books.length >= 4 || search.trim().length > 0;
  const showScope = profiles.length > 1;
  const showClassroomFilter = hasClassroomBooks || libraryClassroomOnly || workspaceMode === 'teacher';

  return (
    <div className="fade-in space-y-6">
      {showSearch || showScope || showClassroomFilter ? (
        <div className="flex flex-wrap items-center gap-3">
          {showSearch ? (
            <div className="relative min-w-56 flex-1">
              <input
                className="field ps-10"
                placeholder={t('library.searchPlaceholder')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <span className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-ink-muted">
                <Search className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>
          ) : null}
          {showClassroomFilter ? (
            <button
              type="button"
              aria-pressed={libraryClassroomOnly}
              onClick={() => setLibraryClassroomOnly(!libraryClassroomOnly)}
              className={`flex items-center gap-1.5 rounded-full border-2 border-ink px-4 py-1.5 text-sm font-bold transition ${
                libraryClassroomOnly ? 'bg-gold text-ink shadow-ink-sm' : 'bg-subtle text-ink-muted hover:text-ink'
              }`}
            >
              <School className="h-4 w-4" aria-hidden="true" />
              {t('library.classroomFilter')}
            </button>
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

            {filteredBooks.map((book) => {
              const isOwner = !book.profileId || book.profileId === activeProfileId;
              const pageLabel = t('library.pagesShort', { count: formatNumber(book.pageCount, lang) });
              const langLabel = book.language === 'ar' ? t('library.languageArabic') : t('library.languageEnglish');
              const unfinished = book.status !== 'complete';
              const classroom = isClassroomBook(book);
              return (
                <div key={book.id} className="group flex flex-col">
                  <BookCover
                    src={summaryCoverUrl(book)}
                    thumbSrc={summaryCoverThumbUrl(book)}
                    title={book.title}
                    onOpen={() => onOpen(book.id)}
                  />
                  <div className="mt-4 px-1 text-center">
                    {unfinished || classroom ? (
                      <div className="mb-1.5 flex flex-wrap justify-center gap-1">
                        {classroom ? (
                          <span className="chip inline-flex items-center gap-1 bg-purple/15 text-[10px] font-extrabold text-purple-dark">
                            <School className="h-3 w-3" aria-hidden="true" />
                            {t('library.classroomBadge')}
                          </span>
                        ) : null}
                        {unfinished ? (
                          <span className="chip chip-gold text-[10px]">
                            {book.status === 'generating' ? t('library.statusWriting') : t('library.unfinishedBadge')}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    <p
                      className={`story-text line-clamp-2 text-sm font-bold text-ink ${book.language === 'ar' ? 'arabic' : ''}`}
                      dir="auto"
                    >
                      {book.title}
                    </p>
                    <p className="mt-0.5 text-[11px] font-semibold text-ink-muted">
                      {t('library.byAuthor', { author: book.author })} ·{' '}
                      {t('library.ageShort', { age: formatNumber(book.age, lang) })} ·{' '}
                      <FileText className="inline h-3 w-3" aria-hidden="true" /> {pageLabel} · {formatShort(book.format, lang)} · {langLabel}
                    </p>
                    <p className="mt-0.5 text-[10px] font-medium text-ink-muted/80">
                      {book.bundled ? `${t('library.starter')} · ` : ''}
                      {t(`genre.${book.genre}` as TranslationKey)} · {formatDate(book.createdAt, lang)}
                    </p>
                    <div className="mt-2 flex items-center justify-center gap-1 opacity-75 transition group-hover:opacity-100">
                      {book.status === 'failed' || book.status === 'cancelled' ? (
                        <button
                          className="btn btn-primary px-2.5 py-1 text-[11px]"
                          title={t('library.retryBook')}
                          onClick={() => onRetry(book.id)}
                        >
                          {t('library.resume')}
                        </button>
                      ) : null}
                      <button className="btn btn-primary px-2.5 py-1 text-[11px]" onClick={() => onOpen(book.id)}>
                        {t('library.read')}
                      </button>
                      <button
                        className="btn btn-gold px-2 py-1 text-[11px]"
                        title={t('library.downloadPdf')}
                        aria-label={t('library.downloadPdf')}
                        disabled={exporting === book.id}
                        onClick={() => void exportPdf(book)}
                      >
                        {exporting === book.id ? '…' : t('library.pdf')}
                      </button>
                      <button
                        className={`btn px-2 py-1 text-[11px] ${book.favorite ? 'btn-gold' : 'btn-ghost'}`}
                        title={t('library.favourite')}
                        aria-label={t('library.favourite')}
                        aria-pressed={book.favorite}
                        onClick={() => void toggleFavorite(book)}
                      >
                        <Star className={`h-3.5 w-3.5 ${book.favorite ? 'fill-current' : ''}`} aria-hidden="true" />
                      </button>
                      {!book.bundled ? (
                        <button
                          className="btn btn-danger flex items-center gap-1 px-2 py-1 text-[11px]"
                          title={isOwner ? t('common.delete') : t('library.deleteOwnerOnlyAria')}
                          aria-label={isOwner ? t('common.delete') : t('library.deleteOwnerOnlyAria')}
                          onClick={() => {
                            setDeletePinError('');
                            setPendingDelete(book);
                          }}
                        >
                          {!isOwner ? <Lock className="h-3 w-3" aria-hidden="true" /> : null}
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredBooks.length === 0 ? (
            <div className="card mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-8 text-center">
              <img src="./icon.png" alt="Bushi" className="sparkle-float h-20 w-20 rounded-2xl border-2 border-ink" />
              <h2 className="text-xl font-extrabold text-ink">
                {libraryClassroomOnly
                  ? t('library.emptyClassroomTitle')
                  : search
                    ? t('library.emptySearchTitle')
                    : t('library.emptyShelfTitle')}
              </h2>
              <p className="text-sm text-ink-muted">
                {libraryClassroomOnly
                  ? t('library.emptyClassroomBody')
                  : search
                    ? t('library.emptySearchBody')
                    : t('library.emptyShelfBody')}
              </p>
              {libraryClassroomOnly ? (
                <button
                  type="button"
                  className="btn btn-ghost mt-1 text-xs"
                  onClick={() => setLibraryClassroomOnly(false)}
                >
                  {t('library.showAllBooks')}
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      )}

      <Modal
        open={pendingDelete !== null}
        title={t('library.deleteTitle')}
        subtitle={pendingDelete ? t('library.deleteSubtitle', { title: pendingDelete.title }) : ''}
        onClose={closeDeleteModal}
      >
        {pendingDelete && (!pendingDelete.profileId || pendingDelete.profileId === activeProfileId) ? (
          <div className="flex gap-3">
            <button className="btn btn-ghost flex-1" disabled={deleteBusy} onClick={closeDeleteModal}>
              {t('library.keepBook')}
            </button>
            <button className="btn btn-danger flex-1" disabled={deleteBusy} onClick={() => void confirmDelete()}>
              {t('library.deleteConfirm')}
            </button>
          </div>
        ) : pendingDelete ? (
          <div className="space-y-4 text-center">
            <p className="text-xs font-semibold text-ink-muted">
              {t('library.deletePinHint', {
                owner: profiles.find((p) => p.id === pendingDelete.profileId)?.name ?? pendingDelete.author,
              })}
            </p>
            <PinPad busy={deleteBusy} error={deletePinError} onSubmit={(pin) => void confirmDeleteWithPin(pin)} />
            <button className="btn btn-ghost w-full" disabled={deleteBusy} onClick={closeDeleteModal}>
              {t('library.keepBook')}
            </button>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
