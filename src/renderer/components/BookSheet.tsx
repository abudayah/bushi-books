import type { CSSProperties } from 'react';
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
}

function splitParagraphs(text: string): string[] {
  const parts = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [text];
}

export function BookSheet({ book, sheet, theme, fontScale }: Props) {
  const rtl = book.language === 'ar';
  const dark = theme === 'cozy';

  if (!sheet) {
    return <div className={`h-full w-full ${dark ? 'paper-cozy' : 'paper'}`} />;
  }

  // Pure, clean cover artwork — ZERO text or buttons overlaid on top of the cover.
  if (sheet.kind === 'cover') {
    const src = imageUrl(book.id, book.cover);
    return (
      <div className="relative h-full w-full overflow-hidden bg-subtle">
        {src ? (
          <img src={src} alt={book.title} className="h-full w-full object-cover" draggable={false} />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-subtle text-6xl">📖</div>
        )}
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
          className={`story-text font-bold leading-snug ${dark ? 'text-canvas' : 'text-ink'} ${rtl ? 'arabic' : ''}`}
          style={{ fontSize: `${1.55 * fontScale}rem` }}
        >
          {book.title}
        </h2>
        <p className={`font-bold ${dark ? 'text-night-line' : 'text-purple-dark'}`} style={{ fontSize: `${1 * fontScale}rem` }}>
          {rtl ? `بقلم ${book.author}` : `Written by ${book.author}`}
        </p>
        <div className="my-2 h-0.5 w-24 bg-gold" />
        <p className={`text-xs font-semibold ${dark ? 'text-night-line' : 'text-ink-muted'}`} dir="ltr">
          {GENRE_LABELS[book.genre]} · {formatLabel(book.format)} · {book.pageCount} pages · Ages {book.age}
        </p>
        <img src="./icon.png" alt="" className="mt-3 h-12 w-12 rounded-xl border-2 border-ink" />
      </div>
    );
  }

  const page = sheet.page;
  const src = imageUrl(book.id, page.image);
  const paragraphs = splitParagraphs(page.text);

  return (
    <div className="@container h-full w-full" style={{ '--page-scale': fontScale } as CSSProperties}>
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        className={`relative flex h-full w-full flex-col @3xl:flex-row ${dark ? 'paper-cozy' : 'paper'}`}
      >
        <div
          className={`relative m-3 h-[42%] shrink-0 overflow-hidden rounded-xl border-2 border-ink @3xl:m-5 @3xl:aspect-square @3xl:h-auto @3xl:w-[46%] @3xl:self-center ${dark ? 'bg-night-2' : 'bg-subtle'}`}
        >
          {src ? (
            <img src={src} alt={page.title} className="h-full w-full object-cover" draggable={false} />
          ) : (
            <div className={`flex h-full w-full items-center justify-center text-xs font-semibold ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
              Illustration coming soon
            </div>
          )}
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-6 pb-8 pt-3 @3xl:justify-center @3xl:px-9 @3xl:py-8">
          {page.title ? (
            <h3
              className={`story-text page-title mb-3 shrink-0 font-bold ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic text-right' : 'text-left'}`}
            >
              {page.title}
            </h3>
          ) : null}

          {page.panels.length > 0 ? (
            <div className="space-y-2.5">
              {page.panels.map((panel, index) => (
                <div
                  key={index}
                  className={`rounded-xl border-2 px-3.5 py-2 ${dark ? 'border-night-line/60 bg-night-2' : 'border-ink/25 bg-surface'}`}
                >
                  {panel.caption ? (
                    <p className={`mb-1 text-[0.75em] italic opacity-75 ${rtl ? 'arabic story-text' : ''}`}>{panel.caption}</p>
                  ) : null}
                  {panel.speaker ? (
                    <span className={`mb-0.5 block text-[0.7em] font-bold uppercase tracking-wider ${dark ? 'text-night-line' : 'text-purple-dark'}`}>
                      {panel.speaker}
                    </span>
                  ) : null}
                  <p className={`story-text panel-text ${rtl ? 'arabic' : ''}`}>{panel.text}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className={`space-y-3 ${rtl ? 'text-right' : 'text-left'}`}>
              {paragraphs.map((para, idx) => (
                <p key={idx} className={`story-text page-prose ${rtl ? 'arabic' : ''}`}>
                  {para}
                </p>
              ))}
            </div>
          )}
        </div>

        <div className={`absolute bottom-2.5 end-5 text-xs font-bold ${dark ? 'text-night-line' : 'text-purple-dark'}`}>
          {page.index}
        </div>
      </div>
    </div>
  );
}
