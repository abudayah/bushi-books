import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Download,
  Frown,
  Heart,
  Send,
  Smile,
  X,
} from 'lucide-react';
import { DEFAULT_TTS_SPEED, DEFAULT_TTS_VOICE } from '../../shared/catalog';
import {
  extractSpreadTargets,
  hasRatedBook,
  markBookRated,
  RATING_FEEDBACK_TAGS,
  shouldShowRatingCard,
  type StorageLike,
} from '../../shared/readerFeedback';
import {
  formatSpreadLocation,
  keyTurnDelta,
  navDelta,
  spreadNav,
  spreadSheetIndices,
  type SheetRef,
} from '../../shared/readerNav';
import {
  FEEDBACK_RATINGS,
  type Book,
  type BookLanguage,
  type FeedbackRating,
  type FeedbackTag,
} from '../../shared/types';
import { BookSheet, buildSheets, type Sheet } from '../components/BookSheet';
import { PageFeedbackMenu } from '../components/PageFeedbackMenu';
import { ReadAloudControls } from '../components/ReadAloudControls';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage, formatNumber } from '../lib/api';
import { track, telemetryEvents } from '../lib/telemetry';
import { useReadAloud } from '../lib/useReadAloud';
import { useApp } from '../state/AppContext';
import { FullScreenReader } from './FullScreenReader';

interface Props {
  bookId: string;
  onBack: () => void;
}

type FlipDir = 'next' | 'prev';

const FLIP_MS = 680;

function renderRatingIcon(rating: FeedbackRating) {
  if (rating === 'loved') return <Heart className="h-3.5 w-3.5" aria-hidden="true" />;
  if (rating === 'okay') return <Smile className="h-3.5 w-3.5" aria-hidden="true" />;
  return <Frown className="h-3.5 w-3.5" aria-hidden="true" />;
}

function safeLocalStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function ReaderScreen({ bookId, onBack }: Props) {
  const { config, notify, accessState, capabilities, aiPrompt, requestAi } = useApp();
  const { t, lang } = useI18n();
  const [book, setBook] = useState<Book | null>(null);
  const [spread, setSpread] = useState(0);
  const [flip, setFlip] = useState<FlipDir | null>(null);
  const [turned, setTurned] = useState(false);
  const [fontScale, setFontScale] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [hasRated, setHasRated] = useState(() => hasRatedBook(safeLocalStorage(), bookId));
  const [ratingChoice, setRatingChoice] = useState<FeedbackRating | null>(null);
  const [ratingTags, setRatingTags] = useState<FeedbackTag[]>([]);
  const [ratingNote, setRatingNote] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);
  const latestProgressBookRef = useRef<Book | null>(null);

  const bookmarkKey = `bushi-books:bookmark:${bookId}`;
  const [bookmarkedSpread, setBookmarkedSpread] = useState<number | null>(() => {
    try {
      const value = window.localStorage.getItem(`bushi-books:bookmark:${bookId}`);
      return value === null ? null : Number(value);
    } catch {
      return null;
    }
  });
  const timers = useRef<number[]>([]);
  const openedAtRef = useRef<number>(Date.now());
  const openedTrackedRef = useRef(false);
  const maxSpreadRef = useRef(0);
  const usedFullscreenRef = useRef(false);
  const usedReadAloudRef = useRef(false);
  const completedMetaRef = useRef<{ bookId: string; bookLanguage: BookLanguage; totalSpreads: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await api.invoke('library:get', { id: bookId });
      if (!loaded) {
        notify(t('reader.toastNotFound'), 'bad');
        onBack();
        return;
      }
      setBook(latestProgressBookRef.current && latestProgressBookRef.current.updatedAt >= loaded.updatedAt ? latestProgressBookRef.current : loaded);
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  }, [bookId, notify, onBack, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    latestProgressBookRef.current = null;
    return api.onProgress((progress) => {
      const updatedBook = progress.book;
      if (progress.bookId !== bookId || !updatedBook) return;
      latestProgressBookRef.current = updatedBook;
      if (updatedBook.status === 'complete') latestProgressBookRef.current = null;
      setBook((current) => (current?.id === bookId ? updatedBook : current));
    });
  }, [bookId]);

  useEffect(() => {
    try {
      const value = window.localStorage.getItem(bookmarkKey);
      setBookmarkedSpread(value === null ? null : Number(value));
    } catch {
      setBookmarkedSpread(null);
    }
  }, [bookmarkKey]);

  useEffect(() => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    setBook(null);
    latestProgressBookRef.current = null;
    setSpread(0);
    setFlip(null);
    setTurned(false);
    setFullscreen(false);
    setHasRated(hasRatedBook(safeLocalStorage(), bookId));
    setRatingChoice(null);
    setRatingTags([]);
    setRatingNote('');
    setRatingBusy(false);
  }, [bookId]);

  const toggleBookmark = useCallback(() => {
    setBookmarkedSpread((current) => {
      if (current === spread) {
        window.localStorage.removeItem(bookmarkKey);
        notify(t('reader.toastBookmarkRemoved'), 'info');
        return null;
      }
      window.localStorage.setItem(bookmarkKey, String(spread));
      notify(t('reader.toastBookmarkSaved'), 'good');
      return spread;
    });
  }, [bookmarkKey, notify, spread, t]);

  useEffect(() => {
    const list = timers.current;
    return () => list.forEach((id) => window.clearTimeout(id));
  }, []);

  const sheets = useMemo<Sheet[]>(() => (book ? buildSheets(book) : []), [book]);
  const totalSpreads = Math.max(1, Math.ceil(sheets.length / 2));
  const rtl = book?.language === 'ar';
  const spreadSheets = useMemo(
    () => [sheets[2 * spread] ?? null, sheets[2 * spread + 1] ?? null].filter((s): s is Sheet => s !== null),
    [sheets, spread],
  );
  const pageFeedbackTargets = useMemo(
    () => extractSpreadTargets(spreadSheets, Boolean(book?.cover.file)),
    [spreadSheets, book?.cover.file],
  );

  useEffect(() => {
    if (!book) return;
    completedMetaRef.current = {
      bookId: book.id,
      bookLanguage: book.language,
      totalSpreads: Math.max(1, Math.ceil(sheets.length / 2)),
    };
    if (openedTrackedRef.current) return;
    openedTrackedRef.current = true;
    track(
      telemetryEvents.readerOpened({ bookId: book.id, bookLanguage: book.language, totalSpreads: Math.max(1, Math.ceil(sheets.length / 2)) }),
    );
  }, [book, sheets.length]);

  useEffect(() => {
    if (spread > maxSpreadRef.current) maxSpreadRef.current = spread;
  }, [spread]);

  useEffect(() => {
    if (fullscreen) usedFullscreenRef.current = true;
  }, [fullscreen]);

  useEffect(
    () => () => {
      const meta = completedMetaRef.current;
      if (!meta) return;
      track(
        telemetryEvents.readerCompleted({
          bookId: meta.bookId,
          bookLanguage: meta.bookLanguage,
          maxSpreadIndex: maxSpreadRef.current,
          totalSpreads: meta.totalSpreads,
          dwellMs: Date.now() - openedAtRef.current,
          usedFullscreen: usedFullscreenRef.current,
          usedReadAloud: usedReadAloudRef.current,
        }),
      );
    },
    [],
  );

  const sheetAt = useCallback((index: number): Sheet | null => sheets[index] ?? null, [sheets]);
  const leftIndex = useCallback((s: number) => spreadSheetIndices(s, rtl).left, [rtl]);
  const rightIndex = useCallback((s: number) => spreadSheetIndices(s, rtl).right, [rtl]);

  const go = useCallback(
    (dir: FlipDir) => {
      if (flip) return;
      const target = dir === 'next' ? spread + 1 : spread - 1;
      if (target < 0 || target >= totalSpreads) return;
      setFlip(dir);
      setTurned(false);
      timers.current.push(
        window.setTimeout(() => setTurned(true), 20),
        window.setTimeout(() => {
          setSpread(target);
          setFlip(null);
          setTurned(false);
        }, FLIP_MS + 30),
      );
    },
    [flip, spread, totalSpreads],
  );

  const autoTurnToPage = useCallback(
    (page: Book['pages'][number]) => {
      const sheetIndex = sheets.findIndex((sheet) => sheet.kind === 'page' && sheet.page.index === page.index);
      if (sheetIndex < 0) return;
      const targetSpread = Math.floor(sheetIndex / 2);
      if (targetSpread === spread || targetSpread < 0 || targetSpread >= totalSpreads) return;
      if (targetSpread === spread + 1) go('next');
      else if (targetSpread === spread - 1) go('prev');
      else setSpread(targetSpread);
    },
    [go, sheets, spread, totalSpreads],
  );

  const readAloud = useReadAloud(book, {
    aiEnabled: accessState === 'activated' && capabilities.canUseReadAloud,
    voice: config?.reading.voice ?? DEFAULT_TTS_VOICE,
    speed: config?.reading.speed ?? DEFAULT_TTS_SPEED,
    onPageStart: autoTurnToPage,
  });

  useEffect(() => {
    if (readAloud.status === 'playing' || readAloud.status === 'loading') usedReadAloudRef.current = true;
  }, [readAloud.status]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (fullscreen || aiPrompt) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const delta = keyTurnDelta(event.key, rtl);
      if (delta !== null) {
        readAloud.stop();
        go(delta > 0 ? 'next' : 'prev');
      } else if (event.key.toLowerCase() === 'f') setFullscreen(true);
      else if (event.key === 'Escape') {
        readAloud.stop();
        onBack();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, rtl, fullscreen, aiPrompt, onBack, readAloud]);

  const exportPdf = async () => {
    setExporting(true);
    const startedAt = Date.now();
    try {
      const result = await api.invoke('pdf:export', { bookId });
      if (book) {
        track(telemetryEvents.pdfExported({ bookId, bookLanguage: book.language, durationMs: Date.now() - startedAt }));
      }
      if (result.ok) notify(t('library.toastSavedPdf', { path: result.filePath ?? '' }), 'good');
      else if (!result.cancelled) notify(result.message, 'bad');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setExporting(false);
    }
  };

  if (!book) {
    return <div className="card mx-auto h-96 max-w-4xl animate-pulse opacity-40" />;
  }

  const nextSpread = spread + 1;
  const prevSpread = spread - 1;

  let leftSheet: Sheet | null;
  let rightSheet: Sheet | null;
  let leafSide: 'left' | 'right' = 'right';
  let leafFront: Sheet | null = null;
  let leafBack: Sheet | null = null;
  let angle = 0;
  let origin = 'left center';

  if (flip === 'next') {
    leftSheet = rtl ? sheetAt(leftIndex(nextSpread)) : sheetAt(leftIndex(spread));
    rightSheet = rtl ? sheetAt(rightIndex(spread)) : sheetAt(rightIndex(nextSpread));
    leafSide = rtl ? 'left' : 'right';
    leafFront = sheetAt(rtl ? leftIndex(spread) : rightIndex(spread));
    leafBack = sheetAt(rtl ? rightIndex(nextSpread) : leftIndex(nextSpread));
    angle = rtl ? 180 : -180;
    origin = rtl ? 'right center' : 'left center';
  } else if (flip === 'prev') {
    leftSheet = rtl ? sheetAt(leftIndex(spread)) : sheetAt(leftIndex(prevSpread));
    rightSheet = rtl ? sheetAt(rightIndex(prevSpread)) : sheetAt(rightIndex(spread));
    leafSide = rtl ? 'right' : 'left';
    leafFront = sheetAt(rtl ? rightIndex(spread) : leftIndex(spread));
    leafBack = sheetAt(rtl ? leftIndex(prevSpread) : rightIndex(prevSpread));
    angle = rtl ? -180 : 180;
    origin = rtl ? 'left center' : 'right center';
  } else {
    leftSheet = sheetAt(leftIndex(spread));
    rightSheet = sheetAt(rightIndex(spread));
  }

  const shellStyle = {
    aspectRatio: '1.62 / 1',
    height: '100%',
    maxWidth: '100%',
    '--paper-bg': 'var(--color-cream)',
  } as CSSProperties;

  const sheetProps = { book, fontScale };
  const spreadPages = spreadSheets
    .filter((sheet): sheet is Extract<Sheet, { kind: 'page' }> => sheet.kind === 'page')
    .map((sheet) => sheet.page);
  const showRatingCard = shouldShowRatingCard({ book, spread, totalSpreads, hasRated }) && !flip;

  const dismissRatingCard = () => {
    markBookRated(safeLocalStorage(), book.id);
    setHasRated(true);
  };

  const toggleRatingTag = (tag: FeedbackTag) => {
    setRatingTags((current) =>
      current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag],
    );
  };

  const submitRating = async () => {
    if (!ratingChoice || ratingBusy) return;
    setRatingBusy(true);
    try {
      await api.invoke('feedback:submit', {
        type: 'rating',
        rating: ratingChoice,
        tags: ratingTags.length > 0 ? ratingTags : undefined,
        message: ratingNote.trim(),
        screen: 'reader',
        bookId: book.id,
        bookTitle: book.title,
        language: lang,
      });
      markBookRated(safeLocalStorage(), book.id);
      setHasRated(true);
      notify(t('reader.rateThanks'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setRatingBusy(false);
    }
  };
  const toSheetRef = (s: Sheet): SheetRef =>
    s.kind === 'page' ? { kind: 'page', pageIndex: s.page.index } : { kind: s.kind };
  const pageRangeLabel = formatSpreadLocation(spreadSheets.map(toSheetRef), book.pageCount, {
    cover: t('reader.coverLabel'),
    title: t('reader.titlePageLabel'),
    pageOfTotal: (current, total) =>
      t('reader.pageOfTotal', { current: formatNumber(current, lang), total: formatNumber(total, lang) }),
    pagesRangeOfTotal: (start, end, total) =>
      t('reader.pageOfTotal', {
        current: `${formatNumber(start, lang)}–${formatNumber(end, lang)}`,
        total: formatNumber(total, lang),
      }),
  });
  const nav = spreadNav(spread, totalSpreads, rtl, flip !== null);
  const manualGo = (dir: FlipDir) => {
    readAloud.stop();
    go(dir);
  };
  const leftAction = () => manualGo(navDelta(nav.left.action) > 0 ? 'next' : 'prev');
  const rightAction = () => manualGo(navDelta(nav.right.action) > 0 ? 'next' : 'prev');
  const leftDisabled = nav.left.disabled;
  const rightDisabled = nav.right.disabled;
  const readAloudDisabled = spreadPages.length === 0 && readAloud.status === 'idle';
  const readAloudHint = readAloudDisabled ? t('reader.readAloudDisabledNoPage') : t('reader.readAloudTooltip');

  return (
    <div className="fade-in flex h-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="btn btn-ghost flex items-center gap-2"
          onClick={() => {
            readAloud.stop();
            onBack();
          }}
        >
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          {t('reader.bookshelf')}
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-extrabold text-ink" dir="auto">
            {book.title}
          </h1>
          <p className="text-xs font-semibold text-ink-muted">
            {t('reader.spreadMeta', { author: book.author, pageRange: pageRangeLabel })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <ReadAloudControls
            status={readAloud.status}
            disabled={readAloudDisabled}
            hint={readAloudHint}
            language={book.language}
            onToggle={() => {
              if (readAloud.status !== 'idle' || requestAi('readAloud')) {
                readAloud.togglePages(book.pages, spreadPages[0]?.index);
              }
            }}
          />
          <PageFeedbackMenu book={book} targets={pageFeedbackTargets} onBookUpdated={setBook} />
          <button
            className={`btn flex items-center gap-1.5 px-3 py-1.5 text-sm ${bookmarkedSpread === spread ? 'btn-gold' : 'btn-ghost'}`}
            onClick={toggleBookmark}
            title={t('reader.bookmarkTooltip')}
            aria-label={t('reader.bookmarkTooltip')}
            aria-pressed={bookmarkedSpread === spread}
          >
            <Bookmark className={`h-4 w-4 ${bookmarkedSpread === spread ? 'fill-current' : ''}`} aria-hidden="true" />
            {bookmarkedSpread === spread ? t('reader.saved') : null}
          </button>
          <button
            className="btn btn-ghost px-3 py-1.5 text-sm"
            title={t('reader.fontSmallerTooltip')}
            aria-label={t('reader.fontSmallerTooltip')}
            onClick={() => setFontScale((v) => Math.max(0.8, +(v - 0.1).toFixed(2)))}
          >
            A−
          </button>
          <button
            className="btn btn-ghost px-3 py-1.5 text-sm"
            title={t('reader.fontLargerTooltip')}
            aria-label={t('reader.fontLargerTooltip')}
            onClick={() => setFontScale((v) => Math.min(1.6, +(v + 0.1).toFixed(2)))}
          >
            A+
          </button>
          <button
            className="btn btn-gold flex items-center gap-1.5 px-3 py-1.5 text-sm"
            title={t('library.downloadPdf')}
            aria-label={t('library.downloadPdf')}
            disabled={exporting}
            onClick={() => void exportPdf()}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {exporting ? t('reader.savingPdf') : t('library.pdf')}
          </button>
        </div>
      </div>

      {/* Physical open book spread stays dir="ltr" structurally so left/right leaves match physical geometry */}
      <div className="book-stage flex min-h-0 flex-1 items-center justify-center" dir="ltr">
        <div className="book-shell" style={shellStyle}>
          <div className="leaf leaf-left">
            <BookSheet {...sheetProps} sheet={leftSheet} />
          </div>
          <div className="leaf leaf-right">
            <BookSheet {...sheetProps} sheet={rightSheet} />
          </div>
          <div className="spine" />
          {flip ? (
            <div
              className="flip-leaf"
              style={{
                left: leafSide === 'left' ? 0 : undefined,
                right: leafSide === 'right' ? 0 : undefined,
                transformOrigin: origin,
                transform: `rotateY(${turned ? angle : 0}deg)`,
              }}
            >
              <div className="flip-face">
                <BookSheet {...sheetProps} sheet={leafFront} />
                <div className="flip-shadow" />
              </div>
              <div className="flip-face flip-back">
                <BookSheet {...sheetProps} sheet={leafBack} />
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {showRatingCard ? (
        <section
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
          className="card pop-in mx-auto w-full max-w-2xl shrink-0 px-4 py-3 text-start"
          aria-label={t('reader.rateTitle')}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold text-ink">{t('reader.rateTitle')}</h2>
              <p className="text-xs font-semibold text-ink-muted">{t('reader.rateSubtitle')}</p>
            </div>
            <button
              type="button"
              onClick={dismissRatingCard}
              disabled={ratingBusy}
              className="btn btn-ghost p-1"
              aria-label={t('reader.rateDismiss')}
              title={t('reader.rateDismiss')}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {FEEDBACK_RATINGS.map((rating) => {
              const active = ratingChoice === rating;
              return (
                <button
                  key={rating}
                  type="button"
                  disabled={ratingBusy}
                  aria-pressed={active}
                  onClick={() => setRatingChoice(rating)}
                  className={`flex items-center gap-1.5 rounded-xl border-2 px-3 py-1.5 text-xs font-extrabold transition-colors ${
                    active
                      ? 'border-purple bg-purple/10 text-ink'
                      : 'border-ink/25 bg-surface text-ink-muted hover:border-ink'
                  }`}
                >
                  <span aria-hidden="true">{renderRatingIcon(rating)}</span>
                  <span>{t(`reader.rating.${rating}` as TranslationKey)}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5">
            {RATING_FEEDBACK_TAGS.map((tag) => {
              const active = ratingTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  disabled={ratingBusy}
                  aria-pressed={active}
                  onClick={() => toggleRatingTag(tag)}
                  className={`rounded-full border-2 px-2.5 py-0.5 text-[11px] font-bold transition-colors ${
                    active
                      ? 'border-purple bg-purple/10 text-ink'
                      : 'border-ink/25 bg-surface text-ink-muted hover:border-ink'
                  }`}
                >
                  {t(`feedback.tag.${tag}` as TranslationKey)}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={ratingNote}
              onChange={(event) => setRatingNote(event.target.value.slice(0, 500))}
              maxLength={500}
              disabled={ratingBusy}
              placeholder={t('reader.rateNotePlaceholder')}
              className="field min-w-0 flex-1 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => void submitRating()}
              disabled={!ratingChoice || ratingBusy}
              className="btn btn-primary flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              {ratingBusy ? t('reader.rateSending') : t('reader.rateSubmit')}
            </button>
          </div>
        </section>
      ) : null}

      {/* Physical page-turn bar stays dir="ltr" so the left arrow is always on the physical left */}
      <div className="flex items-center justify-center gap-4" dir="ltr">
        <button
          className="btn btn-ghost px-5 py-2"
          disabled={leftDisabled}
          onClick={leftAction}
          aria-label={t('reader.turnLeft')}
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <div className="flex gap-1.5" dir={rtl ? 'rtl' : 'ltr'}>
          {Array.from({ length: totalSpreads }, (_, index) => (
            <button
              key={index}
              aria-label={t('reader.spreadAria', { n: index + 1 })}
              onClick={() => {
              if (flip) return;
              readAloud.stop();
              setSpread(index);
            }}
              className={`h-2 rounded-full transition-all ${index === spread ? 'w-6 bg-gold' : 'w-2 bg-ink/20 hover:bg-purple'}`}
            />
          ))}
        </div>
        <button
          className="btn btn-ghost px-5 py-2"
          disabled={rightDisabled}
          onClick={rightAction}
          aria-label={t('reader.turnRight')}
        >
          <ArrowRight className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {fullscreen ? (
        <FullScreenReader
          book={book}
          sheets={sheets}
          startIndex={
            bookmarkedSpread !== null
              ? Math.min(sheets.length - 1, 2 * bookmarkedSpread)
              : Math.min(sheets.length - 1, 2 * spread)
          }
          fontScale={fontScale}
          onFontScale={setFontScale}
          onBookUpdated={setBook}
          onReadAloudUsed={() => {
            usedReadAloudRef.current = true;
          }}
          onClose={() => setFullscreen(false)}
        />
      ) : null}
    </div>
  );
}
