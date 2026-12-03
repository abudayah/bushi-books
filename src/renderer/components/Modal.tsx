import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';

interface ModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose?: () => void;
  dismissible?: boolean;
  children: ReactNode;
  wide?: boolean;
  /** Overrides the panel width, e.g. 'max-w-3xl' for roomy editors. */
  widthClass?: string;
}

export function Modal({ open, title, subtitle, onClose, dismissible = true, children, wide, widthClass }: ModalProps) {
  const { t } = useI18n();

  useEffect(() => {
    if (!open || !dismissible) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, dismissible, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6" role="dialog" aria-modal="true">
      {dismissible ? (
        <button aria-label={t('common.close')} className="absolute inset-0 bg-[var(--scrim)]" onClick={onClose} />
      ) : (
        <div className="absolute inset-0 bg-[var(--scrim)]" aria-hidden="true" />
      )}
      <div
        className={`card pop-in relative z-10 max-h-[88vh] w-full overflow-y-auto p-6 ${widthClass ?? (wide ? 'max-w-4xl' : 'max-w-lg')}`}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-extrabold text-ink">{title}</h2>
            {subtitle ? <p className="mt-1 text-sm text-ink-muted">{subtitle}</p> : null}
          </div>
          {dismissible ? (
            <button className="btn btn-ghost px-3 py-1 text-sm" onClick={onClose} aria-label={t('common.close')}>
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {children}
      </div>
    </div>
  );
}
