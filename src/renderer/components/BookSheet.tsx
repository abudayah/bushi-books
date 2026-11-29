import type { CSSProperties } from 'react';
import {
  resolveIllustrationFrequency,
  resolvePageLayout,
  shouldIllustratePage,
} from '../../shared/creative';
import { formatLabel } from '../../shared/limits';
import { genreLabel, type Book, type BookPage } from '../../shared/types';
import { useI18n } from '../i18n';
import { imageUrl } from '../lib/api';

export type Sheet = { kind: 'cover' } | { kind: 'title' } | { kind: 'page'; page: BookPage };

export function buildSheets(book: Book): Sheet[] {
  return [{ kind: 'cover' }, { kind: 'title' }, ...book.pages.map((page) => ({ kind: 'page' as const, page }))];
}

export type ReaderTheme = 'paper' | 'cozy';

type VisualPageLayout =
  | 'text-only'
  | 'picture-book'
  | 'chapter-opener'
  | 'illustration-left'
  | 'illustration-right'
  | 'comic';

function chooseVisualLayout(book: Book, page: BookPage, hasArtOrPending: boolean): VisualPageLayout {
  const resolved = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
  if (resolved === 'comic-book' || book.format === 'graphic' || page.panels.length > 0) {
    return 'comic';
  }
  if (!hasArtOrPending) return 'text-only';
  if (resolved === 'picture-book') return 'picture-book';
  if (resolved === 'chapter-book') {
    return page.index === 1 || page.index % 4 === 1 ? 'chapter-opener' : 'illustration-right';
  }
  if (page.index === 1 || Boolean(page.title && page.index % 5 === 1)) return 'chapter-opener';
  if (page.index % 2 === 0) return 'illustration-right';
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

function Illustration({
  book,
  page,
  pendingLabel,
  className = '',
}: {
  book: Book;
  page: BookPage;
  pendingLabel: string;
  className?: string;
}) {
  const src = imageUrl(book.id, page.image);
  return (
    <div className={`page-illustration relative overflow-hidden rounded-[1.15rem] border-2 border-ink ${className}`}>
      {src ? (
        <img
          src={src}
          alt={page.title || `Illustration for page ${page.index}`}
          className="h-full w-full object-cover"
          draggable={false}
        />
      ) : (
        <div className="flex h-full min-h-40 w-full items-center justify-center bg-subtle text-sm font-semibold text-ink-muted">
          {pendingLabel}
        </div>
      )}
    </div>
  );
}

export function BookSheet({ book, sheet, theme, fontScale }: Props) {
  const { t } = useI18n();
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
      <div
        dir={rtl ? 'rtl' : 'ltr'}
        className={`book-title-page flex h-full w-full flex-col items-center justify-center gap-3 px-8 text-center ${dark ? 'paper-cozy' : 'paper'}`}
      >
        <span className={`text-lg tracking-[0.4em] ${dark ? 'text-night-line' : 'text-purple'}`}>✦ ✧ ✦</span>
        <h2
          className={`story-text font-bold leading-snug ${dark ? 'text-canvas' : 'text-ink'} ${rtl ? 'arabic' : ''}`}
          style={{ fontSize: `clamp(1.5rem, 4vw, ${2.05 * fontScale}rem)` }}
        >
          {book.title}
        </h2>
        <p className={`font-bold ${dark ? 'text-night-line' : 'text-purple-dark'}`} style={{ fontSize: `${1 * fontScale}rem` }}>
          {rtl ? `بقلم ${book.author}` : `Written by ${book.author}`}
        </p>
        <div className="my-2 h-0.5 w-24 bg-gold" />
        <p className={`text-xs font-semibold ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          {genreLabel(book.genre, book.language)} · {formatLabel(book.format, book.language)} ·{' '}
          {rtl ? `${book.pageCount} صفحة · العمر ${book.age}` : `${book.pageCount} pages · Ages ${book.age}`}
        </p>
        <img src="./icon.png" alt="" className="mt-3 h-12 w-12 rounded-xl border-2 border-ink" />
      </div>
    );
  }

  const page = sheet.page;
  const src = imageUrl(book.id, page.image);
  const resolvedLayout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
  const resolvedFreq = resolveIllustrationFrequency(book.illustrationFrequency, resolvedLayout);
  const awaitingArt =
    !src &&
    book.status === 'generating' &&
    shouldIllustratePage(page.index, book.pageCount, resolvedFreq);
  const hasArtOrPending = Boolean(src) || awaitingArt;
  const layout = chooseVisualLayout(book, page, hasArtOrPending);
  const paragraphs = splitParagraphs(page.text);
  const chapterLabel = rtl ? `الفصل ${page.index}` : `Chapter ${page.index}`;

  if (layout === 'text-only') {
    return (
      <div
        className={`reading-page ${dark ? 'paper-cozy' : 'paper'}`}
        dir={rtl ? 'rtl' : 'ltr'}
        style={{ '--page-scale': fontScale } as CSSProperties}
      >
        <div className="text-only-page">
          <div className="text-only-body">
            {page.index === 1 ? (
              <div className={`reading-kicker text-center ${dark ? 'text-night-line' : 'text-purple-dark'}`}>
                {chapterLabel}
              </div>
            ) : null}
            {page.title ? (
              <h3
                className={`story-text reading-heading text-center ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}
              >
                {page.title}
              </h3>
            ) : null}
            <div className="chapter-rule">
              <span>✦</span>
            </div>
            <div className="reading-prose mx-auto">
              {paragraphs.map((para, idx) => (
                <StoryText key={idx} text={para} rtl={rtl} className={idx === 0 ? 'drop-cap' : ''} />
              ))}
            </div>
          </div>
        </div>
        <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          <span>{book.title}</span>
          <span>{page.index}</span>
        </div>
      </div>
    );
  }

  if (layout === 'picture-book') {
    return (
      <div
        className={`reading-page ${dark ? 'paper-cozy' : 'paper'}`}
        dir={rtl ? 'rtl' : 'ltr'}
        style={{ '--page-scale': fontScale } as CSSProperties}
      >
        <div className="picture-book-page">
          <div className="picture-book-art">
            <Illustration book={book} page={page} pendingLabel={t('reader.illustrationPending')} />
          </div>
          <div className="picture-book-copy">
            {page.title ? (
              <h3 className={`story-text page-title font-bold ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>
                {page.title}
              </h3>
            ) : null}
            <div className="mt-1 space-y-1">
              {paragraphs.map((para, idx) => (
                <StoryText key={idx} text={para} rtl={rtl} className="text-center" />
              ))}
            </div>
          </div>
        </div>
        <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          <span>{book.title}</span>
          <span>{page.index}</span>
        </div>
      </div>
    );
  }

  if (layout === 'chapter-opener') {
    return (
      <div
        className={`reading-page chapter-opener ${dark ? 'paper-cozy' : 'paper'}`}
        dir={rtl ? 'rtl' : 'ltr'}
        style={{ '--page-scale': fontScale } as CSSProperties}
      >
        <div className="chapter-art">
          <Illustration book={book} page={page} pendingLabel={t('reader.illustrationPending')} />
        </div>
        <div className="chapter-copy">
          <div className={`reading-kicker ${dark ? 'text-night-line' : 'text-purple-dark'}`}>{chapterLabel}</div>
          {page.title ? (
            <h3 className={`story-text reading-heading ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>
              {page.title}
            </h3>
          ) : null}
          <div className="chapter-rule">
            <span>✦</span>
          </div>
          <StoryText text={paragraphs[0] ?? page.text} rtl={rtl} className="drop-cap" />
          {paragraphs.length > 1 ? <StoryText text={paragraphs.slice(1).join(' ')} rtl={rtl} /> : null}
        </div>
        <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          <span>{book.title}</span>
          <span>{page.index}</span>
        </div>
      </div>
    );
  }

  if (layout === 'comic') {
    const gridClass = page.panels.length === 3 ? 'comic-grid comic-grid-3' : 'comic-grid';
    return (
      <div
        className={`comic-page ${dark ? 'paper-cozy' : 'paper'}`}
        dir={rtl ? 'rtl' : 'ltr'}
        style={{ '--page-scale': fontScale } as CSSProperties}
      >
        {page.title ? (
          <h3 className={`story-text comic-title ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic text-right' : ''}`}>
            {page.title}
          </h3>
        ) : null}

        {/* Single composed multi-panel comic artwork in its own clean frame — zero text or buttons overlaid on art */}
        {hasArtOrPending ? (
          <div className="comic-artwork-frame">
            <Illustration book={book} page={page} pendingLabel={t('reader.illustrationPending')} />
          </div>
        ) : null}

        {page.panels.length > 0 ? (
          <div className={gridClass}>
            {page.panels.map((panel, index) => (
              <div key={index} className="comic-panel">
                {panel.caption ? <p className={`comic-caption ${rtl ? 'arabic' : ''}`}>{panel.caption}</p> : null}
                {panel.text ? (
                  <div className="comic-bubble">
                    {panel.speaker ? <span className="comic-speaker">{panel.speaker}</span> : null}
                    <p className={`story-text panel-text ${rtl ? 'arabic' : ''}`}>{panel.text}</p>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <div className="reading-prose mx-auto pt-1">
            <StoryText text={page.text} rtl={rtl} />
          </div>
        )}

        <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          <span>{book.title}</span>
          <span>{page.index}</span>
        </div>
      </div>
    );
  }

  const imageRight = layout === 'illustration-right';
  return (
    <div className={`reading-page ${dark ? 'paper-cozy' : 'paper'} ${rtl ? 'rtl-page' : ''}`} dir={rtl ? 'rtl' : 'ltr'}>
      <div
        className={`reading-page-inner spread-layout ${imageRight ? 'image-right' : 'image-left'}`}
        style={{ '--page-scale': fontScale } as CSSProperties}
      >
        <div className="story-column">
          {page.title ? (
            <h3 className={`story-text page-title reading-heading ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>
              {page.title}
            </h3>
          ) : null}
          <div className="chapter-rule">
            <span>✦</span>
          </div>
          <div className="reading-prose">
            {paragraphs.map((para, idx) => (
              <StoryText key={idx} text={para} rtl={rtl} className={idx === 0 ? 'drop-cap' : ''} />
            ))}
          </div>
        </div>
        <Illustration
          book={book}
          page={page}
          pendingLabel={t('reader.illustrationPending')}
          className="story-illustration"
        />
        <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          <span>{book.title}</span>
          <span>{page.index}</span>
        </div>
      </div>
    </div>
  );
}
