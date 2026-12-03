import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, MoreHorizontal } from 'lucide-react';
import { useI18n } from '../i18n';

interface Props {
  src: string | null;
  thumbSrc?: string | null;
  title: string;
  ageLabel: string;
  language: 'en' | 'ar';
  className?: string;
  onOpen: () => void;
  children?: ReactNode;
}

/** A clean physical hardcover: uncropped pure cover artwork with spine, crease, and stacked page edges — no text or buttons over the art. */
export function BookCover({ src, thumbSrc, title, ageLabel, language, className, onOpen, children }: Props) {
  const { t } = useI18n();
  const preferred = thumbSrc ?? src;
  const [activeSrc, setActiveSrc] = useState<string | null>(preferred);
  const [loaded, setLoaded] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setActiveSrc((prev) => {
      if (prev === preferred) return prev;
      setLoaded(false);
      return preferred;
    });
  }, [preferred]);

  const handleError = useCallback(() => {
    if (activeSrc && thumbSrc && activeSrc === thumbSrc && src && src !== thumbSrc) {
      setActiveSrc(src);
      setLoaded(false);
      return;
    }
    setActiveSrc(null);
    setLoaded(true);
  }, [activeSrc, thumbSrc, src]);

  useEffect(() => {
    const img = imgRef.current;
    if (!activeSrc || !img) return;
    // Cached images in Electron/Chromium may already be complete before React attaches onLoad
    // (or after tab switches), which would otherwise leave the cover stuck at opacity-0.
    if (img.complete) {
      if (img.naturalWidth > 0) setLoaded(true);
      else handleError();
    }
  }, [activeSrc, handleError]);

  return (
    <div className={`hardcover group aspect-[3/4] ${detailsOpen ? 'details-open' : ''} ${className ?? ''}`}>
      <button className="hardcover-board bg-cream" onClick={onOpen} aria-label={t('library.readBookAria', { title })}>
        {activeSrc ? (
          <>
            {!loaded ? <span className="absolute inset-0 animate-pulse bg-subtle" aria-hidden="true" /> : null}
            <img
              ref={imgRef}
              src={activeSrc}
              alt={title}
              // Covers are primary library content and must be available after route/tab remounts.
              // Chromium can defer native lazy images in a hidden Electron view, leaving the cover blank
              // when the library becomes visible again. Keep async decoding, but load the small cover eagerly.
              loading="eager"
              decoding="async"
              fetchPriority="high"
              onLoad={() => setLoaded(true)}
              onError={handleError}
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
                loaded ? 'opacity-100' : 'opacity-0'
              }`}
              draggable={false}
            />
          </>
        ) : (
          <span className="absolute inset-0 flex items-center justify-center bg-subtle">
            <BookOpen className="h-14 w-14 text-ink-muted" aria-hidden="true" />
          </span>
        )}
        <span className={`book-cover-title-wrap ${language === 'ar' ? 'arabic' : ''}`}>
          <span className="book-cover-title" dir="auto">{title}</span>
        </span>
        <span className="book-cover-age">{ageLabel}</span>
        <span className="hardcover-spine" aria-hidden="true" />
        <span className="hardcover-crease" aria-hidden="true" />
      </button>
      {children}
      <button
        type="button"
        className="book-card-more"
        aria-label={t('library.cardDetailsAria')}
        aria-expanded={detailsOpen}
        onClick={() => setDetailsOpen((open) => !open)}
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
