import { ageStyle } from './limits';
import type { BookLanguage } from './types';

export type AgeBand = 'toddler' | 'early' | 'middle' | 'older';

/** Coarse age band so no raw child age ever leaves the device. */
export function ageBandFor(age: number | null | undefined): AgeBand {
  return ageStyle(age ?? 7).band;
}

export interface FunnelEvent {
  type: string;
  payload?: Record<string, unknown>;
}

/**
 * Closed-loop funnel events. Every payload key is chosen to avoid the
 * BLOCKED_PAYLOAD_KEYS denylist (no story text, prompts, names, ages, or media).
 */
export const telemetryEvents = {
  sessionStart(input: {
    uiLanguage: string;
    appTheme: string;
    colorMode: string;
    online: boolean;
    bookCount: number;
  }): FunnelEvent {
    return { type: 'app.session_start', payload: { ...input } };
  },

  wizardCompleted(input: {
    stepIndex: number;
    ageBand: AgeBand;
    bookLanguage: BookLanguage;
    pageCount: number;
    layoutChoice: string;
  }): FunnelEvent {
    return { type: 'wizard.completed', payload: { ...input } };
  },

  wizardAbandoned(input: {
    stepIndex: number;
    ageBand: AgeBand;
    bookLanguage: BookLanguage;
    pageCount: number;
    layoutChoice: string;
  }): FunnelEvent {
    return { type: 'wizard.abandoned', payload: { ...input } };
  },

  generationStarted(input: {
    bookId: string;
    bookLanguage: BookLanguage;
    ageBand: AgeBand;
    pageCount: number;
  }): FunnelEvent {
    return { type: 'generation.started', payload: { ...input } };
  },

  generationCompleted(input: {
    bookId: string;
    bookLanguage: BookLanguage;
    ageBand: AgeBand;
    pageCount: number;
    durationMs: number;
    imageCount: number;
  }): FunnelEvent {
    return { type: 'generation.completed', payload: { ...input } };
  },

  generationFailed(input: {
    bookId: string;
    bookLanguage: BookLanguage;
    ageBand: AgeBand;
    pageCount: number;
    durationMs: number;
    errorCode: string;
  }): FunnelEvent {
    return { type: 'generation.failed', payload: { ...input } };
  },

  generationCancelled(input: {
    bookId: string;
    bookLanguage: BookLanguage;
    ageBand: AgeBand;
    pageCount: number;
    durationMs: number;
  }): FunnelEvent {
    return { type: 'generation.cancelled', payload: { ...input } };
  },

  readerOpened(input: { bookId: string; bookLanguage: BookLanguage; totalSpreads: number }): FunnelEvent {
    return {
      type: 'reader.opened',
      payload: { ...input, maxSpreadIndex: 0, dwellMs: 0, usedFullscreen: false, usedReadAloud: false },
    };
  },

  readerCompleted(input: {
    bookId: string;
    bookLanguage: BookLanguage;
    maxSpreadIndex: number;
    totalSpreads: number;
    dwellMs: number;
    usedFullscreen: boolean;
    usedReadAloud: boolean;
  }): FunnelEvent {
    return { type: 'reader.completed', payload: { ...input } };
  },

  ttsPlayed(input: { bookId: string; bookLanguage: BookLanguage; pageIndex: number; durationMs: number }): FunnelEvent {
    return { type: 'tts.played', payload: { ...input } };
  },

  ttsError(input: { bookId: string; bookLanguage: BookLanguage; pageIndex: number; errorCode: string }): FunnelEvent {
    return { type: 'tts.error', payload: { ...input } };
  },

  sttUsed(input: { bookLanguage: BookLanguage; durationMs: number }): FunnelEvent {
    return { type: 'stt.used', payload: { ...input } };
  },

  sttError(input: { bookLanguage: BookLanguage; errorCode: string }): FunnelEvent {
    return { type: 'stt.error', payload: { ...input } };
  },

  pdfExported(input: { bookId: string; bookLanguage: BookLanguage; durationMs: number }): FunnelEvent {
    return { type: 'pdf.exported', payload: { ...input } };
  },

  crash(input: { process: 'main' | 'renderer'; errorName: string; errorSummary?: string; screen?: string }): FunnelEvent {
    return { type: 'app.crash', payload: { ...input } };
  },
};
