import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assetUrl } from '../../shared/ipc';
import { chapterNumberForPage, defaultPageLayout, formatLabel, formatPageCount } from '../../shared/limits';
import { genreLabel, type Book, type BookPage, type SceneVisual } from '../../shared/types';
import { resolveBookTheme, themeMotifSvg } from '../../shared/bookThemes';
import { escapeXml } from '../ai/placeholder';

const BUNDLED_FONTS = [
  { family: 'Fredoka', weight: 400, file: 'fredoka-400.woff2' },
  { family: 'Fredoka', weight: 600, file: 'fredoka-600.woff2' },
  { family: 'Fredoka', weight: 700, file: 'fredoka-700.woff2' },
  { family: 'Noto Naskh Arabic', weight: 400, file: 'noto-naskh-arabic-400.woff2' },
  { family: 'Noto Naskh Arabic', weight: 700, file: 'noto-naskh-arabic-700.woff2' },
] as const;

let cachedFontCss: string | null = null;

function embeddedFontCss(): string {
  if (cachedFontCss !== null) return cachedFontCss;
  const dirs = [
    join(process.cwd(), 'dist', 'fonts'),
    join(process.cwd(), 'public', 'fonts'),
    join(__dirname, '..', 'dist', 'fonts'),
    join(__dirname, '..', 'public', 'fonts'),
  ];
  const fontDir = dirs.find((dir) => existsSync(join(dir, 'fredoka-400.woff2')));
  if (!fontDir) {
    cachedFontCss = '';
    return cachedFontCss;
  }
  const rules: string[] = [];
  for (const font of BUNDLED_FONTS) {
    try {
      const b64 = readFileSync(join(fontDir, font.file)).toString('base64');
      rules.push(
        `@font-face { font-family: '${font.family}'; font-style: normal; font-weight: ${font.weight}; src: url('data:font/woff2;base64,${b64}') format('woff2'); }`,
      );
    } catch {
      // Fall back to system fonts if a single font file cannot be read.
    }
  }
  cachedFontCss = rules.join('\n  ');
  return cachedFontCss;
}

function imageTag(
  book: Book,
  file: string | null,
  alt: string,
  className: string,
  resolveImageSrc?: (book: Book, file: string) => string,
): string {
  if (!file) {
    return `<div class="${className} missing">Illustration coming soon</div>`;
  }
  const src = resolveImageSrc ? resolveImageSrc(book, file) : assetUrl(book.id, file);
  return `<img class="${className}" src="${escapeXml(src)}" alt="${escapeXml(alt)}"/>`;
}

function placeholderBadge(source: string): string {
  return source === 'placeholder'
    ? '<span class="badge">Placeholder art — not AI generated</span>'
    : '';
}

function renderPanels(page: BookPage, rtl: boolean): string {
  const compact = page.panels.length >= 4 ? ' panels-compact' : '';
  const panels = page.panels
    .map((panel, idx) => {
      const speaker = panel.speaker
        ? `<span class="speaker-pill"><bdi>${escapeXml(panel.speaker)}</bdi></span>`
        : '';
      const sfx = panel.sfx ? `<span class="sfx-tag"><bdi>${escapeXml(panel.sfx)}</bdi></span>` : '';
      const caption = panel.caption ? `<div class="caption-bar" dir="auto">${escapeXml(panel.caption)}</div>` : '';
      const bubble = panel.text ? `<div class="bubble" dir="auto">${escapeXml(panel.text)}</div>` : '';
      return `<div class="panel-card">
        <div class="panel-head"><span class="panel-num">${idx + 1}</span>${speaker}${sfx}</div>
        ${caption}
        ${bubble}
      </div>`;
    })
    .join('');
  return `<div class="panels${compact}${rtl ? ' rtl' : ''}">${panels}</div>`;
}

function renderProse(page: BookPage, dropCap: boolean, rtl: boolean): string {
  const paragraphs = page.text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const items = paragraphs.length > 0 ? paragraphs : [page.text];
  const html = items
    .map((para, idx) => {
      const cls = dropCap && idx === 0 && !rtl ? ' class="drop-cap"' : '';
      return `<p${cls} dir="auto">${escapeXml(para)}</p>`;
    })
    .join('');
  return `<div class="prose">${html}</div>`;
}

function pageBody(page: BookPage, rtl: boolean, dropCap: boolean): string {
  if (page.panels.length > 0) {
    return renderPanels(page, rtl);
  }
  return renderProse(page, dropCap, rtl);
}

function renderLegacyStorySheet(
  book: Book,
  page: BookPage,
  rtl: boolean,
  resolveImageSrc?: (book: Book, file: string) => string,
): string {
  const layout = defaultPageLayout(book, page);
  const dir = rtl ? 'rtl' : 'ltr';
  const titleHtml = page.title ? `<h3><bdi>${escapeXml(page.title)}</bdi></h3>` : '';
  const footerHtml = `<div class="folio-bar" dir="${dir}">
    <span class="folio-title"><bdi>${escapeXml(book.title)}</bdi></span>
    <span class="folio">${page.index}</span>
  </div>`;

  // Clean text-only layout when illustration frequency skipped this page (zero broken placeholders)
  if (!page.image.file) {
    const chapterNum = chapterNumberForPage(book, page);
    const kicker = page.index === 1 || layout === 'chapter-opener'
      ? `<div class="kicker">${rtl ? `الفصل ${chapterNum}` : `Chapter ${chapterNum}`}</div>`
      : '';
    return `<section class="sheet story text-only" dir="${dir}">
      <div class="text-wrap">
        ${kicker}
        ${titleHtml}
        <div class="ornament"><span>✦</span></div>
        ${pageBody(page, rtl, page.index === 1 || layout === 'chapter-opener')}
      </div>
      ${footerHtml}
    </section>`;
  }

  const artHtml = `<div class="art-wrap">
    ${imageTag(book, page.image.file, page.title || `Page ${page.index}`, 'page-art', resolveImageSrc)}
    ${placeholderBadge(page.image.source)}
  </div>`;

  if (layout === 'comic-strip') {
    return `<section class="sheet story layout-comic-strip" dir="${dir}">
      ${page.title ? `<div class="comic-header">${titleHtml}</div>` : ''}
      ${artHtml}
      <div class="text-wrap">
        ${pageBody(page, rtl, false)}
      </div>
      ${footerHtml}
    </section>`;
  }

  if (layout === 'chapter-opener') {
    const chapterNum = chapterNumberForPage(book, page);
    const kicker = rtl ? `الفصل ${chapterNum}` : `Chapter ${chapterNum}`;
    return `<section class="sheet story layout-chapter-opener" dir="${dir}">
      ${artHtml}
      <div class="text-wrap">
        <div class="kicker">${kicker}</div>
        ${titleHtml}
        <div class="ornament"><span>✦</span></div>
        ${pageBody(page, rtl, true)}
      </div>
      ${footerHtml}
    </section>`;
  }

  if (layout === 'top-banner') {
    return `<section class="sheet story layout-top-banner" dir="${dir}">
      ${artHtml}
      <div class="text-wrap">
        ${titleHtml}
        <div class="ornament"><span>✦</span></div>
        ${pageBody(page, rtl, false)}
      </div>
      ${footerHtml}
    </section>`;
  }

  // split-left or split-right: keep visual art placement explicit via dir="ltr" grid, prose stays dir="${dir}"
  const textCol = `<div class="text-wrap" dir="${dir}">
    ${titleHtml}
    <div class="ornament"><span>✦</span></div>
    ${pageBody(page, rtl, false)}
  </div>`;
  const columns = layout === 'split-right' ? `${textCol}${artHtml}` : `${artHtml}${textCol}`;
  return `<section class="sheet story layout-${layout}" dir="ltr">
    <div class="split-grid">
      ${columns}
    </div>
    ${footerHtml}
  </section>`;
}


function sceneSource(book: Book, page: BookPage, visual: SceneVisual): BookPage['image'] | null {
  if (visual.kind !== 'reuse-scene') return page.image;
  const source =
    book.pages.find((p) => p.index === visual.sourcePageIndex) ??
    (visual.sourcePageIndex > 0 ? book.pages[visual.sourcePageIndex - 1] : book.pages[0]);
  return source?.image.file ? source.image : null;
}

function renderSceneSheet(
  book: Book,
  page: BookPage,
  visual: SceneVisual,
  rtl: boolean,
  resolveImageSrc?: (book: Book, file: string) => string,
): string {
  const theme = resolveBookTheme(book.bookTheme, book.age);
  const dir = rtl ? 'rtl' : 'ltr';
  const image = sceneSource(book, page, visual);
  const imageSrc = image?.file
    ? resolveImageSrc ? resolveImageSrc(book, image.file) : assetUrl(book.id, image.file)
    : null;
  const title = page.title ? `<h3><bdi>${escapeXml(page.title)}</bdi></h3>` : '';
  const prose = pageBody(page, rtl, visual.kind === 'generated-full');
  const motif = themeMotifSvg(theme, 'small');
  const style = Object.entries(theme.cssVars).map(([key, value]) => `${key}:${value}`).join(';');
  const root = (className: string, body: string) =>
    `<section class="sheet scene-sheet ${className} ${theme.textureClass}" dir="${dir}" style="${style}">${body}<div class="folio">${page.index}</div></section>`;

  if (visual.kind === 'generated-full' && page.visualIntensity === 'dramatic') {
    return root('scene-full-bleed', `
      ${imageSrc ? `<img class="scene-full-bleed-art" src="${escapeXml(imageSrc)}" alt="${escapeXml(visual.prompt || page.title)}"/>` : '<div class="scene-missing">Illustration coming soon</div>'}
      <div class="scene-full-bleed-overlay">
        <div class="scene-scrim"></div>
        <div class="scene-scene-copy">${title}${prose}</div>
      </div>`);
  }

  if (visual.kind === 'generated-full') {
    return root('scene-balanced', `
      <div class="scene-balanced-grid">
        <div class="scene-art">${imageSrc ? `<img src="${escapeXml(imageSrc)}" alt="${escapeXml(visual.prompt || page.title)}"/>` : '<div class="scene-missing">Illustration coming soon</div>'}</div>
        <div class="scene-scene-copy">${title}${prose}</div>
      </div>`);
  }

  if (visual.kind === 'generated-spot') {
    return root('scene-editorial', `
      <div class="scene-scene-copy">${title}${prose}</div>
      <div class="scene-spot-art">${imageSrc ? `<img src="${escapeXml(imageSrc)}" alt="${escapeXml(visual.prompt || page.title)}"/>` : '<div class="scene-missing">Illustration coming soon</div>'}</div>`);
  }

  if (visual.kind === 'reuse-scene' && imageSrc) {
    const objectPosition =
      visual.focus === 'left' ? '18% center' :
      visual.focus === 'right' ? '82% center' : '50% center';
    const scale = visual.focus === 'zoom-in' ? '1.18' : '1';
    return root('scene-camera-pan', `
      <div class="scene-pan-art"><img src="${escapeXml(imageSrc)}" alt="${escapeXml(page.title || `Page ${page.index}`)}" style="object-position:${objectPosition};transform:scale(${scale})"/></div>
      <div class="scene-scene-copy scene-dialogue-copy">${title}${prose}</div>`);
  }

  if (visual.kind === 'typographic') {
    return root(`scene-typographic${page.visualIntensity === 'dramatic' ? ' scene-typographic-dramatic' : ''}`, `
      ${motif}
      <div class="scene-typographic-copy">${title}${visual.highlightText ? `<div class="scene-highlight"><bdi>${escapeXml(visual.highlightText)}</bdi></div>` : ''}${prose}</div>`);
  }

  const ambientMood = visual.kind === 'ambient' ? visual.mood : 'quiet';
  return root(`scene-ambient scene-ambient-${ambientMood}`, `
    ${motif}
    <div class="scene-ambient-copy">${title}${prose}</div>`);
}

function renderStorySheet(
  book: Book,
  page: BookPage,
  rtl: boolean,
  resolveImageSrc?: (book: Book, file: string) => string,
): string {
  if (page.image.note === 'text-only') {
    const dir = rtl ? 'rtl' : 'ltr';
    const title = page.title ? `<h3><bdi>${escapeXml(page.title)}</bdi></h3>` : '';
    const body = pageBody(page, rtl, false);
    return `<section class="sheet story text-only" dir="${dir}">
    <div class="copy">${title}${body}</div>
    <div class="folio">${page.index}</div>
  </section>`;
  }
  if (page.visual) {
    return renderSceneSheet(book, page, page.visual, rtl, resolveImageSrc);
  }
  if (page.image.file) {
    return renderSceneSheet(
      book,
      { ...page, visual: { kind: 'generated-full', prompt: page.image.prompt, aspectRatio: page.image.aspect }, visualIntensity: page.visualIntensity ?? 'normal' },
      { kind: 'generated-full', prompt: page.image.prompt, aspectRatio: page.image.aspect },
      rtl,
      resolveImageSrc,
    );
  }
  return renderLegacyStorySheet(book, page, rtl, resolveImageSrc);
}

export function buildPdfHtml(
  book: Book,
  resolveImageSrc?: (book: Book, file: string) => string,
): string {
  const rtl = book.language === 'ar';
  const dir = rtl ? 'rtl' : 'ltr';
  const lang = rtl ? 'ar' : 'en';
  const titleText = escapeXml(book.title);
  const authorHtml = rtl
    ? `بقلم <bdi>${escapeXml(book.author)}</bdi>`
    : `Written by <bdi>${escapeXml(book.author)}</bdi>`;
  const pagesLabel = formatPageCount(book.pageCount, book.language);
  const ageLabel = rtl ? `العمر ${book.age}` : `Ages ${book.age}`;

  const sheets: string[] = [];

  sheets.push(`<section class="sheet cover">
    <div class="cover-frame">
      ${imageTag(book, book.cover.file, book.title, 'cover-art', resolveImageSrc)}
    </div>
    ${placeholderBadge(book.cover.source)}
  </section>`);

  sheets.push(`<section class="sheet title-page">
    <div class="sparkle">✦ ✧ ✦</div>
    <h2><bdi>${titleText}</bdi></h2>
    <p class="author">${authorHtml}</p>
    <div class="rule"></div>
    <p class="meta">${escapeXml(genreLabel(book.genre, book.language))} · ${escapeXml(formatLabel(book.format, book.language))}</p>
    <p class="meta">${escapeXml(pagesLabel)} · ${escapeXml(ageLabel)}</p>
    <p class="imprint">Bushi Books</p>
    ${placeholderBadge(book.cover.source)}
  </section>`);

  for (const page of book.pages) {
    sheets.push(renderStorySheet(book, page, rtl, resolveImageSrc));
  }

  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8"/>
<title>${titleText}</title>
<style>
  ${embeddedFontCss()}
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #FFFBF2; }
  body {
    font-family: ${rtl ? "'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', 'Noto Sans Arabic', 'Tahoma', sans-serif" : "'Iowan Old Style', 'Palatino Linotype', Georgia, serif"};
    color: #2D1B4E;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    position: relative;
    width: 210mm;
    height: 297mm;
    overflow: hidden;
    background: #FFFBF2;
    page-break-after: always;
    break-after: page;
  }
  .sheet:last-child { page-break-after: auto; break-after: auto; }

  /* Cover: zero cropping for both 3:4 portrait and legacy 1:1 artwork, zero overlaid text */
  .cover {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12mm;
    background: #FFF9EC;
  }
  .cover-frame {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .cover-art {
    display: block;
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    object-fit: contain;
    border-radius: 5mm;
    border: 2.2pt solid #2D1B4E;
    box-shadow: 3mm 3mm 0 #2D1B4E;
  }

  /* Title Page */
  .title-page {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 20mm;
    background: #FFFBF2;
  }
  .title-page .sparkle { color: #8B5CF6; font-size: 20pt; letter-spacing: 6pt; margin-bottom: 10mm; }
  .title-page h2 { font-size: 34pt; margin: 0 0 8mm; color: #2D1B4E; line-height: 1.25; }
  .title-page .author { font-size: 20pt; margin: 0; color: #6D28D9; font-weight: 700; }
  .title-page .rule { width: 60mm; height: 2.5pt; background: #FFD147; border-radius: 2mm; margin: 10mm 0; }
  .title-page .meta { font-size: 12.5pt; color: #6B588E; margin: 2.2mm 0; }
  .title-page .imprint { position: absolute; bottom: 16mm; font-size: 11pt; color: #8B5CF6; letter-spacing: 2pt; font-weight: 700; }

  /* Shared Story Primitives */
  .story {
    display: flex;
    flex-direction: column;
    padding: 12mm 14mm 16mm;
  }
  .story.text-only {
    justify-content: center;
    padding: 24mm 22mm 22mm;
  }
  .story.text-only .text-wrap {
    flex: 0 1 auto;
    padding-top: 0;
  }
  .story.text-only .kicker,
  .story.text-only h3 {
    text-align: center;
  }
  .story.text-only .prose {
    font-size: ${rtl ? '15.2pt' : '15pt'};
    line-height: ${rtl ? '1.98' : '1.85'};
  }
  .art-wrap {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
  }
  .page-art {
    display: block;
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    object-fit: contain;
    border-radius: 4.5mm;
    border: 1.8pt solid #2D1B4E;
    box-shadow: 2.5mm 2.5mm 0 rgba(45, 27, 78, 0.16);
  }
  .missing {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    min-height: 60mm;
    border: 1.8pt dashed #C4B5FD;
    border-radius: 4.5mm;
    background: #F1E8FF;
    color: #6B588E;
    font-size: 13pt;
  }
  .text-wrap {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  .kicker {
    font-family: ${rtl ? "'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', 'Noto Sans Arabic', sans-serif" : "'Fredoka', 'Nunito', ui-rounded, 'SF Pro Rounded', Helvetica, Arial, sans-serif"};
    font-size: 9pt;
    font-weight: 800;
    letter-spacing: ${rtl ? '0' : '1.8pt'};
    text-transform: uppercase;
    color: #8B5CF6;
    margin-bottom: 2mm;
  }
  .text-wrap h3, .comic-header h3 {
    font-size: 16pt;
    color: #6D28D9;
    margin: 0;
    line-height: 1.25;
  }
  .ornament {
    display: flex;
    align-items: center;
    gap: 3mm;
    margin: 3mm 0 4.5mm;
    color: #F4B81A;
    font-size: 9pt;
  }
  .ornament::before, .ornament::after {
    content: '';
    height: 1pt;
    flex: 1;
    background: #F4B81A;
    opacity: 0.55;
  }
  .prose {
    font-size: ${rtl ? '13.5pt' : '13.2pt'};
    line-height: ${rtl ? '1.92' : '1.72'};
  }
  .prose p { margin: 0 0 3.5mm; }
  .prose p + p { clear: both; }
  .prose p:last-child { margin-bottom: 0; }
  .drop-cap::first-letter {
    float: left;
    margin-right: 2.2mm;
    margin-top: 0.8mm;
    font-size: 36pt;
    line-height: 0.82;
    font-weight: 800;
    color: #8B5CF6;
  }

  /* 1. Chapter Opener: 4:3 centered art on top + kicker, heading, drop-cap prose below */
  .layout-chapter-opener .art-wrap {
    height: 118mm;
    margin-bottom: 6mm;
  }

  /* 2. Top Banner: 3:2 wide panoramic art on top + generous prose below */
  .layout-top-banner .art-wrap {
    height: 116mm;
    margin-bottom: 6mm;
  }

  /* 3 & 4. Split Left / Split Right: 2-column editorial spread with tall 3:4 portrait art */
  .layout-split-left, .layout-split-right {
    padding: 14mm 14mm 16mm;
  }
  .split-grid {
    display: grid;
    height: 262mm;
    gap: 8mm;
    align-items: center;
  }
  .layout-split-left .split-grid {
    grid-template-columns: 92mm 1fr;
  }
  .layout-split-right .split-grid {
    grid-template-columns: 1fr 92mm;
  }
  .split-grid .art-wrap {
    height: 248mm;
  }
  .split-grid .text-wrap {
    max-height: 254mm;
    padding-top: 0;
  }
  .split-grid .prose {
    font-size: ${rtl ? '12.6pt' : '12.4pt'};
    line-height: ${rtl ? '1.88' : '1.68'};
  }

  /* 5. Comic Strip: uncropped 4:3 sequential art + numbered comic panel cards below */
  .layout-comic-strip {
    padding: 10mm 14mm 15mm;
  }
  .comic-header {
    margin-bottom: 3.5mm;
  }
  .layout-comic-strip .art-wrap {
    height: 132mm;
    margin-bottom: 4.5mm;
  }
  .panels {
    display: flex;
    flex-direction: column;
    gap: 3mm;
  }
  .panels-compact {
    gap: 2mm;
  }
  .panel-card {
    background: #FFFFFF;
    border: 1.6pt solid #2D1B4E;
    border-radius: 3.5mm;
    padding: 2.8mm 4mm;
    box-shadow: 1.6mm 1.6mm 0 rgba(45, 27, 78, 0.14);
  }
  .panels-compact .panel-card {
    padding: 2mm 3.5mm;
  }
  .panel-head {
    display: flex;
    align-items: center;
    gap: 2.2mm;
    margin-bottom: 1.4mm;
  }
  .panel-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 5.5mm;
    height: 5.5mm;
    border-radius: 50%;
    border: 1.2pt solid #2D1B4E;
    background: #FFD147;
    color: #2D1B4E;
    font-family: Helvetica, Arial, sans-serif;
    font-size: 8.5pt;
    font-weight: 800;
    flex-shrink: 0;
  }
  .speaker-pill {
    display: inline-block;
    border: 1.1pt solid #2D1B4E;
    border-radius: 999px;
    background: #F1E8FF;
    color: #6D28D9;
    padding: 0.4mm 2.8mm;
    font-size: 9pt;
    font-weight: 800;
  }
  .sfx-tag {
    display: inline-block;
    margin-inline-start: auto;
    border: 1.2pt solid #2D1B4E;
    border-radius: 2mm;
    background: #FFE4E6;
    color: #BE123C;
    padding: 0.3mm 2.4mm;
    font-size: 8.5pt;
    font-weight: 900;
    letter-spacing: ${rtl ? '0' : '0.6pt'};
  }
  .caption-bar {
    background: #FEF3C7;
    border-inline-start: 2.2pt solid #F4B81A;
    border-radius: 1.8mm;
    padding: 1.2mm 2.6mm;
    margin-bottom: 1.4mm;
    font-size: ${rtl ? '10.2pt' : '9.8pt'};
    font-weight: 700;
    color: #4B3869;
    line-height: 1.45;
  }
  .bubble {
    font-size: ${rtl ? '12pt' : '11.8pt'};
    line-height: ${rtl ? '1.78' : '1.52'};
    color: #2D1B4E;
  }
  .panels-compact .bubble {
    font-size: ${rtl ? '10.8pt' : '10.5pt'};
    line-height: ${rtl ? '1.6' : '1.4'};
  }

  /* Footer & Badges */
  .folio-bar {
    position: absolute;
    bottom: 7mm;
    inset-inline: 14mm;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 9.5pt;
    color: #6B588E;
  }
  .folio {
    font-weight: 800;
    color: #8B5CF6;
  }
  .badge {
    position: absolute;
    bottom: 3mm;
    inset-inline-start: 3mm;
    background: rgba(45, 27, 78, 0.86);
    color: #FFD147;
    font-size: 8pt;
    padding: 1.5mm 3mm;
    border-radius: 3mm;
    font-family: Helvetica, Arial, sans-serif;
  }
  .cover .badge { bottom: 6mm; inset-inline-start: 14mm; }

  /* BookTheme scene blueprints */
  .scene-sheet {
    display: grid;
    min-height: 100%;
    padding: 0;
    background: var(--book-bg-canvas);
    color: var(--book-ink);
    font-family: var(--book-font, 'Iowan Old Style', 'Palatino Linotype', Georgia, serif);
  }
  .scene-sheet[dir="rtl"] {
    font-family: var(--book-font-arabic, 'Noto Naskh Arabic', 'SF Arabic', 'Geeza Pro', 'Noto Sans Arabic', sans-serif);
  }
  .scene-sheet.book-theme-texture-paper {
    background-image: repeating-linear-gradient(0deg, transparent, transparent 5mm, rgba(0,0,0,.018) 5.2mm);
  }
  .scene-sheet.book-theme-texture-stars {
    background-image: radial-gradient(circle at 12% 18%, rgba(255,255,255,.22) 0 1px, transparent 2px), radial-gradient(circle at 78% 34%, rgba(255,255,255,.18) 0 1px, transparent 2px);
  }
  .scene-sheet.book-theme-texture-dots {
    background-image: radial-gradient(circle, rgba(0,0,0,.08) 0 1px, transparent 1.3px);
    background-size: 6mm 6mm;
  }
  .scene-sheet.book-theme-texture-waves {
    background-image: repeating-radial-gradient(ellipse at 20% 120%, transparent 0 8mm, rgba(8,145,178,.08) 8.2mm 8.7mm);
  }
  .scene-full-bleed {
    position: relative;
    isolation: isolate;
  }
  .scene-full-bleed-art {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .scene-full-bleed-overlay {
    position: relative;
    z-index: 1;
    display: grid;
    min-height: 100%;
    align-items: end;
    padding: 18mm;
  }
  .scene-scrim {
    position: absolute;
    inset: 40% 0 0;
    background: linear-gradient(to bottom, transparent, rgba(0,0,0,.72));
  }
  .scene-scene-copy {
    position: relative;
    z-index: 1;
    min-width: 0;
  }
  .scene-full-bleed .scene-scene-copy {
    max-width: 150mm;
    color: var(--book-bg-canvas);
  }
  .scene-full-bleed h3,
  .scene-full-bleed .prose {
    color: inherit;
  }
  .scene-balanced {
    padding: 18mm;
  }
  .scene-balanced-grid {
    display: grid;
    grid-template-columns: 1.05fr .95fr;
    gap: 12mm;
    align-items: center;
    min-height: 100%;
  }
  .scene-balanced[dir="rtl"] .scene-balanced-grid {
    grid-template-columns: .95fr 1.05fr;
  }
  .scene-art,
  .scene-spot-art,
  .scene-pan-art {
    min-width: 0;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .scene-art img,
  .scene-spot-art img,
  .scene-pan-art img {
    display: block;
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    object-fit: contain;
  }
  .scene-art {
    height: 210mm;
  }
  .scene-art img {
    width: 100%;
    height: 100%;
  }
  .scene-editorial {
    display: grid;
    grid-template-columns: 1.15fr .85fr;
    gap: 14mm;
    align-items: center;
    padding: 22mm;
  }
  .scene-editorial[dir="rtl"] {
    grid-template-columns: .85fr 1.15fr;
  }
  .scene-spot-art {
    width: 100%;
    height: 120mm;
  }
  .scene-spot-art img {
    max-width: 100%;
    max-height: 100%;
  }
  .scene-camera-pan {
    display: grid;
    grid-template-rows: 1fr auto;
    background: var(--book-bg-quiet);
  }
  .scene-pan-art {
    height: 218mm;
    background: var(--book-bg-dramatic);
  }
  .scene-pan-art img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    transform-origin: center;
  }
  .scene-dialogue-copy {
    padding: 10mm 18mm 16mm;
    background: var(--book-bg-canvas);
  }
  .scene-typographic,
  .scene-ambient {
    position: relative;
    place-items: center;
    padding: 24mm;
    text-align: center;
  }
  .scene-typographic-dramatic {
    background: var(--book-bg-dramatic);
  }
  .scene-typographic-copy,
  .scene-ambient-copy {
    width: 160mm;
    max-width: 100%;
  }
  .scene-highlight {
    margin: 6mm 0;
    font-family: 'Fredoka', 'Noto Naskh Arabic', sans-serif;
    font-size: 30pt;
    font-weight: 800;
    line-height: 1.35;
    color: var(--book-accent);
    overflow-wrap: anywhere;
  }
  .scene-motif {
    position: absolute;
    top: 18mm;
    inset-inline-end: 18mm;
    color: var(--book-accent);
    opacity: .38;
  }
  .scene-motif svg {
    display: block;
  }
  .scene-ambient {
    background: var(--book-bg-quiet);
  }
  .scene-ambient-dramatic {
    background: var(--book-bg-dramatic);
  }
  .scene-ambient-warm {
    background: var(--book-bg-canvas);
  }
  .scene-missing {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    min-height: 60mm;
    border: 1.5pt dashed var(--book-accent);
    color: var(--book-accent);
    background: var(--book-bg-quiet);
  }

</style>
</head>
<body>
${sheets.join('\n')}
</body>
</html>`;
}
