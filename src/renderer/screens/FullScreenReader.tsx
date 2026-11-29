import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { navDelta, readerNav } from '../../shared/readerNav';
import type { Book } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { BookSheet, type ReaderTheme, type Sheet } from '../components/BookSheet';

interface Props {
  book: Book;
  sheets: Sheet[];
  startIndex: number;
  theme: ReaderTheme;
  fontScale: number;
  onTheme: (theme: ReaderTheme) => void;
  onFontScale: (scale: number) => void;
  onClose: () => void;
}

export function FullScreenReader({
  book,
  sheets,
  startIndex,
  theme,
  fontScale,
  onTheme,
  onFontScale,
  onClose,
}: Props) {
  const [index, setIndex] = useState(startIndex);
  const [speaking, setSpeaking] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [selectedWord, setSelectedWord] = useState('');
  const [wordExplanation, setWordExplanation] = useState('');
  const [explainingWord, setExplainingWord] = useState(false);
  const rtl = book.language === 'ar';
  const bookmarkKey = `bushi-books:bookmark:${book.id}`;

  const step = useCallback(
    (delta: number) => {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      setIndex((current) => Math.min(sheets.length - 1, Math.max(0, current + delta)));
    },
    [sheets.length],
  );

  useEffect(() => {
    try {
      const spreadIndex = Math.max(0, Math.floor((index - 2) / 2));
      setBookmarked(window.localStorage.getItem(bookmarkKey) === String(spreadIndex));
    } catch {
      setBookmarked(false);
    }
  }, [bookmarkKey, index]);

  useEffect(() => {
    return () => window.speechSynthesis.cancel();
  }, []);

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
      setWordExplanation(errorMessage(error));
    } finally {
      setExplainingWord(false);
    }
  }, [index, rtl, selectedWord, sheets]);

  const captureSelection = useCallback(() => {
    const value = window.getSelection()?.toString().trim() ?? '';
    const words = value.split(/\s+/).filter(Boolean);
    setSelectedWord(words.length === 1 ? value.slice(0, 48) : '');
    if (words.length !== 1) setWordExplanation('');
  }, []);

  const toggleReadAloud = useCallback(() => {
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const currentSheet = sheets[index] ?? null;
    const page = currentSheet?.kind === 'page' ? currentSheet.page : null;
    if (!page) return;
    const text = [page.title, page.text, ...page.panels.map((panel) => [panel.speaker, panel.text, panel.caption].filter(Boolean).join(': '))]
      .filter(Boolean)
      .join('\n');
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = rtl ? 'ar' : 'en-US';
    utterance.rate = 0.9;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }, [index, rtl, sheets, speaking]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowRight') step(rtl ? -1 : 1);
      else if (event.key === 'ArrowLeft') step(rtl ? 1 : -1);
      else if (event.key === '+' || event.key === '=') onFontScale(Math.min(2.2, +(fontScale + 0.15).toFixed(2)));
      else if (event.key === '-') onFontScale(Math.max(0.8, +(fontScale - 0.15).toFixed(2)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, rtl, onClose, onFontScale, fontScale]);

  const sheet = sheets[index] ?? null;
  const cozy = theme === 'cozy';
  const nav = readerNav(index, sheets.length, rtl);
  const chrome = cozy
    ? 'btn border-night-line bg-night-2 text-canvas shadow-[0_3px_0_#C4B5FD]'
    : 'btn border-ink bg-surface text-ink shadow-[0_3px_0_#2D1B4E]';
  const arrow = cozy ? 'text-canvas hover:bg-night-2' : 'text-ink hover:bg-subtle';

  return createPortal(
    <div className={`fixed inset-0 z-50 flex flex-col ${cozy ? 'bg-night' : 'bg-cream'}`}>
      <div className={`flex items-center gap-2 px-5 py-3 ${cozy ? 'text-canvas' : 'text-ink'}`}>
        <div className="reader-progress" aria-hidden="true">
          <div className={`reader-progress-fill ${cozy ? 'reader-progress-fill-cozy' : ''}`} style={{ width: `${((index + 1) / sheets.length) * 100}%` }} />
        </div>
        <span className="flex-1 truncate text-sm font-semibold" dir={rtl ? 'rtl' : 'ltr'}>
          {book.title}
        </span>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={() => onFontScale(Math.max(0.8, +(fontScale - 0.15).toFixed(2)))}>
          A−
        </button>
        <span className="w-12 text-center text-xs tabular-nums">{Math.round(fontScale * 100)}%</span>
        <span className="hidden w-16 text-center text-xs font-bold tabular-nums sm:inline">{index + 1} / {sheets.length}</span>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={() => onFontScale(Math.min(2.2, +(fontScale + 0.15).toFixed(2)))}>
          A+
        </button>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={toggleBookmark} title="Bookmark current page">
          {bookmarked ? '🔖 Saved' : '🔖 Bookmark'}
        </button>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={toggleReadAloud} title="Read current page aloud">
          {speaking ? '⏹ Stop' : '🔊 Read aloud'}
        </button>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={() => onTheme(cozy ? 'paper' : 'cozy')}>
          {cozy ? '📄 Cream' : '🌙 Night'}
        </button>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={onClose}>
          ✕ Esc
        </button>
      </div>

      <div className="flex min-h-0 flex-1 items-stretch gap-2 px-4 pb-4">
        <button
          className={`w-16 shrink-0 rounded-2xl text-2xl font-bold opacity-80 transition hover:opacity-100 disabled:opacity-15 ${arrow}`}
          disabled={nav.left.disabled}
          onClick={() => step(navDelta(nav.left.action))}
          aria-label="Turn page left"
        >
          ←
        </button>

        <div
          className={`relative mx-auto min-w-0 max-w-5xl flex-1 overflow-hidden rounded-2xl border-[2.5px] ${cozy ? 'border-night-line shadow-[0_8px_0_#C4B5FD]' : 'border-ink shadow-[0_8px_0_#2D1B4E]'}`}
          onMouseUp={captureSelection}
          onTouchEnd={captureSelection}
        >
          <BookSheet book={book} sheet={sheet} theme={theme} fontScale={fontScale * 1.25} />
        </div>

        {selectedWord ? (
          <div className={`absolute bottom-14 left-1/2 z-10 w-[min(30rem,calc(100%-8rem))] -translate-x-1/2 rounded-2xl border-2 p-3 shadow-[0_5px_0_#2D1B4E] ${cozy ? 'border-night-line bg-night-2 text-canvas' : 'border-ink bg-surface text-ink'}`}>
            <div className="flex items-center gap-2">
              <span className="flex-1 text-sm font-bold">“{selectedWord}”</span>
              <button className={`${chrome} px-3 py-1 text-xs`} disabled={explainingWord} onClick={() => void explainSelection()}>
                {explainingWord ? 'Thinking…' : '✨ Explain'}
              </button>
              <button className={`${chrome} px-2 py-1 text-xs`} onClick={() => { setSelectedWord(''); setWordExplanation(''); }} aria-label="Close vocabulary helper">✕</button>
            </div>
            {wordExplanation ? <p className={`mt-2 text-xs leading-5 ${cozy ? 'text-canvas' : 'text-ink-muted'}`}>{wordExplanation}</p> : null}
          </div>
        ) : null}

        <button
          className={`w-16 shrink-0 rounded-2xl text-2xl font-bold opacity-80 transition hover:opacity-100 disabled:opacity-15 ${arrow}`}
          disabled={nav.right.disabled}
          onClick={() => step(navDelta(nav.right.action))}
          aria-label="Turn page right"
        >
          →
        </button>
      </div>

      <div className={`pb-3 text-center text-xs font-semibold ${cozy ? 'text-night-line' : 'text-ink-muted'}`}>
        {index + 1} / {sheets.length} · use ← → to turn · Esc to exit
      </div>
    </div>,
    document.body,
  );
}
