import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, SlidersHorizontal, Square, Volume2 } from 'lucide-react';
import type { BookLanguage } from '../../shared/types';
import { useI18n } from '../i18n';
import type { ReadAloudStatus } from '../lib/useReadAloud';
import { ReadingPreferencesFields } from './ReadingPreferencesFields';

interface Props {
  status: ReadAloudStatus;
  disabled: boolean;
  hint: string;
  language: BookLanguage;
  onToggle: () => void;
  /** Full-screen reader supplies its own button chrome so the controls match the night/paper theme. */
  chromeClass?: string;
}

/**
 * Read aloud plus a compact popover for voice and speed, so the dense reader toolbar
 * (especially in full screen) never grows permanent pills.
 */
export function ReadAloudControls({ status, disabled, hint, language, onToggle, chromeClass }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPointer = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  return (
    <div className="relative flex items-center gap-1" ref={containerRef}>
      <button
        className={
          chromeClass
            ? `${chromeClass} flex items-center gap-1.5 px-3 py-1.5 text-sm`
            : `btn flex items-center gap-1.5 px-3 py-1.5 text-sm ${status !== 'idle' ? 'btn-gold' : 'btn-ghost'}`
        }
        disabled={disabled}
        onClick={onToggle}
        title={hint}
        aria-label={hint}
      >
        {status === 'loading' ? (
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : status === 'playing' ? (
          <Square className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Volume2 className="h-4 w-4" aria-hidden="true" />
        )}
        {status === 'loading' ? t('reader.loadingAloud') : status === 'playing' ? t('reader.stopAloud') : t('reader.readAloud')}
      </button>

      <button
        className={chromeClass ? `${chromeClass} px-2 py-1.5 text-sm` : `btn px-2 py-1.5 text-sm ${open ? 'btn-gold' : 'btn-ghost'}`}
        onClick={() => setOpen((value) => !value)}
        title={t('reading.controlsTooltip')}
        aria-label={t('reading.controlsTooltip')}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={t('reading.openControls')}
          className="card pop-in absolute end-0 top-full z-40 mt-2 w-72 p-4 text-start shadow-ink-md"
        >
          <ReadingPreferencesFields language={language} idPrefix="reader" />
        </div>
      ) : null}
    </div>
  );
}