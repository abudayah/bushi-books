import { useState } from 'react';
import { Bug, Camera, Check, Lightbulb, MessageSquare, Send, X } from 'lucide-react';
import type { FeedbackType } from '../../shared/types';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';

type QuickFeedbackType = Extract<FeedbackType, 'suggestion' | 'issue'>;

interface Props {
  screen: string;
  bookId?: string | null;
  bookTitle?: string | null;
}

export function FeedbackButton({ screen, bookId, bookTitle }: Props) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<QuickFeedbackType | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const close = () => {
    if (busy) return;
    setOpen(false);
    setSent(false);
    setError('');
    setType(null);
    setMessage('');
  };

  const submit = async () => {
    if (!type || (!message.trim() && !bookId)) return;
    setBusy(true);
    setError('');
    try {
      await api.invoke('feedback:submit', {
        type,
        message: message.trim(),
        screen,
        bookId: bookId ?? undefined,
        bookTitle: bookTitle ?? undefined,
        language: lang,
      });
      setSent(true);
      setTimeout(close, 1200);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label={t('feedback.button')}
        title={t('feedback.button')}
        onClick={() => setOpen(true)}
        className="fixed bottom-5 end-5 z-40 flex h-11 w-11 items-center justify-center rounded-full border-2 border-ink bg-surface text-ink shadow-ink-sm transition-transform hover:-translate-y-0.5 focus:outline-none focus:ring-2 focus:ring-purple"
      >
        <MessageSquare className="h-5 w-5" aria-hidden="true" />
      </button>

      {open ? (
        <div className="fixed bottom-20 end-5 z-50 w-[min(360px,calc(100vw-2rem))] rounded-2xl border-2 border-ink bg-surface p-4 shadow-ink-lg" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-ink">{t('feedback.title')}</h2>
              <p className="mt-0.5 text-xs font-semibold text-ink-muted">{t('feedback.subtitle')}</p>
            </div>
            <button type="button" onClick={close} className="btn btn-ghost p-1.5" aria-label={t('feedback.close')}>
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {sent ? (
            <div className="flex items-center gap-2 py-7 text-sm font-extrabold text-ink">
              <Check className="h-5 w-5 text-green-600" aria-hidden="true" />
              {t('feedback.success')}
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setType('suggestion')}
                  className={`rounded-xl border-2 px-3 py-3 text-start text-xs font-extrabold transition-colors ${type === 'suggestion' ? 'border-purple bg-purple/10 text-ink' : 'border-ink/30 bg-surface text-ink-muted hover:border-ink'}`}
                >
                  <Lightbulb className="mb-1.5 h-4 w-4" aria-hidden="true" />
                  {t('feedback.suggestion')}
                </button>
                <button
                  type="button"
                  onClick={() => setType('issue')}
                  className={`rounded-xl border-2 px-3 py-3 text-start text-xs font-extrabold transition-colors ${type === 'issue' ? 'border-purple bg-purple/10 text-ink' : 'border-ink/30 bg-surface text-ink-muted hover:border-ink'}`}
                >
                  <Bug className="mb-1.5 h-4 w-4" aria-hidden="true" />
                  {t('feedback.issue')}
                </button>
              </div>

              {type ? (
                <>
                  <textarea
                    value={message}
                    onChange={(e) => setMessage(e.target.value.slice(0, 2000))}
                    rows={4}
                    maxLength={2000}
                    className="field min-h-24 resize-none text-sm"
                    placeholder={t('feedback.placeholder')}
                    autoFocus
                  />
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-ink-muted">
                    <span className="flex items-center gap-1">
                      <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('feedback.screenshot')}
                    </span>
                    <span>{message.length}/2000</span>
                  </div>
                  {error ? <p role="alert" className="rounded-lg border-2 border-ink bg-[var(--danger-bg)] px-3 py-2 text-xs font-bold text-[var(--danger-text)]">{error}</p> : null}
                  <div className="flex justify-end gap-2">
                    <button type="button" className="btn btn-ghost px-3 py-1.5 text-xs" onClick={close} disabled={busy}>
                      {t('feedback.cancel')}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary flex items-center gap-1.5 px-3 py-1.5 text-xs"
                      onClick={() => void submit()}
                      disabled={busy || !message.trim()}
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      {busy ? t('feedback.sending') : t('feedback.submit')}
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </>
  );
}
