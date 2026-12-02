import { useCallback, useEffect, useRef, useState } from 'react';
import type { Book, BookLanguage, BookPage, TtsSpeed, TtsSynthesizeResult, TtsVoice } from '../../shared/types';
import { buildReadAloudQueue, extractPageSpeechText, READ_ALOUD_PREFETCH_PAGES } from '../../shared/readAloud';
import { api } from './api';
import { track, telemetryEvents } from './telemetry';

export type ReadAloudStatus = 'idle' | 'loading' | 'playing';

const SYSTEM_RATE_FOR_SPEED: Record<TtsSpeed, number> = {
  slow: 0.8,
  normal: 0.95,
  lively: 1.12,
};

export interface ReadAloudOptions {
  /** Activated + canUseReadAloud. Cached narration can play while offline. */
  aiEnabled: boolean;
  voice: TtsVoice;
  speed: TtsSpeed;
  /** Called when a page's narration is about to start. Readers use this to follow the narration. */
  onPageStart?: (page: BookPage) => void;
}

function pageRequestKey(page: BookPage, options: ReadAloudOptions): string {
  return [page.index, extractPageSpeechText(page), options.voice, options.speed].join('\u0000');
}

export function useReadAloud(book: Book | null, options: ReadAloudOptions) {
  const { aiEnabled, voice, speed, onPageStart } = options;
  const onPageStartRef = useRef(onPageStart);
  useEffect(() => {
    onPageStartRef.current = onPageStart;
  }, [onPageStart]);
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
  }, [book?.id, voice, speed]);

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
      if (!book || !aiEnabled) {
        return Promise.resolve(null);
      }

      const key = pageRequestKey(page, { aiEnabled, voice, speed });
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
        .catch(() => {
          track(
            telemetryEvents.ttsError({
              bookId: book.id,
              bookLanguage: book.language,
              pageIndex: page.index,
              errorCode: 'tts_synthesis_failed',
            }),
          );
          return null;
        });

      synthesisCacheRef.current.set(key, promise);
      return promise;
    },
    [book, aiEnabled, voice, speed],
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
      const useAiVoice = aiEnabled;

      void (async () => {
        const pending = new Map<number, Promise<TtsSynthesizeResult | null>>();

        const ensurePrefetch = (from: number) => {
          if (!useAiVoice) return;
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

          let pageStartNotified = false;
          const notifyPageStart = () => {
            if (pageStartNotified) return;
            pageStartNotified = true;
            onPageStartRef.current?.(item.page);
          };

          if (useAiVoice) {
            setStatus('loading');
            const result = await pending.get(item.page.index);
            if (requestIdRef.current !== reqId) return;

            if (result?.ok && result.audioUrl) {
              notifyPageStart();
              const playStartedAt = Date.now();
              const played = await playAudioUrl(result.audioUrl, reqId);
              if (requestIdRef.current !== reqId) return;
              if (played) {
                track(
                  telemetryEvents.ttsPlayed({
                    bookId: book.id,
                    bookLanguage: book.language,
                    pageIndex: item.page.index,
                    durationMs: Date.now() - playStartedAt,
                  }),
                );
                continue;
              }
              track(
                telemetryEvents.ttsError({
                  bookId: book.id,
                  bookLanguage: book.language,
                  pageIndex: item.page.index,
                  errorCode: 'audio_playback_failed',
                }),
              );
            }
          }

          notifyPageStart();
          const systemStartedAt = Date.now();
          await speakWithSystem(item.text, book.language, speed, reqId);
          if (requestIdRef.current !== reqId) return;
          track(
            telemetryEvents.ttsPlayed({
              bookId: book.id,
              bookLanguage: book.language,
              pageIndex: item.page.index,
              durationMs: Date.now() - systemStartedAt,
            }),
          );
        }

        if (requestIdRef.current === reqId) setStatus('idle');
      })();
    },
    [book, aiEnabled, speed, playAudioUrl, speakWithSystem, status, stop, synthesizePage],
  );

  return { status, stop, togglePages };
}
