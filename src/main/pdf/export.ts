import { BrowserWindow, dialog } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { ASSET_SCHEME } from '../../shared/ipc';
import type { PdfExportRequest, PdfExportResult } from '../../shared/types';
import { downscaleImageForPdf } from '../ai/imageClient';
import type { LibraryStore } from '../store/libraryStore';

const BIDI_CONTROL_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const WINDOWS_RESERVED_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

/** Section 6.6: Bidi-safe and Windows-safe PDF filename sanitisation. */
export function sanitizePdfFilename(title: string): string {
  const cleaned = title
    .replace(BIDI_CONTROL_RE, '')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 80)
    .trim();

  if (!cleaned || WINDOWS_RESERVED_RE.test(cleaned)) {
    return 'Bushi Book.pdf';
  }
  return `${cleaned}.pdf`;
}

/** S5: Reads and downscales a library image to print resolution for PDF embedding. */
export function readDownscaledPdfImage(library: LibraryStore, bookId: string, relativeFile: string): Buffer | null {
  try {
    const fullPath = library.assetPath(bookId, relativeFile);
    const raw = readFileSync(fullPath);
    if (relativeFile.toLowerCase().endsWith('.svg')) return raw;
    return downscaleImageForPdf(raw);
  } catch {
    return null;
  }
}

export function printUrl(bookId: string): string {
  return `${ASSET_SCHEME}://app/print/${encodeURIComponent(bookId)}.html`;
}

async function waitForImages(window: BrowserWindow, timeoutMs = 30000): Promise<void> {
  const script = `(async () => {
    const deadline = Date.now() + ${timeoutMs};
    const pending = () => Array.from(document.images).filter(i => !i.complete);
    while (pending().length > 0 && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 120));
    }
    if (document.fonts && document.fonts.ready) { await document.fonts.ready; }
    return pending().length;
  })()`;
  await window.webContents.executeJavaScript(script, true);
}

export async function exportBookPdf(
  library: LibraryStore,
  parent: BrowserWindow | null,
  request: PdfExportRequest,
): Promise<PdfExportResult> {
  const book = library.get(request.bookId);
  if (!book) return { ok: false, filePath: null, cancelled: false, message: 'That book is not in the library.' };

  let destination = request.destination;
  if (!destination) {
    const suggested = sanitizePdfFilename(book.title);
    const options = {
      title: 'Save your book as PDF',
      defaultPath: suggested,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    };
    const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) {
      return { ok: false, filePath: null, cancelled: true, message: 'Export cancelled.' };
    }
    destination = result.filePath;
  }

  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1400,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      offscreen: false,
    },
  });

  const allowedUrl = printUrl(book.id);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== allowedUrl) event.preventDefault();
  });

  try {
    await window.loadURL(allowedUrl);
    await waitForImages(window);
    const data = await window.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      pageSize: 'A4',
      margins: { top: 0, bottom: 0, left: 0, right: 0 },
    });
    writeFileSync(destination, data);
    return { ok: true, filePath: destination, cancelled: false, message: 'PDF saved.' };
  } catch (error) {
    return {
      ok: false,
      filePath: null,
      cancelled: false,
      message: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (!window.isDestroyed()) window.destroy();
  }
}