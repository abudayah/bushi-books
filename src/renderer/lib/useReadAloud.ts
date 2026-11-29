import { useCallback, useEffect, useRef, useState } from 'react';
import type { Book, BookLanguage, BookPage, SafeConfig, TtsSpeed, TtsSynthesizeResult } from '../../shared/types';
import { api } from './api';

export type ReadAloudStatus = 'idle' | 'loading' | 'playing';

const SYSTEM_RATE_FOR_SPEED: Record<TtsSpeed, number> = {
  slow: 0.8,
  normal: 0.95,
  lively: 1.12,
};

/** Keep a small rolling audio buffer so playback starts quickly without generating the whole book up front. */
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

function pageRequestKey(page: BookPage, config: SafeConfig): string {
  return [
    page.index,
    extractPageSpeechText(page),
    config.api.ttsProvider,
    config.api.ttsVoice,
    config.api.ttsTone,
    config.api.ttsCustomDirection,
    config.api.ttsSpeed,
  ].join('\u0000');
}

export function useReadAloud(book: Book | null, config: SafeConfig | null) {
  const [status, setStatus] = useState<ReadAloudStatus>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const requestIdRef = useRef(0);
  const synthesisCacheRef = useRef<Map<string, Promise<TtsSynthesizeResult | null>>>(new Map());

  const cleanupAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.src = '';
      audioRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    requestIdRef.current += 1;
    cleanupAudio();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setStatus('idle');
  }, [cleanupAudio]);

  useEffect(() => () => stop(), [stop]);

  useEffect(() => {
    synthesisCacheRef.current.clear();
  }, [book?.id]);

  const speakWithSystem = useCallback(
    (text: string, language: BookLanguage, speed: TtsSpeed, reqId: number): Promise<void> => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        if (requestIdRef.current !== reqId) {
          resolve();
          return;
        }
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = language === 'ar' ? 'ar' : 'en-US';
        utterance.rate = SYSTEM_RATE_FOR_SPEED[speed] ?? 0.95;
        utterance.onend = () => resolve();
        utterance.onerror = () => resolve();
        setStatus('playing');
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
      });
    },
    [],
  );

  const playAudioUrl = useCallback(
    (url: string, reqId: number): Promise<boolean> => {
      return new Promise<boolean>((resolve) => {
        if (requestIdRef.current !== reqId) {
          resolve(false);
          return;
        }
        cleanupAudio();
        const audio = new Audio(url);
        audioRef.current = audio;
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (audioRef.current === audio) {
            audio.onended = null;
            audio.onerror = null;
            audioRef.current = null;
          }
          resolve(ok);
        };
        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);
        setStatus('playing');
        void audio.play().catch(() => finish(false));
      });
    },
    [cleanupAudio],
  );

  const synthesizePage = useCallback(
    (page: BookPage): Promise<TtsSynthesizeResult | null> => {
      if (!book || !config || config.api.ttsProvider !== 'gemini' || !config.api.hasGeminiApiKey) {
        return Promise.resolve(null);
      }

      const key = pageRequestKey(page, config);
      const existing = synthesisCacheRef.current.get(key);
      if (existing) return existing;

      const promise = api
        .invoke('tts:synthesizePage', {
          bookId: book.id,
          pageIndex: page.index,
          text: extractPageSpeechText(page),
          language: book.language,
        })
        .then((result) => result)
        .catch(() => null);

      synthesisCacheRef.current.set(key, promise);
      return promise;
    },
    [book, config],
  );

  const togglePages = useCallback(
    (pages: BookPage[], startPageIndex?: number) => {
      if (status !== 'idle') {
        stop();
        return;
      }
      if (!book) return;

      const orderedPages = buildReadAloudQueue(pages, startPageIndex);
      if (orderedPages.length === 0) return;
      const ordered = orderedPages.map((page) => ({ page, text: extractPageSpeechText(page) }));

      const reqId = requestIdRef.current + 1;
      requestIdRef.current = reqId;
      const useGemini = config?.api.ttsProvider === 'gemini' && config?.api.hasGeminiApiKey === true;
      const speed: TtsSpeed = config?.api.ttsSpeed ?? 'normal';

      void (async () => {
        const pending = new Map<number, Promise<TtsSynthesizeResult | null>>();

        const ensurePrefetch = (from: number) => {
          if (!useGemini) return;
          for (let offset = 0; offset <= READ_ALOUD_PREFETCH_PAGES; offset += 1) {
            const target = ordered[from + offset]?.page;
            if (!target || pending.has(target.index)) continue;
            pending.set(target.index, synthesizePage(target));
          }
        };

        for (let position = 0; position < ordered.length; position += 1) {
          if (requestIdRef.current !== reqId) return;

          ensurePrefetch(position);
          const item = ordered[position];

          if (useGemini) {
            setStatus('loading');
            const result = await pending.get(item.page.index);
            if (requestIdRef.current !== reqId) return;

            if (result?.ok && result.audioUrl) {
              const played = await playAudioUrl(result.audioUrl, reqId);
              if (requestIdRef.current !== reqId) return;
              if (played) continue;
            }
          }

          await speakWithSystem(item.text, book.language, speed, reqId);
          if (requestIdRef.current !== reqId) return;
        }

        if (requestIdRef.current === reqId) setStatus('idle');
      })();
    },
    [book, config, playAudioUrl, speakWithSystem, status, stop, synthesizePage],
  );

  return { status, stop, togglePages };
}
