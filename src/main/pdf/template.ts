import { assetUrl } from '../../shared/ipc';
import { formatLabel } from '../../shared/limits';
import { genreLabel, type Book, type BookPage } from '../../shared/types';
import { escapeXml } from '../ai/placeholder';

function imageTag(book: Book, file: string | null, alt: string, className: string): string {
  if (!file) {
    return `<div class="${className} missing">Illustration coming soon</div>`;
  }
  return `<img class="${className}" src="${assetUrl(book.id, file)}" alt="${escapeXml(alt)}"/>`;
}

function placeholderBadge(source: string): string {
  return source === 'placeholder'
    ? '<span class="badge">Placeholder art — not AI generated</span>'
    : '';
}

function pageBody(page: BookPage, rtl: boolean): string {
  if (page.panels.length > 0) {
    const panels = page.panels
      .map((panel) => {
        const caption = panel.caption ? `<div class="caption">${escapeXml(panel.caption)}</div>` : '';
        const bubble = panel.text
          ? `<div class="bubble"><span class="speaker">${escapeXml(panel.speaker || '')}</span>${escapeXml(panel.text)}</div>`
          : '';
        return `<div class="panel">${caption}${bubble}</div>`;
      })
      .join('');
    return `<div class="panels${rtl ? ' rtl' : ''}">${panels}</div>`;
  }
  const html = escapeXml(page.text).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br/>');
  return `<div class="prose"><p>${html}</p></div>`;
}

export function buildPdfHtml(book: Book): string {
  const rtl = book.language === 'ar';
  const dir = rtl ? 'rtl' : 'ltr';
  const lang = rtl ? 'ar' : 'en';
  const writtenBy = rtl ? `بقلم ${book.author}` : `Written by ${book.author}`;
  const titleText = escapeXml(book.title);

  const sheets: string[] = [];

  sheets.push(`<section class="sheet cover">
    ${imageTag(book, book.cover.file, book.title, 'cover-art')}
  </section>`);

  sheets.push(`<section class="sheet title-page">
    <div class="sparkle">✦ ✧ ✦</div>
    <h2>${titleText}</h2>
    <p class="author">${escapeXml(writtenBy)}</p>
    <div class="rule"></div>
    <p class="meta">${escapeXml(genreLabel(book.genre, book.language))} · ${escapeXml(formatLabel(book.format, book.language))}</p>
    <p class="meta">${rtl ? `${book.pageCount} صفحة` : `${book.pageCount} pages`} · ${rtl ? `العمر ${book.age}` : `Ages ${book.age}`}</p>
    <p class="imprint">Bushi Books</p>
    ${placeholderBadge(book.cover.source)}
  </section>`);

  for (const page of book.pages) {
    const hasArt = Boolean(page.image.file);
    sheets.push(`<section class="sheet story${hasArt ? '' : ' text-only'}">
      ${
        hasArt
          ? `<div class="art-wrap">
        ${imageTag(book, page.image.file, page.title, 'page-art')}
        ${placeholderBadge(page.image.source)}
      </div>`
          : ''
      }
      <div class="text-wrap">
        ${page.title ? `<h3>${escapeXml(page.title)}</h3>` : ''}
        ${pageBody(page, rtl)}
      </div>
      <div class="folio">${page.index}</div>
    </section>`);
  }

  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8"/>
<title>${titleText}</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #140B24; }
  body {
    font-family: ${rtl ? "'SF Arabic', 'Geeza Pro', 'Noto Sans Arabic', 'Tahoma', sans-serif" : "'Iowan Old Style', 'Palatino Linotype', Georgia, serif"};
    color: #2A1B45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    position: relative;
    width: 210mm; height: 297mm;
    overflow: hidden;
    background: #FFFBF2;
    page-break-after: always;
    break-after: page;
  }
  .sheet:last-child { page-break-after: auto; break-after: auto; }

  .cover { background: #140B24; }
  .cover-art { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .cover-scrim {
    position: absolute; inset: 0;
    background: linear-gradient(180deg, rgba(20,11,36,0.72) 0%, rgba(20,11,36,0.15) 38%, rgba(20,11,36,0.86) 100%);
  }
  .cover-type { position: absolute; inset-inline: 14mm; top: 18mm; text-align: center; color: #FFF8E7; }
  .cover-type h1 { font-size: 40pt; line-height: 1.15; margin: 0 0 6mm; text-shadow: 0 3px 14px rgba(0,0,0,0.65); }
  .cover-type .author { font-size: 17pt; margin: 0; color: #F5C451; }
  .cover-type .meta { font-size: 11pt; margin: 3mm 0 0; color: #E9D5FF; }

  .title-page { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 20mm; background: linear-gradient(160deg, #FFFBF2 0%, #F6ECFF 100%); }
  .title-page .sparkle { color: #A855F7; font-size: 20pt; letter-spacing: 6pt; margin-bottom: 10mm; }
  .title-page h2 { font-size: 34pt; margin: 0 0 8mm; color: #3B1D6E; line-height: 1.2; }
  .title-page .author { font-size: 20pt; margin: 0; color: #A855F7; }
  .title-page .rule { width: 60mm; height: 2px; background: #F5C451; margin: 10mm 0; }
  .title-page .meta { font-size: 12pt; color: #6B5B8A; margin: 2mm 0; }
  .title-page .imprint { position: absolute; bottom: 16mm; font-size: 11pt; color: #A855F7; letter-spacing: 2pt; }

  .story { display: flex; flex-direction: column; padding: 12mm 14mm 16mm; }
  .story.text-only { justify-content: center; padding: 24mm 22mm 22mm; }
  .story.text-only .text-wrap { flex: 0 1 auto; padding-top: 0; }
  .story.text-only .prose { font-size: 16pt; line-height: 1.9; }
  .art-wrap { position: relative; height: 128mm; border-radius: 6mm; overflow: hidden; background: #1E1136; box-shadow: 0 4mm 10mm rgba(59,29,110,0.18); }
  .page-art { width: 100%; height: 100%; object-fit: cover; display: block; }
  .missing { display: flex; align-items: center; justify-content: center; color: #E9D5FF; font-size: 13pt; }
  .text-wrap { flex: 1; padding-top: 7mm; overflow: hidden; }
  .text-wrap h3 { font-size: 15pt; color: #A855F7; margin: 0 0 3mm; }
  .prose { font-size: 14.5pt; line-height: 1.75; }
  .prose p { margin: 0 0 3mm; }
  .panels { display: flex; flex-direction: column; gap: 3mm; }
  .panel { background: #FFFFFF; border: 1.6pt solid #3B1D6E; border-radius: 3mm; padding: 3mm 4mm; }
  .caption { font-size: 11pt; color: #6B5B8A; margin-bottom: 1.5mm; }
  .bubble { font-size: 13pt; line-height: 1.5; }
  .speaker { display: block; font-size: 10pt; letter-spacing: 1pt; text-transform: uppercase; color: #A855F7; margin-bottom: 1mm; }
  .folio { position: absolute; bottom: 8mm; inset-inline-end: 14mm; font-size: 11pt; color: #A855F7; }
  .badge { position: absolute; bottom: 3mm; inset-inline-start: 3mm; background: rgba(20,11,36,0.8); color: #F5C451; font-size: 8pt; padding: 1.5mm 3mm; border-radius: 3mm; font-family: Helvetica, Arial, sans-serif; }
  .cover .badge { bottom: 6mm; }
</style>
</head>
<body>
${sheets.join('\n')}
</body>
</html>`;
}