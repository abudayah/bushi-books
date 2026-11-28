import type { ReactNode } from 'react';
import { formatShort, localizeDigits } from '../../shared/limits';
import type { BookFormat, BookLanguage, BookStatus } from '../../shared/types';

interface Props {
  src: string | null;
  title: string;
  author: string;
  language: BookLanguage;
  format: BookFormat;
  age: number;
  pageCount: number;
  favorite?: boolean;
  status?: BookStatus;
  placeholder?: boolean;
  className?: string;
  onOpen: () => void;
  children?: ReactNode;
}

const STATUS_LABELS: Record<Exclude<BookStatus, 'complete'>, { en: string; ar: string }> = {
  generating: { en: 'Still writing…', ar: 'قيد الكتابة…' },
  cancelled: { en: 'Stopped early', ar: 'توقّف مبكرًا' },
  failed: { en: 'Needs another try', ar: 'يحتاج محاولة أخرى' },
};

/** A physical 2D cartoon hardcover: ink outline, stacked cream page edges, metadata printed on the cover. */
export function BookCover({
  src,
  title,
  author,
  language,
  format,
  age,
  pageCount,
  favorite,
  status,
  placeholder,
  className,
  onOpen,
  children,
}: Props) {
  const rtl = language === 'ar';
  const meta = rtl
    ? `العمر ${localizeDigits(age, 'ar')} · ${localizeDigits(pageCount, 'ar')} ص · ${formatShort(format, 'ar')} · عربي`
    : `Age ${age} · ${pageCount}p · ${formatShort(format)} · EN`;
  const statusLabel = status && status !== 'complete' ? STATUS_LABELS[status][rtl ? 'ar' : 'en'] : null;

  return (
    <div className={`hardcover group aspect-[3/4] ${className ?? ''}`}>
      <button className="hardcover-board" onClick={onOpen} aria-label={`Read ${title}`}>
        {src ? (
          <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" draggable={false} />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center bg-subtle text-5xl">📖</span>
        )}

        <span className="absolute inset-x-0 top-0 block bg-ink/80 px-8 py-2 text-center" dir={rtl ? 'rtl' : 'ltr'}>
          <span
            className={`story-text line-clamp-2 block text-[15px] font-bold leading-snug text-surface ${rtl ? 'arabic' : ''}`}
          >
            {title}
          </span>
          <span className="mt-0.5 block text-[11px] font-bold text-gold">
            {rtl ? `بقلم ${author}` : `By ${author}`}
          </span>
        </span>

        {favorite ? (
          <span className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-ink bg-gold text-sm text-ink">
            ★
          </span>
        ) : null}

        <span className="absolute left-2 top-[72px] flex flex-col items-start gap-1">
          {statusLabel ? (
            <span className="rounded-full border-2 border-ink bg-gold px-2 py-0.5 text-[9px] font-bold text-ink">
              {statusLabel}
            </span>
          ) : null}
          {placeholder ? (
            <span className="rounded-full border-2 border-ink bg-surface px-2 py-0.5 text-[9px] font-bold text-ink-muted">
              placeholder
            </span>
          ) : null}
        </span>

        <span className="absolute inset-x-2 bottom-2 block rounded-full border-2 border-ink bg-cream px-2 py-1 text-center text-[10px] font-bold text-ink">
          {meta}
        </span>

        <span className="hardcover-spine" aria-hidden="true" />
        <span className="hardcover-crease" aria-hidden="true" />
      </button>
      {children}
    </div>
  );
}