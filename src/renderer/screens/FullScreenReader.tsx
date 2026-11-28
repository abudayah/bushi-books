import { useCallback, useEffect, useState } from 'react';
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
  const chrome = cozy
    ? 'btn btn-ghost'
    : 'btn border border-[#c9b8e8] bg-white/80 text-[#4a3a6b] hover:bg-white';
  const arrow = cozy
    ? 'text-lav-soft hover:bg-lav/10'
    : 'text-[#5b4a7a] hover:bg-[#d9c9f0]/60';

  return (
    <div className={`fixed inset-0 z-50 flex flex-col ${cozy ? 'bg-[#12081f]' : 'bg-[#efe4cd]'}`}>
      <div className={`flex items-center gap-2 px-5 py-3 ${cozy ? 'text-lav-soft' : 'text-[#4a3a6b]'}`}>
        <span className="flex-1 truncate text-sm font-semibold">{book.title}</span>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={() => onFontScale(Math.max(0.8, +(fontScale - 0.15).toFixed(2)))}>
          A−
        </button>
        <span className="w-12 text-center text-xs tabular-nums">{Math.round(fontScale * 100)}%</span>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={() => onFontScale(Math.min(2.2, +(fontScale + 0.15).toFixed(2)))}>
          A+
        </button>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={() => onTheme(cozy ? 'paper' : 'cozy')}>
          {cozy ? '📄 Warm Cream' : '🌙 Dark Cozy'}
        </button>
        <button className={`${chrome} px-3 py-1 text-sm`} onClick={onClose}>
          ✕ Esc
        </button>
      </div>

      <div className="flex min-h-0 flex-1 items-stretch gap-2 px-4 pb-4">
        <button
          className={`w-16 shrink-0 rounded-2xl text-3xl opacity-60 transition hover:opacity-100 disabled:opacity-10 ${arrow}`}
          disabled={index === 0}
          onClick={() => step(rtl ? 1 : -1)}
          aria-label={rtl ? 'Next page' : 'Previous page'}
        >
          {rtl ? '›' : '‹'}
        </button>

        <div className="group relative mx-auto min-w-0 max-w-4xl flex-1 overflow-hidden rounded-2xl shadow-2xl">
          <BookSheet
            book={book}
            sheet={sheet}
            theme={theme}
            fontScale={fontScale * 1.35}
            busy={busy}
            fit="contain"
            onRegenerate={onRegenerate}
          />
        </div>

        <button
          className={`w-16 shrink-0 rounded-2xl text-3xl opacity-60 transition hover:opacity-100 disabled:opacity-10 ${arrow}`}
          disabled={index >= sheets.length - 1}
          onClick={() => step(rtl ? -1 : 1)}
          aria-label={rtl ? 'Previous page' : 'Next page'}
        >
          {rtl ? '‹' : '›'}
        </button>
      </div>

      <div className={`pb-3 text-center text-xs ${cozy ? 'text-lav-soft/60' : 'text-[#6b5b8a]'}`}>
        {index + 1} / {sheets.length} · use ← → to turn, Esc to exit
      </div>
    </div>
  );
}