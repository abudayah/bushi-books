import { BrowserWindow, dialog } from 'electron';
import { writeFileSync } from 'node:fs';
import { ASSET_SCHEME } from '../../shared/ipc';
import type { PdfExportRequest, PdfExportResult } from '../../shared/types';
import type { LibraryStore } from '../store/libraryStore';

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
    const suggested = `${book.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Bushi Book'}.pdf`;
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
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: false },
  });

  try {
    await window.loadURL(printUrl(book.id));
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