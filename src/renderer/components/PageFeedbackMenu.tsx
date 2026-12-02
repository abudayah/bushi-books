import { useEffect, useRef, useState } from 'react';
import { Flag, LoaderCircle, RefreshCw, Send, X } from 'lucide-react';
import {
  buildIssueFeedbackMessage,
  canRegeneratePageArt,
  PAGE_ISSUE_TAGS,
  type PageFeedbackTarget,
} from '../../shared/readerFeedback';
import type { Book, FeedbackTag } from '../../shared/types';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage, formatNumber } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  book: Book;
  targets: PageFeedbackTarget[];
  onBookUpdated: (book: Book) => void;
  chromeClass?: string;
}

export function PageFeedbackMenu({ book, targets, onBookUpdated, chromeClass }: Props) {
  const { accessState, capabilities, requestAi, reportAiError, notify } = useApp();
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>(() => targets[0]?.targetKey ?? '');
  const [selectedTag, setSelectedTag] = useState<FeedbackTag | null>(null);
  const [note, setNote] = useState('');
  const [submittingIssue, setSubmittingIssue] = useState(false);
  const [redrawing, setRedrawing] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSelectedKey((current) =>
      targets.some((target) => target.targetKey === current) ? current : (targets[0]?.targetKey ?? ''),
    );
    setOpen(false);
  }, [targets]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (!submittingIssue && !redrawing) {
        setOpen(false);
      }
    };
    const onPointer = (event: MouseEvent) => {
      if (submittingIssue || redrawing) return;
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onPointer);
    };
  }, [open, submittingIssue, redrawing]);

  const activeTarget = targets.find((target) => target.targetKey === selectedKey) ?? targets[0] ?? null;
  const busy = submittingIssue || redrawing;
  const disabled = !activeTarget || busy;

  const targetLabel = (target: PageFeedbackTarget): string =>
    target.labelKind === 'cover'
      ? t('reader.coverLabel')
      : t('reader.pageTargetPage', { n: formatNumber(target.pageIndex, lang) });

  const handleReportIssue = async () => {
    if (!activeTarget || busy) return;
    if (!selectedTag && !note.trim()) return;
    setSubmittingIssue(true);
    try {
      const tagLabel = selectedTag ? t(`feedback.tag.${selectedTag}` as TranslationKey) : undefined;
      const message = buildIssueFeedbackMessage({
        note,
        pageIndex: activeTarget.pageIndex,
        tags: selectedTag ? [selectedTag] : undefined,
        locationLabel: targetLabel(activeTarget),
        tagLabel,
      });
      await api.invoke('feedback:submit', {
        type: 'issue',
        message,
        screen: 'reader',
        bookId: book.id,
        bookTitle: book.title,
        language: lang,
        pageIndex: activeTarget.pageIndex,
        tags: selectedTag ? [selectedTag] : undefined,
      });
      notify(t('reader.pageIssueSent'), 'good');
      setSelectedTag(null);
      setNote('');
      setOpen(false);
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setSubmittingIssue(false);
    }
  };

  const handleRedraw = async () => {
    if (!activeTarget || busy) return;
    if (!canRegeneratePageArt(accessState, capabilities)) {
      setOpen(false);
      requestAi('regenerateImage');
      return;
    }
    if (!requestAi('regenerateImage')) {
      setOpen(false);
      return;
    }
    setRedrawing(true);
    try {
      const reasonText =
        note.trim() ||
        (selectedTag ? t(`feedback.tag.${selectedTag}` as TranslationKey) : undefined);
      const updated = await api.invoke('library:regenerate', {
        bookId: book.id,
        pageIndex: activeTarget.regeneratePageIndex,
        ...(reasonText ? { reason: reasonText } : {}),
      });
      onBookUpdated(updated);
      notify(t('reader.toastFreshArt'), 'good');
      setSelectedTag(null);
      setNote('');
      setOpen(false);
    } catch (error) {
      if (!reportAiError('regenerateImage', error)) {
        notify(errorMessage(error), 'bad');
      }
    } finally {
      setRedrawing(false);
    }
  };

  const triggerHint = !activeTarget ? t('reader.pageMenuDisabledTooltip') : t('reader.pageMenuTooltip');

  return (
    <div className="relative flex items-center" ref={containerRef}>
      <button
        type="button"
        className={
          chromeClass
            ? `${chromeClass} flex items-center gap-1.5 px-3 py-1 text-sm`
            : `btn flex items-center gap-1.5 px-3 py-1.5 text-sm ${open ? 'btn-gold' : 'btn-ghost'}`
        }
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        title={triggerHint}
        aria-label={triggerHint}
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        {redrawing ? (
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Flag className="h-4 w-4" aria-hidden="true" />
        )}
        <span className="hidden sm:inline">{t('reader.pageMenuTitle')}</span>
      </button>

      {open && activeTarget ? (
        <div
          role="dialog"
          aria-label={t('reader.pageMenuTitle')}
          dir={lang === 'ar' ? 'rtl' : 'ltr'}
          className="card pop-in absolute end-0 top-full z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] p-4 text-start shadow-ink-md"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-ink">{t('reader.pageMenuTitle')}</h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={busy}
              className="btn btn-ghost p-1"
              aria-label={t('feedback.close')}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {targets.length > 1 ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {targets.map((target) => {
                const active = target.targetKey === activeTarget.targetKey;
                return (
                  <button
                    key={target.targetKey}
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => setSelectedKey(target.targetKey)}
                    className={`rounded-lg border-2 px-2.5 py-1 text-xs font-extrabold transition-colors ${
                      active
                        ? 'border-purple bg-purple/10 text-ink'
                        : 'border-ink/25 bg-surface text-ink-muted hover:border-ink'
                    }`}
                  >
                    {targetLabel(target)}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="mt-1 text-xs font-semibold text-ink-muted">{targetLabel(activeTarget)}</p>
          )}

          <div className="mt-3 space-y-2.5">
            <p className="text-xs font-extrabold text-ink">{t('reader.pageReportLabel')}</p>
            <div className="flex flex-wrap gap-1.5">
              {PAGE_ISSUE_TAGS.map((tag) => {
                const active = selectedTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    disabled={busy}
                    aria-pressed={active}
                    onClick={() => setSelectedTag((current) => (current === tag ? null : tag))}
                    className={`rounded-full border-2 px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      active
                        ? 'border-purple bg-purple/10 text-ink'
                        : 'border-ink/25 bg-surface text-ink-muted hover:border-ink'
                    }`}
                  >
                    {t(`feedback.tag.${tag}` as TranslationKey)}
                  </button>
                );
              })}
            </div>

            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value.slice(0, 500))}
              rows={2}
              maxLength={500}
              disabled={busy}
              className="field min-h-16 resize-none text-xs"
              placeholder={t('reader.pageIssuePlaceholder')}
            />

            <button
              type="button"
              onClick={() => void handleReportIssue()}
              disabled={busy || (!selectedTag && !note.trim())}
              className="btn btn-primary flex w-full items-center justify-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              {submittingIssue ? t('reader.pageIssueSending') : t('reader.pageIssueSubmit')}
            </button>
          </div>

          <div className="mt-3 border-t-2 border-ink/15 pt-3">
            <p className="text-[11px] font-semibold text-ink-muted">{t('reader.redrawHint')}</p>
            <button
              type="button"
              onClick={() => void handleRedraw()}
              disabled={busy}
              className="btn btn-gold mt-2 flex w-full items-center justify-center gap-1.5 px-3 py-1.5 text-xs"
            >
              {redrawing ? (
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {redrawing ? t('reader.redrawing') : t('reader.redrawButton')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
