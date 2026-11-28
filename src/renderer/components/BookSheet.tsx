import type { CSSProperties } from 'react';
import { formatLabel, localizeDigits } from '../../shared/limits';
import { genreLabel, type Book, type BookPage } from '../../shared/types';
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
  onRegenerate?: (pageIndex: number | null) => void;
}

export function BookSheet({ book, sheet, theme, fontScale, busy, onRegenerate }: Props) {
  const rtl = book.language === 'ar';
  const dark = theme === 'cozy';

  if (!sheet) {
    return <div className={`h-full w-full ${dark ? 'paper-cozy' : 'paper'}`} />;
  }

  if (sheet.kind === 'cover') {
    const src = imageUrl(book.id, book.cover);
    return (
      <div className="relative h-full w-full overflow-hidden bg-subtle">
        {src ? (
          <img src={src} alt={book.title} className="h-full w-full object-cover" draggable={false} />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-subtle text-6xl">📖</div>
        )}
        <div className="absolute inset-x-0 top-0 bg-ink/80 px-6 py-4 text-center" dir={rtl ? 'rtl' : 'ltr'}>
          <h1
            className={`story-text font-bold leading-tight text-surface ${rtl ? 'arabic' : ''}`}
            style={{ fontSize: `${1.6 * fontScale}rem` }}
          >
            {book.title}
          </h1>
          <p className="mt-1 text-sm font-bold text-gold">
            {rtl ? `بقلم ${book.author}` : `Written by ${book.author}`}
          </p>
        </div>
        <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 px-6 pb-6">
          <span className="chip chip-gold">{formatLabel(book.format, book.language)}</span>
          {book.cover.source === 'placeholder' ? (
            <span className="rounded-full border-2 border-ink bg-surface px-3 py-1 text-[10px] font-bold text-ink">
              {rtl ? 'رسم بديل — خدمة الصور غير متاحة' : 'Placeholder art — image API unavailable'}
            </span>
          ) : null}
          {onRegenerate ? (
            <button
              className="btn btn-ghost px-3 py-1 text-[11px]"
              disabled={busy}
              onClick={() => onRegenerate(null)}
            >
              {busy ? (rtl ? 'جارٍ الرسم…' : 'Painting…') : rtl ? '🎨 غلاف جديد' : '🎨 New cover'}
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
        <span className={`text-lg tracking-[0.4em] ${dark ? 'text-night-line' : 'text-purple'}`}>✦ ✧ ✦</span>
        <h2
          className={`story-text font-bold leading-tight ${dark ? 'text-canvas' : 'text-ink'} ${rtl ? 'arabic' : ''}`}
          style={{ fontSize: `${1.5 * fontScale}rem` }}
        >
          {book.title}
        </h2>
        <p className={`font-bold ${dark ? 'text-night-line' : 'text-purple-dark'}`} style={{ fontSize: `${1 * fontScale}rem` }}>
          {rtl ? `بقلم ${book.author}` : `Written by ${book.author}`}
        </p>
        <div className="my-2 h-0.5 w-24 bg-gold" />
        <p className={`text-xs font-semibold ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          {genreLabel(book.genre, book.language)} · {formatLabel(book.format, book.language)}
        </p>
        <p className={`text-xs font-semibold ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          {rtl
            ? `${localizeDigits(book.pageCount, 'ar')} صفحة · العمر ${localizeDigits(book.age, 'ar')}`
            : `${book.pageCount} pages · Ages ${book.age}`}
        </p>
        <img src="./icon.png" alt="" className="mt-3 h-12 w-12 rounded-xl border-2 border-ink" />
      </div>
    );
  }

  const page = sheet.page;
  const src = imageUrl(book.id, page.image);
  return (
    <div className="@container h-full w-full" style={{ '--page-scale': fontScale } as CSSProperties}>
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        className={`relative flex h-full w-full flex-col @3xl:flex-row ${dark ? 'paper-cozy' : 'paper'}`}
      >
        <div
          className={`relative m-3 h-[40%] shrink-0 overflow-hidden rounded-xl border-2 border-ink @3xl:m-4 @3xl:aspect-square @3xl:h-auto @3xl:w-[46%] @3xl:self-center ${dark ? 'bg-night-2' : 'bg-subtle'}`}
        >
          {src ? (
            <img src={src} alt={page.title} className="h-full w-full object-cover" draggable={false} />
          ) : (
            <div className={`flex h-full w-full items-center justify-center text-xs font-semibold ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
              {rtl ? 'الرسم قادم قريبًا' : 'Illustration coming soon'}
            </div>
          )}
          {page.image.source === 'placeholder' ? (
            <span className="absolute bottom-1.5 start-1.5 rounded-full border-2 border-ink bg-surface px-2 py-0.5 text-[9px] font-bold text-ink">
              {rtl ? 'رسم بديل' : 'placeholder art'}
            </span>
          ) : null}
          {onRegenerate ? (
            <button
              className="btn btn-ghost absolute end-1.5 top-1.5 px-2 py-1 text-[10px] opacity-0 transition group-hover:opacity-100"
              disabled={busy}
              onClick={() => onRegenerate(page.index)}
            >
              {busy ? '…' : '🎨'}
            </button>
          ) : null}
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-5 pb-6 pt-2 @3xl:justify-center @3xl:px-7 @3xl:pb-8 @3xl:pt-7">
          {page.title ? (
            <h3
              className={`story-text page-title mb-1.5 shrink-0 font-bold ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}
            >
              {page.title}
            </h3>
          ) : null}

          {page.panels.length > 0 ? (
            <div className="space-y-1.5">
              {page.panels.map((panel, index) => (
                <div
                  key={index}
                  className={`rounded-xl border-2 px-3 py-1.5 ${dark ? 'border-night-line/60 bg-night-2' : 'border-ink/30 bg-surface'}`}
                >
                  {panel.caption ? (
                    <p className={`mb-1 text-[0.7em] italic opacity-70 ${rtl ? 'arabic story-text' : ''}`}>{panel.caption}</p>
                  ) : null}
                  {panel.speaker ? (
                    <span className={`block text-[0.65em] font-bold uppercase tracking-wider ${dark ? 'text-night-line' : 'text-purple-dark'}`}>
                      {panel.speaker}
                    </span>
                  ) : null}
                  <p className={`story-text panel-text ${rtl ? 'arabic' : ''}`}>{panel.text}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className={`story-text page-prose whitespace-pre-line ${rtl ? 'arabic' : ''}`}>{page.text}</p>
          )}
        </div>

        <div className={`absolute bottom-2 end-5 text-xs font-bold ${dark ? 'text-night-line' : 'text-purple-dark'}`}>
          {localizeDigits(page.index, book.language)}
        </div>
      </div>
    </div>
  );
}