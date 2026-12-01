import { useCallback, useEffect, useState } from 'react';
import { BookOpen, FileText, Lock, Search, Star, Trash2 } from 'lucide-react';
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

type Collection = 'all' | 'starter' | 'mine';

const COLLECTIONS: { id: Collection; labelKey: TranslationKey }[] = [
  { id: 'all', labelKey: 'home.filterAll' },
  { id: 'starter', labelKey: 'home.filterStarter' },
  { id: 'mine', labelKey: 'home.filterMine' },
];

export function LibraryScreen({ onOpen, onCreate, onRetry }: Props) {
  const { activeProfile, activeProfileId, profiles, displayName, notify } = useApp();
  const { t, lang } = useI18n();
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [search, setSearch] = useState('');
  const [collection, setCollection] = useState<Collection>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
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

  const filteredBooks = books.filter((book) => {
    if (collection === 'starter' && !book.bundled) return false;
    if (collection === 'mine' && book.bundled) return false;
    if (favoritesOnly && !book.favorite) return false;
    return true;
  });
  const showSearch = books.length >= 4 || search.trim().length > 0;
  const showScope = profiles.length > 1;

  const emptyTitle = search
    ? t('library.emptySearchTitle')
    : collection === 'starter'
      ? t('home.emptyStarterTitle')
      : collection === 'mine'
        ? t('home.emptyMineTitle')
        : t('library.emptyShelfTitle');
  const emptyBody = search
    ? t('library.emptySearchBody')
    : collection === 'starter'
      ? t('home.emptyStarterBody')
      : collection === 'mine'
        ? t('home.emptyMineBody')
        : t('library.emptyShelfBody');

  return (
    <div className="fade-in space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-extrabold tracking-tight text-ink">
            {displayName ? t('home.welcomeBack', { name: displayName }) : t('home.welcome')}
          </h1>
          <p className="text-sm font-semibold text-ink-muted">{t('home.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-full border-2 border-ink bg-subtle p-1" role="group" aria-label={t('home.filterAll')}>
            {COLLECTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={collection === option.id}
                onClick={() => setCollection(option.id)}
                className={`rounded-full px-3.5 py-1.5 text-sm font-bold transition ${
                  collection === option.id ? 'bg-purple text-[var(--on-primary)]' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t(option.labelKey)}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-pressed={favoritesOnly}
            onClick={() => setFavoritesOnly(!favoritesOnly)}
            className={`flex items-center gap-1.5 rounded-full border-2 border-ink px-3.5 py-1.5 text-sm font-bold transition ${
              favoritesOnly ? 'bg-gold text-[var(--on-accent)] shadow-ink-sm' : 'bg-subtle text-ink-muted hover:text-ink'
            }`}
          >
            <Star className={`h-4 w-4 ${favoritesOnly ? 'fill-current' : ''}`} aria-hidden="true" />
            {t('home.favoritesOnly')}
          </button>

          {showScope ? (
            <div className="flex rounded-full border-2 border-ink bg-subtle p-1">
              {(['mine', 'all'] as const).map((option) => (
                <button
                  key={option}
                  onClick={() => setScope(option)}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-bold transition ${
                    scope === option ? 'bg-purple text-[var(--on-primary)]' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {option === 'mine' ? (activeProfile?.name ?? t('library.scopeMineFallback')) : t('library.scopeEveryone')}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {showSearch ? (
        <div className="relative max-w-md">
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

      {loading ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="aspect-[3/4] animate-pulse rounded-s-[6px] rounded-e-[18px] border-2 border-ink/20 bg-subtle" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            <button className="hardcover-new aspect-[3/4]" onClick={onCreate}>
              <span className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-purple bg-subtle text-2xl font-extrabold text-purple-dark">
                +
              </span>
              <span className="px-3 text-center text-xs font-extrabold text-purple-dark">
                {t('library.makeNewBook')}
              </span>
            </button>

            {filteredBooks.map((book) => {
              const isOwner = !book.profileId || book.profileId === activeProfileId;
              const pageLabel = t('library.pagesShort', { count: formatNumber(book.pageCount, lang) });
              const langLabel = book.language === 'ar' ? t('library.languageArabic') : t('library.languageEnglish');
              const unfinished = book.status !== 'complete';
              return (
                <div key={book.id} className="book-card">
                  <BookCover
                    src={summaryCoverUrl(book)}
                    thumbSrc={summaryCoverThumbUrl(book)}
                    title={book.title}
                    onOpen={() => onOpen(book.id)}
                  >
                    <div className="book-card-top">
                      <p className={`book-card-title ${book.language === 'ar' ? 'arabic' : ''}`} dir="auto">
                        {book.title}
                      </p>
                      <button
                        type="button"
                        className="book-card-fav"
                        aria-pressed={book.favorite}
                        title={t('library.favourite')}
                        aria-label={t('library.favourite')}
                        onClick={(event) => {
                          event.stopPropagation();
                          void toggleFavorite(book);
                        }}
                      >
                        <Star className={`h-3.5 w-3.5 ${book.favorite ? 'fill-current' : ''}`} aria-hidden="true" />
                      </button>
                    </div>

                    <span className="book-card-age" aria-label={t('library.ageShort', { age: formatNumber(book.age, lang) })}>
                      {t('library.ageBadge', { age: formatNumber(book.age, lang) })}
                    </span>

                    <div
                      className="book-card-details"
                      aria-label={t('library.cardDetailsAria')}
                      onClick={() => onOpen(book.id)}
                    >
                      <div className="flex flex-wrap items-center gap-1">
                        {book.bundled ? (
                          <span className="chip inline-flex items-center gap-1 bg-purple/15 text-[10px] font-extrabold text-purple-dark">
                            <BookOpen className="h-3 w-3" aria-hidden="true" />
                            {t('library.starter')}
                          </span>
                        ) : null}
                        {unfinished ? (
                          <span className="chip chip-gold text-[10px]">
                            {book.status === 'generating' ? t('library.statusWriting') : t('library.unfinishedBadge')}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11px] font-semibold text-ink-muted">
                        {t('library.byAuthor', { author: book.author })} ·{' '}
                        {t('library.ageShort', { age: formatNumber(book.age, lang) })} ·{' '}
                        <FileText className="inline h-3 w-3" aria-hidden="true" /> {pageLabel} · {formatShort(book.format, lang)} · {langLabel}
                      </p>
                      <p className="text-[10px] font-medium text-ink-muted/80">
                        {t(`genre.${book.genre}` as TranslationKey)} · {formatDate(book.createdAt, lang)}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {book.status === 'failed' || book.status === 'cancelled' ? (
                          <button
                            className="btn btn-primary px-2.5 py-1 text-[11px]"
                            title={t('library.retryBook')}
                            onClick={(event) => {
                              event.stopPropagation();
                              onRetry(book.id);
                            }}
                          >
                            {t('library.resume')}
                          </button>
                        ) : null}
                        <button
                          className="btn btn-primary px-2.5 py-1 text-[11px]"
                          onClick={(event) => {
                            event.stopPropagation();
                            onOpen(book.id);
                          }}
                        >
                          {t('library.read')}
                        </button>
                        <button
                          className="btn btn-gold px-2 py-1 text-[11px]"
                          title={t('library.downloadPdf')}
                          aria-label={t('library.downloadPdf')}
                          disabled={exporting === book.id}
                          onClick={(event) => {
                            event.stopPropagation();
                            void exportPdf(book);
                          }}
                        >
                          {exporting === book.id ? '…' : t('library.pdf')}
                        </button>
                        {!book.bundled ? (
                          <button
                            className="btn btn-danger flex items-center gap-1 px-2 py-1 text-[11px]"
                            title={isOwner ? t('common.delete') : t('library.deleteOwnerOnlyAria')}
                            aria-label={isOwner ? t('common.delete') : t('library.deleteOwnerOnlyAria')}
                            onClick={(event) => {
                              event.stopPropagation();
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
                  </BookCover>
                </div>
              );
            })}
          </div>

          {filteredBooks.length === 0 ? (
            <div className="card mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-8 text-center">
              <img src="./icon.png" alt="Bushi" className="sparkle-float h-20 w-20 rounded-2xl border-2 border-ink" />
              <h2 className="text-xl font-extrabold text-ink">{emptyTitle}</h2>
              <p className="text-sm text-ink-muted">{emptyBody}</p>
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