import type { CSSProperties } from 'react';
import { BookOpen, Sparkle } from 'lucide-react';
import {
  resolveIllustrationFrequency,
  resolvePageLayout,
  shouldIllustratePage,
} from '../../shared/creative';
import { chapterNumberForPage, defaultPageLayout, formatLabel, formatPageCount } from '../../shared/limits';
import { genreLabel, type Book, type BookPage, type Panel, type SceneVisual } from '../../shared/types';
import { bookThemeStyle, resolveBookTheme, themeMotifSvg } from '../../shared/bookThemes';
import { useI18n } from '../i18n';
import { formatNumber, imageUrl } from '../lib/api';

export type Sheet = { kind: 'cover' } | { kind: 'title' } | { kind: 'page'; page: BookPage };

export function buildSheets(book: Book): Sheet[] {
  return [{ kind: 'cover' }, { kind: 'title' }, ...book.pages.map((page) => ({ kind: 'page' as const, page }))];
}

interface Props {
  book: Book;
  sheet: Sheet | null;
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
  const src = imageUrl(book.id, page.image, book.updatedAt);
  const altText = page.image.prompt?.trim() || page.title || `Illustration for page ${page.index}`;
  const aspect = page.image.aspect?.replace(':', ' / ');
  return (
    <div
      className={`page-art-frame ${aspect ? 'page-art-hug' : ''} ${className}`}
      style={aspect ? { aspectRatio: aspect } : undefined}
    >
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

function ComicDeck({ panels, rtl }: { panels: Panel[]; rtl: boolean }) {
  const deckGrid = panels.length === 2 || panels.length === 4 ? 'comic-deck-two' : '';
  return (
    <div className={`comic-deck ${deckGrid}`} dir={rtl ? 'rtl' : 'ltr'}>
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

function sceneImage(book: Book, page: BookPage, visual: SceneVisual): { image: BookPage['image']; objectPosition?: string; scale?: number } | null {
  if (visual.kind === 'reuse-scene') {
    const source =
      book.pages.find((p) => p.index === visual.sourcePageIndex) ??
      (visual.sourcePageIndex > 0 ? book.pages[visual.sourcePageIndex - 1] : book.pages[0]);
    if (!source?.image.file) return null;
    const objectPosition =
      visual.focus === 'left' ? '18% center' :
      visual.focus === 'right' ? '82% center' :
      visual.focus === 'zoom-in' ? '50% center' : '50% center';
    return { image: source.image, objectPosition, scale: visual.focus === 'zoom-in' ? 1.18 : 1 };
  }
  return { image: page.image };
}

function SceneBlueprint({ book, page, fontScale, pendingLabel }: { book: Book; page: BookPage; fontScale: number; pendingLabel: string }) {
  const visual = page.visual;
  if (!visual) return null;
  const theme = resolveBookTheme(book.bookTheme, book.age);
  const themeStyle = bookThemeStyle(theme);
  const rtl = book.language === 'ar';
  const title = page.title ? <h3 className={`scene-title story-text ${rtl ? 'arabic' : ''}`}><bdi>{page.title}</bdi></h3> : null;
  const copy = <PageCopy page={page} rtl={rtl} dropCap={visual.kind === 'generated-full'} />;
  const text = page.text ? copy : null;
  const base = `scene-blueprint ${theme.textureClass}`;
  const style = { ...themeStyle, '--page-scale': fontScale } as CSSProperties;
  const imageData = sceneImage(book, page, visual);
  const imageSrc = imageData ? imageUrl(book.id, imageData.image, book.updatedAt) : null;
  const awaitingGeneratedArt =
    book.status === 'generating' &&
    imageSrc === null &&
    (visual.kind === 'generated-full' || visual.kind === 'generated-spot');
  const missingArt = (
    <div className={`scene-missing ${awaitingGeneratedArt ? 'scene-loading-shimmer' : ''}`}>
      {pendingLabel}
    </div>
  );

  if (visual.kind === 'generated-full') {
    const cinematic = page.visualIntensity === 'dramatic';
    return (
      <div className={`${base} ${cinematic ? 'scene-full-bleed' : 'scene-balanced'}`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={style}>
        {cinematic && imageSrc ? <img className="scene-full-bleed-art" src={imageSrc} alt={visual.prompt || page.title} draggable={false} /> : cinematic && awaitingGeneratedArt ? <div className="scene-missing scene-loading-shimmer scene-full-bleed-placeholder">{pendingLabel}</div> : null}
        {!cinematic ? (
          <div className="scene-balanced-grid">
            <div className="scene-art">{imageSrc ? <img src={imageSrc} alt={visual.prompt || page.title} draggable={false} /> : missingArt}</div>
            <div className="scene-copy">{title}{text}</div>
          </div>
        ) : (
          <div className="scene-full-bleed-copy">
            <div className="scene-scrim" />
            <div className="scene-copy scene-copy-over-art">{title}{text}</div>
          </div>
        )}
      </div>
    );
  }

  if (visual.kind === 'generated-spot') {
    return (
      <div className={`${base} scene-editorial`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={style}>
        <div className="scene-editorial-copy">{title}{text}</div>
        <div className="scene-spot-art">
          {imageSrc ? <img src={imageSrc} alt={visual.prompt || page.title} draggable={false} /> : missingArt}
        </div>
      </div>
    );
  }

  if (visual.kind === 'reuse-scene' && imageData && imageSrc) {
    return (
      <div className={`${base} scene-camera-pan`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={style}>
        <div className="scene-pan-art">
          <img
            src={imageSrc}
            alt={page.title || `Page ${page.index}`}
            draggable={false}
            style={{ objectPosition: imageData.objectPosition, transform: `scale(${imageData.scale ?? 1})` }}
          />
        </div>
        <div className="scene-dialogue-copy">{title}{text}</div>
      </div>
    );
  }

  if (visual.kind === 'typographic') {
    return (
      <div className={`${base} scene-typographic ${page.visualIntensity === 'dramatic' ? 'scene-typographic-dramatic' : ''}`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={style}>
        {themeMotif(theme)}
        <div className="scene-typographic-copy">
          {title}
          {visual.highlightText ? <div className="scene-highlight"><bdi>{visual.highlightText}</bdi></div> : null}
          {text}
        </div>
      </div>
    );
  }

  const ambientMood = visual.kind === 'ambient' ? visual.mood : 'quiet';
  return (
    <div className={`${base} scene-ambient scene-ambient-${ambientMood}`} lang={book.language} dir={rtl ? 'rtl' : 'ltr'} style={style}>
      {themeMotif(theme)}
      <div className="scene-ambient-copy">{title}{text}</div>
    </div>
  );
}

function themeMotif(theme: ReturnType<typeof resolveBookTheme>) {
  return <div className="scene-motif" aria-hidden="true" dangerouslySetInnerHTML={{ __html: themeMotifSvg(theme) }} />;
}

function PageCopy({
  page,
  rtl,
  dropCap,
}: {
  page: BookPage;
  rtl: boolean;
  dropCap: boolean;
}) {
  if (page.panels.length > 0) {
    return <ComicDeck panels={page.panels} rtl={rtl} />;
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

export function BookSheet({ book, sheet, fontScale }: Props) {
  const { t } = useI18n();
  const rtl = book.language === 'ar';
  const paperClass = 'paper';

  if (!sheet) return <div className={`h-full w-full ${paperClass}`} />;

  if (sheet.kind === 'cover') {
    const src = imageUrl(book.id, book.cover, book.updatedAt);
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
        <span className={`flex items-center gap-3 text-purple`} aria-hidden="true">
          <Sparkle className="h-4 w-4" />
          <Sparkle className="h-3 w-3" />
          <Sparkle className="h-4 w-4" />
        </span>
        <h2
          dir="auto"
          className={`story-text font-bold leading-snug text-ink ${rtl ? 'arabic' : ''}`}
          style={{ fontSize: `clamp(1.5rem, 4vw, ${2.05 * fontScale}rem)` }}
        >
          <bdi>{book.title}</bdi>
        </h2>
        <p
          className={`font-bold text-purple-dark`}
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
        <p className={`text-xs font-semibold text-ink-muted`}>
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
  const src = imageUrl(book.id, page.image, book.updatedAt);
  const resolvedBookLayout = resolvePageLayout(book.pageLayout, book.format, book.age, book.genre);
  const resolvedFreq = resolveIllustrationFrequency(book.illustrationFrequency, resolvedBookLayout);
  const awaitingArt =
    !src &&
    book.status === 'generating' &&
    shouldIllustratePage(page.index, book.pageCount, resolvedFreq);
  const hasArtOrPending = Boolean(src) || awaitingArt;
  const pendingLabel = t('reader.illustrationPending');
  const scaleStyle = { '--page-scale': fontScale } as CSSProperties;

  if (page.visual || page.image.file) {
    const visual = page.visual ?? { kind: 'generated-full' as const, prompt: page.image.prompt, aspectRatio: page.image.aspect };
    const scenePage = page.visual ? page : { ...page, visual, visualIntensity: page.visualIntensity ?? 'normal' as const };
    return <div className={`sheet-host reading-page ${paperClass}`}><SceneBlueprint book={book} page={scenePage} fontScale={fontScale} pendingLabel={pendingLabel} /></div>;
  }
  const footer = (
    <div className={`reading-footer text-ink-muted`} dir={rtl ? 'rtl' : 'ltr'}>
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
              <div className={`reading-kicker text-center text-purple-dark`}>
                {rtl ? `الفصل ${chapterNum}` : `Chapter ${chapterNum}`}
              </div>
            ) : null}
            {page.title ? (
              <h3
                className={`story-text reading-heading text-center text-purple-dark ${rtl ? 'arabic' : ''}`}
              >
                <bdi>{page.title}</bdi>
              </h3>
            ) : null}
            <div className="chapter-rule">
              <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <PageCopy page={page} rtl={rtl} dropCap={page.index === 1 || layout === 'chapter-opener'} />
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
            <h3 className={`story-text comic-title text-purple-dark ${rtl ? 'arabic text-right' : ''}`}>
              <bdi>{page.title}</bdi>
            </h3>
          ) : null}
          {hasArtOrPending ? (
            <Illustration book={book} page={page} pendingLabel={pendingLabel} className="comic-art-frame" />
          ) : null}
          <div className="comic-body-area">
            {page.panels.length > 0 ? (
              <ComicDeck panels={page.panels} rtl={rtl} />
            ) : (
              <div className="comic-fallback-copy">
                <PageCopy page={page} rtl={rtl} dropCap={false} />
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
              <h3 className={`story-text page-title font-bold text-purple-dark ${rtl ? 'arabic' : ''}`}>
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
            <div className={`reading-kicker text-purple-dark`}>
              {rtl ? `الفصل ${chapterNum}` : `Chapter ${chapterNum}`}
            </div>
            {page.title ? (
              <h3 className={`story-text reading-heading text-purple-dark ${rtl ? 'arabic' : ''}`}>
                <bdi>{page.title}</bdi>
              </h3>
            ) : null}
            <div className="chapter-rule">
              <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <PageCopy page={page} rtl={rtl} dropCap />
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
              <h3 className={`story-text reading-heading text-purple-dark ${rtl ? 'arabic' : ''}`}>
                <bdi>{page.title}</bdi>
              </h3>
            ) : null}
            <div className="chapter-rule">
              <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <PageCopy page={page} rtl={rtl} dropCap={false} />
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
            <h3 className={`story-text reading-heading text-purple-dark ${rtl ? 'arabic' : ''}`}>
              <bdi>{page.title}</bdi>
            </h3>
          ) : null}
          <div className="chapter-rule">
            <Sparkle className="h-3.5 w-3.5" aria-hidden="true" />
          </div>
          <PageCopy page={page} rtl={rtl} dropCap={false} />
        </div>
      </div>
      {footer}
    </div>
  );
}
