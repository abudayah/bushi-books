import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Book } from '../../shared/types';
import { BookSheet, buildSheets, type ReaderTheme, type Sheet } from '../components/BookSheet';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useReadAloud } from '../lib/useReadAloud';
import { useApp } from '../state/AppContext';
import { FullScreenReader } from './FullScreenReader';

interface Props {
  bookId: string;
  onBack: () => void;
}

type FlipDir = 'next' | 'prev';

const FLIP_MS = 680;

export function ReaderScreen({ bookId, onBack }: Props) {
  const { config, notify } = useApp();
  const { t, isRtl: uiRtl } = useI18n();
  const [book, setBook] = useState<Book | null>(null);
  const [spread, setSpread] = useState(0);
  const [flip, setFlip] = useState<FlipDir | null>(null);
  const [turned, setTurned] = useState(false);
  const [theme, setTheme] = useState<ReaderTheme>('paper');
  const [fontScale, setFontScale] = useState(1);
  const [busy, setBusy] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const readAloud = useReadAloud(book, config);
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

  const load = useCallback(async () => {
    try {
      const loaded = await api.invoke('library:get', { id: bookId });
      if (!loaded) {
        notify(t('reader.toastNotFound'), 'bad');
        onBack();
        return;
      }
      setBook(loaded);
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  }, [bookId, notify, onBack, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    try {
      const value = window.localStorage.getItem(bookmarkKey);
      setBookmarkedSpread(value === null ? null : Number(value));
    } catch {
      setBookmarkedSpread(null);
    }
  }, [bookmarkKey]);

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

  const sheetAt = useCallback((index: number): Sheet | null => sheets[index] ?? null, [sheets]);
  const leftIndex = useCallback((s: number) => (rtl ? 2 * s + 1 : 2 * s), [rtl]);
  const rightIndex = useCallback((s: number) => (rtl ? 2 * s : 2 * s + 1), [rtl]);

  const go = useCallback(
    (dir: FlipDir) => {
      if (flip) return;
      const target = dir === 'next' ? spread + 1 : spread - 1;
      if (target < 0 || target >= totalSpreads) return;
      readAloud.stop();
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
    [flip, readAloud, spread, totalSpreads],
  );

  useEffect(() => {
    readAloud.stop();
  }, [spread, fullscreen, bookId, readAloud.stop]);

  const forward = useCallback(() => go('next'), [go]);
  const backward = useCallback(() => go('prev'), [go]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (fullscreen) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'ArrowRight') rtl ? backward() : forward();
      else if (event.key === 'ArrowLeft') rtl ? forward() : backward();
      else if (event.key.toLowerCase() === 'f') setFullscreen(true);
      else if (event.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [forward, backward, rtl, fullscreen, onBack]);

  const regenerate = async (pageIndex: number | null) => {
    setBusy(true);
    try {
      const updated = await api.invoke('library:regenerate', { bookId, pageIndex });
      setBook(updated);
      const usedPlaceholder =
        updated.pages.find((p) => p.index === pageIndex)?.image.source === 'placeholder' ||
        (pageIndex === null && updated.cover.source === 'placeholder');
      notify(usedPlaceholder ? t('reader.toastPlaceholderUsed') : t('reader.toastFreshArt'), usedPlaceholder ? 'info' : 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const exportPdf = async () => {
    setExporting(true);
    try {
      const result = await api.invoke('pdf:export', { bookId });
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
    aspectRatio: '1.44 / 1',
    height: '100%',
    maxWidth: '100%',
    '--paper-bg': theme === 'cozy' ? '#1F1336' : 'var(--color-cream)',
  } as CSSProperties;

  const sheetProps = { book, theme, fontScale };
  const spreadPages = [sheetAt(2 * spread), sheetAt(2 * spread + 1)]
    .filter((sheet): sheet is Extract<Sheet, { kind: 'page' }> => sheet?.kind === 'page')
    .map((sheet) => sheet.page);
  const leftAction = rtl ? forward : backward;
  const rightAction = rtl ? backward : forward;
  const leftDisabled = flip !== null || (rtl ? spread >= totalSpreads - 1 : spread === 0);
  const rightDisabled = flip !== null || (rtl ? spread === 0 : spread >= totalSpreads - 1);
  const backArrow = uiRtl ? '→' : '←';

  return (
    <div className="fade-in flex h-full flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="btn btn-ghost"
          onClick={() => {
            readAloud.stop();
            onBack();
          }}
        >
          {backArrow} {t('reader.bookshelf')}
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-extrabold text-ink" dir={rtl ? 'rtl' : 'ltr'}>
            {book.title}
          </h1>
          <p className="text-xs font-semibold text-ink-muted">
            {t('reader.spreadMeta', { author: book.author, current: spread + 1, total: totalSpreads })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {spread === 0 ? (
            <button
              className="btn btn-ghost px-3 py-1.5 text-sm"
              title={t('reader.regenCoverTooltip')}
              disabled={busy}
              onClick={() => void regenerate(null)}
            >
              {busy ? '…' : '🎨'}
            </button>
          ) : null}
          <button
            className={`btn px-3 py-1.5 text-sm ${readAloud.status !== 'idle' ? 'btn-gold' : 'btn-ghost'}`}
            disabled={spreadPages.length === 0 && readAloud.status === 'idle'}
            onClick={() => readAloud.togglePages(spreadPages)}
            title={t('reader.readAloudTooltip')}
          >
            {readAloud.status === 'loading'
              ? `⏳ ${t('reader.loadingAloud')}`
              : readAloud.status === 'playing'
                ? `⏹ ${t('reader.stopAloud')}`
                : `🔊 ${t('reader.readAloud')}`}
          </button>
          <button
            className={`btn px-3 py-1.5 text-sm ${bookmarkedSpread === spread ? 'btn-gold' : 'btn-ghost'}`}
            onClick={toggleBookmark}
            title={t('reader.bookmarkTooltip')}
          >
            {bookmarkedSpread === spread ? `🔖 ${t('reader.saved')}` : '🔖'}
          </button>
          <button
            className="btn btn-ghost px-3 py-1.5 text-sm"
            onClick={() => setFontScale((v) => Math.max(0.8, +(v - 0.1).toFixed(2)))}
          >
            A−
          </button>
          <button
            className="btn btn-ghost px-3 py-1.5 text-sm"
            onClick={() => setFontScale((v) => Math.min(1.6, +(v + 0.1).toFixed(2)))}
          >
            A+
          </button>
          <button
            className="btn btn-ghost px-3 py-1.5 text-sm"
            onClick={() => setTheme((value) => (value === 'paper' ? 'cozy' : 'paper'))}
          >
            {theme === 'paper' ? `🌙 ${t('reader.night')}` : `📄 ${t('reader.cream')}`}
          </button>
          <button className="btn btn-ghost px-3 py-1.5 text-sm" onClick={() => setFullscreen(true)}>
            ⛶ {t('reader.fullscreen')}
          </button>
          <button className="btn btn-gold px-3 py-1.5 text-sm" disabled={exporting} onClick={() => void exportPdf()}>
            {exporting ? t('reader.savingPdf') : `⬇ ${t('library.pdf')}`}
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

      {/* Physical page-turn bar stays dir="ltr" so ← is always on the physical left and → on the physical right */}
      <div className="flex items-center justify-center gap-4" dir="ltr">
        <button
          className="btn btn-ghost px-5 text-lg"
          disabled={leftDisabled}
          onClick={leftAction}
          aria-label={t('reader.turnLeft')}
        >
          ←
        </button>
        <div className="flex gap-1.5">
          {Array.from({ length: totalSpreads }, (_, index) => (
            <button
              key={index}
              aria-label={t('reader.spreadAria', { n: index + 1 })}
              onClick={() => !flip && setSpread(index)}
              className={`h-2 rounded-full transition-all ${index === spread ? 'w-6 bg-gold' : 'w-2 bg-ink/20 hover:bg-purple'}`}
            />
          ))}
        </div>
        <button
          className="btn btn-ghost px-5 text-lg"
          disabled={rightDisabled}
          onClick={rightAction}
          aria-label={t('reader.turnRight')}
        >
          →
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
          theme={theme}
          fontScale={fontScale}
          onTheme={setTheme}
          onFontScale={setFontScale}
          onClose={() => setFullscreen(false)}
        />
      ) : null}
    </div>
  );
}
