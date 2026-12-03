import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Sparkles,
  X,
} from 'lucide-react';
import { DEFAULT_TTS_SPEED, DEFAULT_TTS_VOICE } from '../../shared/catalog';
import { formatErrorForUser } from '../../shared/errors';
import { extractSheetTargets } from '../../shared/readerFeedback';
import { formatSheetLocation, keyTurnDelta, navDelta, readerNav, type SheetRef } from '../../shared/readerNav';
import type { Book } from '../../shared/types';
import { BookSheet, type Sheet } from '../components/BookSheet';
import { PageFeedbackMenu } from '../components/PageFeedbackMenu';
import { ReadAloudControls } from '../components/ReadAloudControls';
import { useI18n } from '../i18n';
import { api, formatNumber } from '../lib/api';
import { useReadAloud } from '../lib/useReadAloud';
import { useApp } from '../state/AppContext';

interface Props {
  book: Book;
  sheets: Sheet[];
  startIndex: number;
  fontScale: number;
  onFontScale: (scale: number) => void;
  onBookUpdated?: (book: Book) => void;
  onReadAloudUsed?: () => void;
  onClose: () => void;
}

export function FullScreenReader({
  book,
  sheets,
  startIndex,
  fontScale,
  onFontScale,
  onBookUpdated,
  onReadAloudUsed,
  onClose,
}: Props) {
  const { config, accessState, capabilities, aiPrompt, requestAi, reportAiError } = useApp();
  const { t, lang } = useI18n();
  const [index, setIndex] = useState(startIndex);
  const [bookmarked, setBookmarked] = useState(false);
  const [selectedWord, setSelectedWord] = useState('');
  const [wordExplanation, setWordExplanation] = useState('');
  const [explainingWord, setExplainingWord] = useState(false);
  const readAloud = useReadAloud(book, {
    aiEnabled: accessState === 'activated' && capabilities.canUseReadAloud,
    voice: config?.reading.voice ?? DEFAULT_TTS_VOICE,
    speed: config?.reading.speed ?? DEFAULT_TTS_SPEED,
    onPageStart: (page) => {
      const sheetIndex = sheets.findIndex((candidate) => candidate.kind === 'page' && candidate.page.index === page.index);
      if (sheetIndex >= 0) setIndex(sheetIndex);
    },
  });
  const rtl = book.language === 'ar';
  const bookmarkKey = `bushi-books:bookmark:${book.id}`;

  const step = useCallback(
    (delta: number) => {
      readAloud.stop();
      setIndex((current) => Math.min(sheets.length - 1, Math.max(0, current + delta)));
    },
    [readAloud, sheets.length],
  );

  useEffect(() => {
    try {
      const spreadIndex = Math.max(0, Math.floor((index - 2) / 2));
      setBookmarked(window.localStorage.getItem(bookmarkKey) === String(spreadIndex));
    } catch {
      setBookmarked(false);
    }
  }, [bookmarkKey, index]);

  const handleClose = useCallback(() => {
    readAloud.stop();
    onClose();
  }, [onClose, readAloud]);

  const toggleBookmark = useCallback(() => {
    const spread = Math.max(0, Math.floor((index - 2) / 2));
    if (bookmarked) {
      window.localStorage.removeItem(bookmarkKey);
      setBookmarked(false);
    } else {
      window.localStorage.setItem(bookmarkKey, String(spread));
      setBookmarked(true);
    }
  }, [bookmarkKey, bookmarked, index]);

  const explainSelection = useCallback(async () => {
    if (!selectedWord) return;
    if (!requestAi('explainWord')) return;
    setExplainingWord(true);
    setWordExplanation('');
    try {
      const currentSheet = sheets[index] ?? null;
      const page = currentSheet?.kind === 'page' ? currentSheet.page : null;
      const context = page ? `${page.title}\n${page.text}` : '';
      const result = await api.invoke('reader:explainWord', {
        word: selectedWord,
        context,
        language: rtl ? 'ar' : 'en',
      });
      setWordExplanation(result.explanation);
    } catch (error) {
      if (!reportAiError('explainWord', error)) {
        setWordExplanation(formatErrorForUser(error, { developerMode: capabilities.developerModeEnabled, translate: t }));
      }
    } finally {
      setExplainingWord(false);
    }
  }, [index, rtl, selectedWord, sheets, requestAi, reportAiError, capabilities.developerModeEnabled, t]);

  const captureSelection = useCallback(() => {
    const value = window.getSelection()?.toString().trim() ?? '';
    const words = value.split(/\s+/).filter(Boolean);
    setSelectedWord(words.length === 1 ? value.slice(0, 48) : '');
    if (words.length !== 1) setWordExplanation('');
  }, []);

  const toggleReadAloud = useCallback(() => {
    const currentSheet = sheets[index] ?? null;
    const page = currentSheet?.kind === 'page' ? currentSheet.page : null;
    if (readAloud.status !== 'idle') {
      readAloud.stop();
      return;
    }
    if (!page) return;
    if (!requestAi('readAloud')) return;
    onReadAloudUsed?.();
    readAloud.togglePages(book.pages, page.index);
  }, [index, readAloud, sheets, book.pages, requestAi, onReadAloudUsed]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (aiPrompt) return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const delta = keyTurnDelta(event.key, rtl);
      if (event.key === 'Escape') handleClose();
      else if (delta !== null) step(delta);
      else if (event.key === '+' || event.key === '=') onFontScale(Math.min(2.2, +(fontScale + 0.15).toFixed(2)));
      else if (event.key === '-') onFontScale(Math.max(0.8, +(fontScale - 0.15).toFixed(2)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aiPrompt, step, rtl, handleClose, onFontScale, fontScale]);

  const sheet = sheets[index] ?? null;
  const pageFeedbackTargets = useMemo(
    () => extractSheetTargets(sheet, Boolean(book.cover.file)),
    [sheet, book.cover.file],
  );
  const nav = readerNav(index, sheets.length, rtl);
  const sheetRef: SheetRef | null = sheet
    ? sheet.kind === 'page'
      ? { kind: 'page', pageIndex: sheet.page.index }
      : { kind: sheet.kind }
    : null;
  const pageLabel = formatSheetLocation(sheetRef, book.pageCount, {
    cover: t('reader.coverLabel'),
    title: t('reader.titlePageLabel'),
    pageOfTotal: (current, total) =>
      t('reader.pageOfTotal', { current: formatNumber(current, lang), total: formatNumber(total, lang) }),
  });
  const readAloudDisabled = sheet?.kind !== 'page' && readAloud.status === 'idle';
  const readAloudHint = readAloudDisabled ? t('reader.readAloudDisabledNoPage') : t('reader.readAloudTooltip');
  const chrome = 'btn border-ink bg-surface text-ink shadow-ink-sm';
  const arrow = 'text-ink hover:bg-subtle';

  return createPortal(
    <div className="fixed inset-0 z-[45] flex flex-col bg-cream">
      {/* Physical left padding keeps macOS traffic lights clear of the book title in LTR and RTL. */}
      <div
        className={`flex flex-wrap items-center gap-2 px-5 py-3 ${api.platform === 'darwin' ? 'pl-24' : ''} text-ink`}
      >
        <div className="reader-progress" dir={rtl ? 'rtl' : 'ltr'} aria-hidden="true">
          <div
            className="reader-progress-fill"
            style={{ width: `${((index + 1) / sheets.length) * 100}%` }}
          />
        </div>
        <span className="flex-1 truncate text-sm font-semibold" dir="auto">
          {book.title}
        </span>
        <button
          className={`${chrome} px-3 py-1 text-sm`}
          title={t('reader.fontSmallerTooltip')}
          aria-label={t('reader.fontSmallerTooltip')}
          onClick={() => onFontScale(Math.max(0.8, +(fontScale - 0.15).toFixed(2)))}
        >
          A−
        </button>
        <span className="w-12 text-center text-xs tabular-nums">{formatNumber(Math.round(fontScale * 100), lang)}%</span>
        <span className="hidden min-w-20 text-center text-xs font-bold tabular-nums sm:inline">
          {pageLabel}
        </span>
        <button
          className={`${chrome} px-3 py-1 text-sm`}
          title={t('reader.fontLargerTooltip')}
          aria-label={t('reader.fontLargerTooltip')}
          onClick={() => onFontScale(Math.min(2.2, +(fontScale + 0.15).toFixed(2)))}
        >
          A+
        </button>
        <button
          className={`${chrome} flex items-center gap-1.5 px-3 py-1 text-sm`}
          onClick={toggleBookmark}
          title={t('reader.bookmarkTooltip')}
          aria-label={t('reader.bookmarkTooltip')}
          aria-pressed={bookmarked}
        >
          <Bookmark className={`h-4 w-4 ${bookmarked ? 'fill-current' : ''}`} aria-hidden="true" />
          {bookmarked ? t('reader.saved') : t('reader.bookmark')}
        </button>
        <ReadAloudControls
          status={readAloud.status}
          disabled={readAloudDisabled}
          hint={readAloudHint}
          language={book.language}
          onToggle={toggleReadAloud}
          chromeClass={chrome}
        />
        <PageFeedbackMenu
          book={book}
          targets={pageFeedbackTargets}
          onBookUpdated={(updated) => onBookUpdated?.(updated)}
          chromeClass={chrome}
        />
        <button
          className={`${chrome} flex items-center gap-1.5 px-3 py-1 text-sm`}
          title={t('reader.exitTooltip')}
          aria-label={t('reader.exitTooltip')}
          onClick={handleClose}
        >
          <X className="h-4 w-4" aria-hidden="true" />
          {t('reader.exitEsc')}
        </button>
      </div>

      {/* Physical stage stays dir="ltr" so the left arrow sits on the left and the right arrow on the right */}
      <div className="flex min-h-0 flex-1 items-stretch gap-2 px-4 pb-4" dir="ltr">
        <button
          className={`flex w-16 shrink-0 items-center justify-center rounded-2xl opacity-80 transition hover:opacity-100 disabled:opacity-15 ${arrow}`}
          disabled={nav.left.disabled}
          onClick={() => step(navDelta(nav.left.action))}
          aria-label={t('reader.turnLeft')}
        >
          <ArrowLeft className="h-7 w-7" aria-hidden="true" />
        </button>

        <div
          className={`relative mx-auto min-w-0 max-w-5xl flex-1 overflow-hidden rounded-2xl border-[2.5px] ${
            'border-ink shadow-ink-lg'
          }`}
          onMouseUp={captureSelection}
          onTouchEnd={captureSelection}
        >
          <BookSheet book={book} sheet={sheet} fontScale={fontScale * 1.25} />
        </div>

        {selectedWord ? (
          <div
            className={`absolute bottom-14 left-1/2 z-10 w-[min(30rem,calc(100%-8rem))] -translate-x-1/2 rounded-2xl border-2 p-3 shadow-ink-md ${
              'border-ink bg-surface text-ink'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="flex-1 text-sm font-bold">“{selectedWord}”</span>
              <button
                className={`${chrome} flex items-center gap-1.5 px-3 py-1 text-xs`}
                disabled={explainingWord}
                onClick={() => void explainSelection()}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {explainingWord ? t('reader.thinking') : t('reader.explain')}
              </button>
              <button
                className={`${chrome} px-2 py-1 text-xs`}
                onClick={() => {
                  setSelectedWord('');
                  setWordExplanation('');
                }}
                aria-label={t('reader.closeVocab')}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            {wordExplanation ? (
              <p className="mt-2 text-xs leading-5 text-ink-muted">{wordExplanation}</p>
            ) : null}
          </div>
        ) : null}

        <button
          className={`flex w-16 shrink-0 items-center justify-center rounded-2xl opacity-80 transition hover:opacity-100 disabled:opacity-15 ${arrow}`}
          disabled={nav.right.disabled}
          onClick={() => step(navDelta(nav.right.action))}
          aria-label={t('reader.turnRight')}
        >
          <ArrowRight className="h-7 w-7" aria-hidden="true" />
        </button>
      </div>

      <div className="pb-3 text-center text-xs font-semibold text-ink-muted">
        {t('reader.fsFooter', { pageLabel })}
      </div>
    </div>,
    document.body,
  );
}
