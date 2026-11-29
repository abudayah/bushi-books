import type { ReactNode } from 'react';
import { useI18n } from '../i18n';

interface Props {
  src: string | null;
  title: string;
  className?: string;
  onOpen: () => void;
  children?: ReactNode;
}

/** A clean physical hardcover: uncropped pure cover artwork with spine, crease, and stacked page edges — no text or buttons over the art. */
export function BookCover({ src, title, className, onOpen, children }: Props) {
  const { t } = useI18n();
  return (
    <div className={`hardcover group aspect-[3/4] ${className ?? ''}`}>
      <button className="hardcover-board bg-cream" onClick={onOpen} aria-label={t('library.readBookAria', { title })}>
        {src ? (
          <img
            src={src}
            alt={title}
            className="absolute inset-0 h-full w-full object-contain"
            draggable={false}
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center bg-subtle text-5xl">📖</span>
        )}
        <span className="hardcover-spine" aria-hidden="true" />
        <span className="hardcover-crease" aria-hidden="true" />
      </button>
      {children}
    </div>
  );
}
