import { formatLabel } from '../../shared/limits';
import { GENRE_LABELS, type Book, type BookPage } from '../../shared/types';
import { imageUrl } from '../lib/api';

export type Sheet = { kind: 'cover' } | { kind: 'title' } | { kind: 'page'; page: BookPage };

export function buildSheets(book: Book): Sheet[] {
  return [{ kind: 'cover' }, { kind: 'title' }, ...book.pages.map((page) => ({ kind: 'page' as const, page }))];
}

export type ReaderTheme = 'paper' | 'cozy';

interface Props {
  book: Book;
  sheet: Sheet | null;
  theme: ReaderTheme;
  fontScale: number;
  busy?: boolean;
  fit?: 'cover' | 'contain';
  onRegenerate?: (pageIndex: number | null) => void;
}

export function BookSheet({ book, sheet, theme, fontScale, busy, fit = 'cover', onRegenerate }: Props) {
  const rtl = book.language === 'ar';
  const dark = theme === 'cozy';
  const objectFit = fit === 'contain' ? 'object-contain' : 'object-cover';

  if (!sheet) {
    return <div className={`h-full w-full ${dark ? 'paper-cozy' : 'paper'}`} />;
  }

  if (sheet.kind === 'cover') {
    const src = imageUrl(book.id, book.cover);
    return (
      <div className="relative h-full w-full overflow-hidden bg-ink">
        {src ? (
          <img src={src} alt={book.title} className={`h-full w-full ${objectFit}`} draggable={false} />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-lav/50 to-ink text-6xl">📖</div>
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-[#140B24]/80 via-transparent to-[#140B24]/92" />
        <div className="absolute inset-x-0 top-0 px-6 pt-8 text-center" dir={rtl ? 'rtl' : 'ltr'}>
          <h1
            className={`story-text font-bold leading-tight text-cream drop-shadow-[0_3px_10px_rgba(0,0,0,0.9)] ${rtl ? 'arabic' : ''}`}
            style={{ fontSize: `${1.6 * fontScale}rem` }}
          >
            {book.title}
          </h1>
          <p className="mt-2 text-sm font-semibold text-gold drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
            {rtl ? `بقلم ${book.author}` : `Written by ${book.author}`}
          </p>
        </div>
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 px-6 pb-6">
          <span className="chip chip-gold">{formatLabel(book.format)}</span>
          {book.cover.source === 'placeholder' ? (
            <span className="rounded-full bg-ink/85 px-3 py-1 text-[10px] font-bold text-gold">
              Placeholder art — image API unavailable
            </span>
          ) : null}
          {onRegenerate ? (
            <button
              className="btn btn-ghost px-3 py-1 text-[11px]"
              disabled={busy}
              onClick={() => onRegenerate(null)}
            >
              {busy ? 'Painting…' : '🎨 New cover'}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if (sheet.kind === 'title') {
    return (
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        className={`flex h-full w-full flex-col items-center justify-center gap-3 px-8 text-center ${dark ? 'paper-cozy' : 'paper'}`}
      >
        <span className="text-lg tracking-[0.4em] text-lav">✦ ✧ ✦</span>
        <h2
          className={`story-text font-bold leading-tight ${dark ? 'text-cream' : 'text-[#3B1D6E]'} ${rtl ? 'arabic' : ''}`}
          style={{ fontSize: `${1.5 * fontScale}rem` }}
        >
          {book.title}
        </h2>
        <p className="text-base font-semibold text-lav" style={{ fontSize: `${1 * fontScale}rem` }}>
          {rtl ? `بقلم ${book.author}` : `Written by ${book.author}`}
        </p>
        <div className="my-2 h-0.5 w-24 bg-gold" />
        <p className={`text-xs ${dark ? 'text-lav-soft/80' : 'text-[#6B5B8A]'}`}>
          {GENRE_LABELS[book.genre]} · {formatLabel(book.format)}
        </p>
        <p className={`text-xs ${dark ? 'text-lav-soft/80' : 'text-[#6B5B8A]'}`}>
          {rtl ? `${book.pageCount} صفحة · العمر ${book.age}` : `${book.pageCount} pages · Ages ${book.age}`}
        </p>
        <img src="./icon.png" alt="" className="mt-3 h-12 w-12 rounded-xl opacity-90" />
      </div>
    );
  }

  const page = sheet.page;
  const src = imageUrl(book.id, page.image);
  return (
    <div
      dir={rtl ? 'rtl' : 'ltr'}
      className={`relative flex h-full w-full flex-col ${dark ? 'paper-cozy' : 'paper'}`}
    >
      <div className={`relative m-3 mb-0 h-[46%] shrink-0 overflow-hidden rounded-lg shadow-lg ${dark ? 'bg-ink-3' : 'bg-[#2a1a4a]/90'}`}>
        {src ? (
          <img src={src} alt={page.title} className={`h-full w-full ${objectFit}`} draggable={false} />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-lav-soft/70">
            Illustration coming soon
          </div>
        )}
        {page.image.source === 'placeholder' ? (
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-ink/85 px-2 py-0.5 text-[9px] font-bold text-gold">
            placeholder art
          </span>
        ) : null}
        {onRegenerate ? (
          <button
            className="btn btn-ghost absolute right-1.5 top-1.5 px-2 py-1 text-[10px] opacity-0 transition group-hover:opacity-100"
            disabled={busy}
            onClick={() => onRegenerate(page.index)}
          >
            {busy ? '…' : '🎨'}
          </button>
        ) : null}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-3">
        {page.title ? (
          <h3
            className={`story-text mb-1.5 font-bold text-lav ${rtl ? 'arabic' : ''}`}
            style={{ fontSize: `${0.95 * fontScale}rem` }}
          >
            {page.title}
          </h3>
        ) : null}

        {page.panels.length > 0 ? (
          <div className="space-y-2">
            {page.panels.map((panel, index) => (
              <div
                key={index}
                className={`rounded-xl border px-3 py-2 ${dark ? 'border-lav/40 bg-ink/60' : 'border-[#3B1D6E]/30 bg-white/70'}`}
              >
                {panel.caption ? (
                  <p className={`mb-1 text-[0.7em] italic opacity-70 ${rtl ? 'arabic story-text' : ''}`}>{panel.caption}</p>
                ) : null}
                {panel.speaker ? (
                  <span className="block text-[0.65em] font-bold uppercase tracking-wider text-lav">{panel.speaker}</span>
                ) : null}
                <p className={`story-text ${rtl ? 'arabic' : ''}`} style={{ fontSize: `${0.92 * fontScale}rem` }}>
                  {panel.text}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p
            className={`story-text whitespace-pre-line ${rtl ? 'arabic' : ''}`}
            style={{ fontSize: `${1 * fontScale}rem` }}
          >
            {page.text}
          </p>
        )}
      </div>

      <div className={`px-5 pb-2 text-xs font-semibold text-lav ${rtl ? 'text-left' : 'text-right'}`}>
        {page.index}
      </div>
    </div>
  );
}