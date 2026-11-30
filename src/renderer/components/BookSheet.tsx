import type { CSSProperties } from 'react';
import { BookOpen, Sparkle } from 'lucide-react';
import {
  resolveIllustrationFrequency,
  resolvePageLayout,
  shouldIllustratePage,
} from '../../shared/creative';
import { chapterNumberForPage, defaultPageLayout, formatLabel, formatPageCount } from '../../shared/limits';
import { genreLabel, type Book, type BookPage, type Panel } from '../../shared/types';
import { useI18n } from '../i18n';
import { formatNumber, imageUrl } from '../lib/api';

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
  const altText = page.image.prompt?.trim() || page.title || `Illustration for page ${page.index}`;
  return (
    <div className={`page-art-frame ${className}`}>
      {src ? (
        <img
          src={src}
          alt={altText}
          loading="lazy"
          decoding="async"
          className="page-art-img"
          draggable={false}
        />
      ) : (
        <div className="page-art-missing">{pendingLabel}</div>
      )}
    </div>
  );
}

function ComicDeck({ panels, rtl, dark }: { panels: Panel[]; rtl: boolean; dark: boolean }) {
  const deckGrid = panels.length === 2 || panels.length === 4 ? 'comic-deck-two' : '';
  return (
    <div className={`comic-deck ${deckGrid} ${dark ? 'comic-deck-cozy' : ''}`} dir={rtl ? 'rtl' : 'ltr'}>
      {panels.map((panel, index) => (
        <div key={index} className="comic-card">
          <div className="comic-card-head">
            <span className="comic-num">{index + 1}</span>
            {panel.speaker ? (
              <span className={`comic-speaker-pill ${rtl ? 'arabic' : ''}`}>
                <bdi>{panel.speaker}</bdi>
              </span>
            ) : null}
            {panel.sfx ? (
              <span className={`comic-sfx-tag ${rtl ? 'arabic' : ''}`}>
                <bdi>{panel.sfx}</bdi>
              </span>
            ) : null}
          </div>
          {panel.caption ? <p className={`comic-caption-bar ${rtl ? 'arabic' : ''}`}>{panel.caption}</p> : null}
          {panel.text ? (
            <div className="comic-speech">
              <p className={`story-text panel-text ${rtl ? 'arabic' : ''}`}>{panel.text}</p>
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function PageCopy({
  page,
  rtl,
  dark,
  dropCap,
}: {
  page: BookPage;
  rtl: boolean;
  dark: boolean;
  dropCap: boolean;
}) {
  if (page.panels.length > 0) {
    return <ComicDeck panels={page.panels} rtl={rtl} dark={dark} />;
  }
  const paragraphs = splitParagraphs(page.text);
  return (
    <div className="reading-prose">
      {paragraphs.map((para, idx) => (
        <StoryText key={idx} text={para} rtl={rtl} className={dropCap && idx === 0 && !rtl ? 'drop-cap' : ''} />
      ))}
    </div>
  );
}

export function BookSheet({ book, sheet, theme, fontScale }: Props) {
  const { t } = useI18n();
  const rtl = book.language === 'ar';
  const dark = theme === 'cozy';
  const paperClass = dark ? 'paper-cozy' : 'paper';

  if (!sheet) return <div className={`h-full w-full ${paperClass}`} />;

  if (sheet.kind === 'cover') {
    const src = imageUrl(book.id, book.cover);
    const coverAlt = book.cover.prompt?.trim() || book.title;
    return (
      <div className={`cover-sheet flex h-full w-full items-center justify-center p-3 ${paperClass}`}>
        {src ? (
          <img
            src={src}
            alt={coverAlt}
            className="page-art-img max-h-full max-w-full"
            draggable={false}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-2xl border-2 border-ink bg-subtle">
            <BookOpen className="h-16 w-16 text-ink-muted" aria-hidden="true" />
          </div>
        )}
      </div>
    );
  }

  if (sheet.kind === 'title') {
    const bookLang = book.language;
    return (
      <div
        lang={bookLang}
        dir={rtl ? 'rtl' : 'ltr'}
        className={`book-title-page flex h-full w-full flex-col items-center justify-center gap-3 px-8 text-center ${paperClass}`}
      >
        <span className={`flex items-center gap-3 ${dark ? 'text-night-line' : 'text-purple'}`} aria-hidden="true">
          <Sparkle className="h-4 w-4" />
          <Sparkle className="h-3 w-3" />
          <Sparkle className="h-4 w-4" />
        </span>
        <h2
          dir="auto"
          className={`story-text font-bold leading-snug ${dark ? 'text-canvas' : 'text-ink'} ${rtl ? 'arabic' : ''}`}
          style={{ fontSize: `clamp(1.5rem, 4vw, ${2.05 * fontScale}rem)` }}
        >
          <bdi>{book.title}</bdi>
        </h2>
        <p
          className={`font-bold ${dark ? 'text-night-line' : 'text-purple-dark'}`}
          style={{ fontSize: `${1 * fontScale}rem` }}
        >
          {rtl ? (
            <>
              بقلم <bdi>{book.author}</bdi>
            </>
          ) : (
            <>
              Written by <bdi>{book.author}</bdi>
            </>
          )}
        </p>
        <div className="my-2 h-0.5 w-24 bg-gold" />
        <p className={`text-xs font-semibold ${dark ? 'text-night-line' : 'text-ink-muted'}`}>
          {genreLabel(book.genre, book.language)} · {formatLabel(book.format, book.language)} ·{' '}
          {formatPageCount(book.pageCount, book.language)} ·{' '}
          {rtl ? `العمر ${formatNumber(book.age, 'ar')}` : `Ages ${formatNumber(book.age, 'en')}`}
        </p>
        <img src="./icon.png" alt="" className="mt-3 h-12 w-12 rounded-xl border-2 border-ink" />
      </div>
    );
  }

  const page = sheet.page;
  const layout = defaultPageLayout(book, page);
  const src = imageUrl(book.id, page.image);
  const resolvedBookLayout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
  const resolvedFreq = resolveIllustrationFrequency(book.illustrationFrequency, resolvedBookLayout);
  const awaitingArt =
    !src &&
    book.status === 'generating' &&
    shouldIllustratePage(page.index, book.pageCount, resolvedFreq);
  const hasArtOrPending = Boolean(src) || awaitingArt;
  const pendingLabel = t('reader.illustrationPending');
  const scaleStyle = { '--page-scale': fontScale } as CSSProperties;
  const footer = (
    <div className={`reading-footer ${dark ? 'text-night-line' : 'text-ink-muted'}`} dir={rtl ? 'rtl' : 'ltr'}>
      <span>
        <bdi>{book.title}</bdi>
      </span>
      <span>{formatNumber(page.index, book.language)}</span>
    </div>
  );

  // Clean text-only page when illustration frequency skipped this page (zero broken placeholder box)
  if (!hasArtOrPending && layout !== 'comic-strip') {
    const chapterNum = chapterNumberForPage(book, page);
    return (
      <div className={`sheet-host reading-page ${paperClass}`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={scaleStyle}>
        <div className="text-only-page">
          <div className="text-only-body">
            {page.index === 1 || layout === 'chapter-opener' ? (
              <div className={`reading-kicker text-center ${dark ? 'text-night-line' : 'text-purple-dark'}`}>
                {rtl ? `الفصل ${chapterNum}` : `Chapter ${chapterNum}`}
              </div>
            ) : null}
            {page.title ? (
              <h3
                className={`story-text reading-heading text-center ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}
              >
                <bdi>{page.title}</bdi>
              </h3>
            ) : null}
            <div className="chapter-rule">
              <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <PageCopy page={page} rtl={rtl} dark={dark} dropCap={page.index === 1 || layout === 'chapter-opener'} />
          </div>
        </div>
        {footer}
      </div>
    );
  }

  if (layout === 'comic-strip') {
    return (
      <div className={`sheet-host reading-page layout-comic-strip ${paperClass}`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={scaleStyle}>
        <div className="comic-strip-inner">
          {page.title ? (
            <h3 className={`story-text comic-title ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic text-right' : ''}`}>
              <bdi>{page.title}</bdi>
            </h3>
          ) : null}
          {hasArtOrPending ? (
            <Illustration book={book} page={page} pendingLabel={pendingLabel} className="comic-art-frame" />
          ) : null}
          <div className="comic-body-area">
            {page.panels.length > 0 ? (
              <ComicDeck panels={page.panels} rtl={rtl} dark={dark} />
            ) : (
              <div className="comic-fallback-copy">
                <PageCopy page={page} rtl={rtl} dark={dark} dropCap={false} />
              </div>
            )}
          </div>
        </div>
        {footer}
      </div>
    );
  }

  if (resolvedBookLayout === 'picture-book' && !page.layout) {
    const paragraphs = splitParagraphs(page.text);
    return (
      <div className={`sheet-host reading-page ${paperClass}`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={scaleStyle}>
        <div className="picture-book-page">
          <div className="picture-book-art">
            <Illustration book={book} page={page} pendingLabel={pendingLabel} />
          </div>
          <div className="picture-book-copy">
            {page.title ? (
              <h3 className={`story-text page-title font-bold ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>
                <bdi>{page.title}</bdi>
              </h3>
            ) : null}
            <div className="mt-1 space-y-1">
              {paragraphs.map((para, idx) => (
                <StoryText key={idx} text={para} rtl={rtl} className="text-center" />
              ))}
            </div>
          </div>
        </div>
        {footer}
      </div>
    );
  }

  if (layout === 'chapter-opener') {
    const chapterNum = chapterNumberForPage(book, page);
    return (
      <div className={`sheet-host reading-page layout-chapter-opener ${paperClass}`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={scaleStyle}>
        <div className="chapter-opener-inner">
          <Illustration book={book} page={page} pendingLabel={pendingLabel} className="chapter-art-frame" />
          <div className="chapter-copy">
            <div className={`reading-kicker ${dark ? 'text-night-line' : 'text-purple-dark'}`}>
              {rtl ? `الفصل ${chapterNum}` : `Chapter ${chapterNum}`}
            </div>
            {page.title ? (
              <h3 className={`story-text reading-heading ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>
                <bdi>{page.title}</bdi>
              </h3>
            ) : null}
            <div className="chapter-rule">
              <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <PageCopy page={page} rtl={rtl} dark={dark} dropCap />
          </div>
        </div>
        {footer}
      </div>
    );
  }

  if (layout === 'top-banner') {
    return (
      <div className={`sheet-host reading-page layout-top-banner ${paperClass}`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={scaleStyle}>
        <div className="top-banner-inner">
          <Illustration book={book} page={page} pendingLabel={pendingLabel} className="banner-art-frame" />
          <div className="banner-copy">
            {page.title ? (
              <h3 className={`story-text reading-heading ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>
                <bdi>{page.title}</bdi>
              </h3>
            ) : null}
            <div className="chapter-rule">
              <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <PageCopy page={page} rtl={rtl} dark={dark} dropCap={false} />
          </div>
        </div>
        {footer}
      </div>
    );
  }

  // split-left or split-right
  const isRight = layout === 'split-right';
  return (
    <div className={`sheet-host reading-page layout-${layout} ${paperClass}`} style={scaleStyle}>
      <div className={`split-inner ${isRight ? 'split-image-right' : 'split-image-left'}`} dir="ltr">
        <Illustration book={book} page={page} pendingLabel={pendingLabel} className="split-art-frame" />
        <div className="split-copy" lang={book.language} dir={rtl ? 'rtl' : 'ltr'}>
          {page.title ? (
            <h3 className={`story-text reading-heading ${dark ? 'text-night-line' : 'text-purple-dark'} ${rtl ? 'arabic' : ''}`}>
              <bdi>{page.title}</bdi>
            </h3>
          ) : null}
          <div className="chapter-rule">
            <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <PageCopy page={page} rtl={rtl} dark={dark} dropCap={false} />
        </div>
      </div>
      {footer}
    </div>
  );
}
