import type { CSSProperties } from 'react';
import { formatLabel } from '../../shared/limits';
import { GENRE_LABELS, type Book, type BookPage } from '../../shared/types';
import { imageUrl } from '../lib/api';

export type Sheet = { kind: 'cover' } | { kind: 'title' } | { kind: 'page'; page: BookPage };

export function buildSheets(book: Book): Sheet[] {
  return [{ kind: 'cover' }, { kind: 'title' }, ...book.pages.map((page) => ({ kind: 'page' as const, page }))];
}

export type ReaderTheme = 'paper' | 'cozy';

type PageLayout = 'chapter-opener' | 'illustration-left' | 'illustration-right' | 'full-bleed' | 'text-focus' | 'comic';

function pageLayout(book: Book, page: BookPage): PageLayout {
  if (book.format === 'graphic' || page.panels.length > 0) return 'comic';
  if (page.index === 1 || Boolean(page.title && page.index % 5 === 1)) return 'chapter-opener';
  if (page.index % 6 === 0) return 'full-bleed';
  if (page.index % 2 === 0) return 'illustration-right';
  if (page.index % 3 === 0) return 'text-focus';
  return 'illustration-left';
}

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

function StoryText({ text, rtl, className = '' }: { text: string; rtl: boolean; className?: string }) {
  return <p className={`story-text page-prose ${rtl ? 'arabic text-right' : ''} ${className}`}>{text}</p>;
}

function Illustration({ book, page, className = '' }: { book: Book; page: BookPage; className?: string }) {
  const src = imageUrl(book.id, page.image);
  return (
    <div className={`page-illustration relative overflow-hidden rounded-[1.15rem] border-2 border-ink ${className}`}>
      {src ? (
        <img src={src} alt={page.title || `Illustration for page ${page.index}`} className="h-full w-full object-cover" draggable={false} />
      ) : (
        <div className="flex h-full min-h-40 w-full items-center justify-center bg-subtle text-sm font-semibold text-ink-muted">
          Illustration coming soon
        </div>
      )}
    </div>
  );
}

function ChapterOrTextPage({
  book,
  page,
  dark,
  rtl,
  fontScale,
}: {
  book: Book;
  page: BookPage;
  dark: boolean;
  rtl: boolean;
  fontScale: number;
}) {
  const paragraphs = splitParagraphs(page.text);
  return (
    <div className={`reading-page ${dark ? 'paper-cozy' : 'paper'} ${rtl ? 'rtl-page' : ''}`} dir={rtl ? 'rtl' : 'ltr'} style={{ '--page-scale': fontScale } as CSSProperties}>
      <div className="reading-page-inner">
        <div className={`reading-kicker ${dark ? 'text-night-line' : 'text-purple-dark'}`}>
          {page.index === 1 ? 'Once upon a time' : `Chapter ${page.index}`}
        </div>
        {page.title ? (
          <h3
            className={`story-text page-title reading-heading ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}
            style={{ fontSize: `clamp(1.2rem, 2.7vw, ${1.65 * fontScale}rem)` }}
          >
            {page.title}
          </h3>
        ) : null}
        <div className="chapter-rule"><span>✦</span></div>
        <div className="reading-prose">
          {paragraphs.map((para, idx) => (
            <StoryText key={idx} text={para} rtl={rtl} className={idx === 0 ? 'drop-cap' : ''} />
          ))}
        </div>
        <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          <span>{book.title}</span><span>{page.index}</span>
        </div>
      </div>
    </div>
  );
}

export function BookSheet({ book, sheet, theme, fontScale }: Props) {
  const rtl = book.language === 'ar';
  const dark = theme === 'cozy';

  if (!sheet) return <div className={`h-full w-full ${dark ? 'paper-cozy' : 'paper'}`} />;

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
      <div dir={rtl ? 'rtl' : 'ltr'} className={`book-title-page flex h-full w-full flex-col items-center justify-center gap-3 px-8 text-center ${dark ? 'paper-cozy' : 'paper'}`}>
        <span className={`text-lg tracking-[0.4em] ${dark ? 'text-night-line' : 'text-purple'}`}>✦ ✧ ✦</span>
        <h2 className={`story-text font-bold leading-snug ${dark ? 'text-canvas' : 'text-ink'} ${rtl ? 'arabic' : ''}`} style={{ fontSize: `clamp(1.5rem, 4vw, ${2.05 * fontScale}rem)` }}>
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
  const layout = pageLayout(book, page);
  const src = imageUrl(book.id, page.image);
  const paragraphs = splitParagraphs(page.text);

  if (layout === 'chapter-opener') {
    return (
      <div className={`reading-page chapter-opener ${dark ? 'paper-cozy' : 'paper'}`} dir={rtl ? 'rtl' : 'ltr'} style={{ '--page-scale': fontScale } as CSSProperties}>
        <div className="chapter-art">
          <Illustration book={book} page={page} />
        </div>
        <div className="chapter-copy">
          <div className={`reading-kicker ${dark ? 'text-night-line' : 'text-purple-dark'}`}>Chapter {page.index}</div>
          {page.title ? <h3 className={`story-text reading-heading ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>{page.title}</h3> : null}
          <div className="chapter-rule"><span>✦</span></div>
          <StoryText text={paragraphs[0] ?? page.text} rtl={rtl} className="drop-cap" />
          {paragraphs.length > 1 ? <StoryText text={paragraphs.slice(1).join(' ')} rtl={rtl} /> : null}
        </div>
        <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`}><span>{book.title}</span><span>{page.index}</span></div>
      </div>
    );
  }

  if (layout === 'full-bleed') {
    return (
      <div className="relative h-full w-full overflow-hidden bg-ink">
        {src ? <img src={src} alt={page.title || `Page ${page.index}`} className="absolute inset-0 h-full w-full object-cover" draggable={false} /> : null}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink via-ink/90 to-transparent px-7 pb-7 pt-20">
          {page.title ? <h3 className={`story-text mb-2 text-xl font-bold text-canvas ${rtl ? 'arabic text-right' : ''}`}>{page.title}</h3> : null}
          <p className={`story-text text-sm leading-7 text-canvas/95 ${rtl ? 'arabic text-right' : ''}`}>{paragraphs.join(' ')}</p>
        </div>
        <span className="absolute bottom-3 end-5 text-xs font-bold text-canvas/70">{page.index}</span>
      </div>
    );
  }

  if (layout === 'text-focus') {
    return <ChapterOrTextPage book={book} page={page} dark={dark} rtl={rtl} fontScale={fontScale} />;
  }

  if (layout === 'comic') {
    return (
      <div className={`comic-page ${dark ? 'paper-cozy' : 'paper'}`} dir={rtl ? 'rtl' : 'ltr'} style={{ '--page-scale': fontScale } as CSSProperties}>
        {page.title ? <h3 className={`story-text comic-title ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic text-right' : ''}`}>{page.title}</h3> : null}
        <div className="comic-grid">
          {page.panels.length > 0 ? page.panels.map((panel, index) => (
            <div key={index} className="comic-panel">
              {src && index === 0 ? <img src={src} alt="" className="comic-panel-art" draggable={false} /> : null}
              <div className="comic-bubble">
                {panel.speaker ? <span className="comic-speaker">{panel.speaker}</span> : null}
                <p className={`story-text panel-text ${rtl ? 'arabic' : ''}`}>{panel.text}</p>
              </div>
              {panel.caption ? <p className={`comic-caption ${rtl ? 'arabic' : ''}`}>{panel.caption}</p> : null}
            </div>
          )) : (
            <div className="comic-splash">
              {src ? <img src={src} alt="" className="h-full w-full object-cover" draggable={false} /> : null}
              <div className="comic-splash-copy"><StoryText text={page.text} rtl={rtl} /></div>
            </div>
          )}
        </div>
        <div className="reading-footer"><span>Bushi Books</span><span>{page.index}</span></div>
      </div>
    );
  }

  const imageRight = layout === 'illustration-right';
  return (
    <div className={`reading-page ${dark ? 'paper-cozy' : 'paper'} ${rtl ? 'rtl-page' : ''}`} dir={rtl ? 'rtl' : 'ltr'}>
      <div className={`reading-page-inner spread-layout ${imageRight ? 'image-right' : 'image-left'}`} style={{ '--page-scale': fontScale } as CSSProperties}>
        <div className="story-column">
          {page.title ? <h3 className={`story-text page-title reading-heading ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>{page.title}</h3> : null}
          <div className="chapter-rule"><span>✦</span></div>
          <div className="reading-prose">
            {paragraphs.map((para, idx) => <StoryText key={idx} text={para} rtl={rtl} className={idx === 0 ? 'drop-cap' : ''} />)}
          </div>
        </div>
        <Illustration book={book} page={page} className="story-illustration" />
        <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`}><span>{book.title}</span><span>{page.index}</span></div>
      </div>
    </div>
  );
}
