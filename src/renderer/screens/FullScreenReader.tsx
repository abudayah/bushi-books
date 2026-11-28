import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { localizeDigits } from '../../shared/limits';
import { navDelta, readerNav, type NavAction } from '../../shared/readerNav';
import type { Book } from '../../shared/types';
import { BookSheet, type ReaderTheme, type Sheet } from '../components/BookSheet';

interface Props {
  book: Book;
  sheets: Sheet[];
  startIndex: number;
  theme: ReaderTheme;
  fontScale: number;
  busy: boolean;
  onTheme: (theme: ReaderTheme) => void;
  onFontScale: (scale: number) => void;
  onClose: () => void;
  onRegenerate: (pageIndex: number | null) => void;
}

export function FullScreenReader({
  book,
  sheets,
  startIndex,
  theme,
  fontScale,
  busy,
  onTheme,
  onFontScale,
  onClose,
  onRegenerate,
}: Props) {
  const [index, setIndex] = useState(startIndex);
  const rtl = book.language === 'ar';

  const step = useCallback(
    (delta: number) => setIndex((current) => Math.min(sheets.length - 1, Math.max(0, current + delta))),
    [sheets.length],
  );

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
  const navLabel = (action: NavAction) =>
    rtl ? (action === 'next' ? 'الصفحة التالية' : 'الصفحة السابقة') : action === 'next' ? 'Next page' : 'Previous page';

  return createPortal(
    <div className={`fixed inset-0 z-50 flex flex-col ${cozy ? 'bg-night' : 'bg-cream'}`}>
      <div className={`flex items-center gap-2 px-5 py-3 ${cozy ? 'text-canvas' : 'text-ink'}`}>
        <span className="flex-1 truncate text-sm font-semibold" dir={rtl ? 'rtl' : 'ltr'}>
          {book.title}
        </span>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={() => onFontScale(Math.max(0.8, +(fontScale - 0.15).toFixed(2)))}>
          A−
        </button>
        <span className="w-12 text-center text-xs tabular-nums">{Math.round(fontScale * 100)}%</span>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={() => onFontScale(Math.min(2.2, +(fontScale + 0.15).toFixed(2)))}>
          A+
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
          className={`w-16 shrink-0 rounded-2xl text-3xl opacity-80 transition hover:opacity-100 disabled:opacity-15 ${arrow}`}
          disabled={nav.left.disabled}
          onClick={() => step(navDelta(nav.left.action))}
          aria-label={navLabel(nav.left.action)}
        >
          ‹
        </button>

        <div
          className={`group relative mx-auto min-w-0 max-w-5xl flex-1 overflow-hidden rounded-2xl border-[2.5px] ${cozy ? 'border-night-line shadow-[0_8px_0_#C4B5FD]' : 'border-ink shadow-[0_8px_0_#2D1B4E]'}`}
        >
          <BookSheet
            book={book}
            sheet={sheet}
            theme={theme}
            fontScale={fontScale * 1.25}
            busy={busy}
            onRegenerate={onRegenerate}
          />
        </div>

        <button
          className={`w-16 shrink-0 rounded-2xl text-3xl opacity-80 transition hover:opacity-100 disabled:opacity-15 ${arrow}`}
          disabled={nav.right.disabled}
          onClick={() => step(navDelta(nav.right.action))}
          aria-label={navLabel(nav.right.action)}
        >
          ›
        </button>
      </div>

      <div className={`pb-3 text-center text-xs font-semibold ${cozy ? 'text-night-line' : 'text-ink-muted'}`}>
        {rtl
          ? `${localizeDigits(index + 1, 'ar')} / ${localizeDigits(sheets.length, 'ar')} · استخدم ← → للتقليب، Esc للخروج`
          : `${index + 1} / ${sheets.length} · use ← → to turn, Esc to exit`}
      </div>
    </div>,
    document.body,
  );
}