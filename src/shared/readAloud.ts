import type { BookPage } from './types';

export const READ_ALOUD_PREFETCH_PAGES = 2;

export function extractPageSpeechText(page: BookPage): string {
  const parts: string[] = [];
  if (page.title.trim()) parts.push(page.title.trim());
  if (page.panels.length > 0) {
    for (const panel of page.panels) {
      if (panel.caption.trim()) parts.push(panel.caption.trim());
      if (panel.text.trim()) {
        parts.push(panel.speaker.trim() ? `${panel.speaker.trim()}: ${panel.text.trim()}` : panel.text.trim());
      }
    }
  } else if (page.text.trim()) {
    parts.push(page.text.trim());
  }
  return parts.join('\n').trim();
}

export function buildReadAloudQueue(pages: BookPage[], startPageIndex?: number): BookPage[] {
  const readable = pages.filter((page) => extractPageSpeechText(page).length > 0);
  if (startPageIndex === undefined) return readable;
  const start = readable.findIndex((page) => page.index === startPageIndex);
  return start >= 0 ? readable.slice(start) : readable;
}
