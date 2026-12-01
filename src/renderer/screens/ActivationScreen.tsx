import { useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { MAX_DISPLAY_NAME_LENGTH, normalizeDisplayName } from '../../shared/access';
import { isValidEmail, MAX_EMAIL_LENGTH, normalizeEmail } from '../../shared/email';
import type { CloudStatus } from '../../shared/types';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  onActivated: (status: CloudStatus) => void;
  onCancel: () => void;
}

function friendlyActivationError(raw: string, t: ReturnType<typeof useI18n>['t']): string {
  const lower = raw.toLowerCase();
  if (lower.includes('not set up for activation')) return t('activation.errorNotConfigured');
  if (lower.includes('not accepting new devices') || lower.includes('paused')) return t('activation.errorPaused');
  if (lower.includes('revoked')) return t('activation.errorRevoked');
  if (
    lower.includes('fetch') ||
    lower.includes('network') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('offline') ||
    lower.includes('timeout') ||
    lower.includes('could not reach')
  ) {
    return t('activation.errorOffline');
  }
  return t('activation.errorInvalidCode');
}

export function ActivationScreen({ onActivated, onCancel }: Props) {
  const { cloudStatus, refreshCloudStatus, refreshCloudConfig, setPreferences, notify } = useApp();
  const { t, lang } = useI18n();

  const [code, setCode] = useState('');
  const [displayName, setDisplayName] = useState(cloudStatus?.displayName ?? '');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedCode = code.trim().toUpperCase();
    const trimmedName = normalizeDisplayName(displayName);
    const trimmedEmail = normalizeEmail(email);

    if (!trimmedName) {
      setError(t('activation.errorDisplayNameRequired'));
      return;
    }
    if (!trimmedCode) {
      setError(t('activation.errorCodeRequired'));
      return;
    }
    if (!trimmedEmail) {
      setError(t('activation.errorEmailRequired'));
      return;
    }
    if (!isValidEmail(trimmedEmail)) {
      setError(t('activation.errorEmailInvalid'));
      return;
    }

    setBusy(true);
    setError('');
    try {
      const status = await api.invoke('cloud:activate', { code: trimmedCode, displayName: trimmedName, email: trimmedEmail });
      await Promise.all([refreshCloudStatus(), refreshCloudConfig()]);
      notify(t('activation.successToast'), 'good');
      onActivated(status);
    } catch (err) {
      setError(friendlyActivationError(errorMessage(err), t));
    } finally {
      setBusy(false);
    }
  };

  const toggleLanguage = () => {
    void setPreferences({ uiLanguage: lang === 'ar' ? 'en' : 'ar' });
  };

  return (
    <div className="fade-in mx-auto flex min-h-full max-w-lg flex-col justify-center py-6">
      <div className="card space-y-6 p-7">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img src="./icon.png" alt="Bushi Books" className="h-14 w-14 rounded-2xl border-2 border-ink shadow-ink-sm" />
            <div>
              <h1 className="text-2xl font-extrabold text-ink">{t('activation.title')}</h1>
              <p className="mt-0.5 text-sm font-semibold text-ink-muted">{t('activation.subtitle')}</p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost shrink-0 px-3 py-1.5 text-xs"
            onClick={toggleLanguage}
          >
            {t('activation.languageToggle')}
          </button>
        </div>

        {cloudStatus?.revoked ? (
          <div role="alert" className="rounded-xl border-2 border-ink bg-gold/30 px-4 py-3 text-sm text-ink">
            <p className="font-extrabold">{t('activation.revokedTitle')}</p>
            <p className="mt-0.5 font-semibold text-ink-muted">{t('activation.revokedBody')}</p>
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="activation-display-name" className="block text-sm font-extrabold text-ink">
              {t('activation.displayNameLabel')}
            </label>
            <input
              id="activation-display-name"
              type="text"
              className="field"
              autoComplete="off"
              maxLength={MAX_DISPLAY_NAME_LENGTH}
              placeholder={t('activation.displayNamePlaceholder')}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              disabled={busy}
              required
            />
            <p className="text-xs font-semibold text-ink-muted">{t('activation.displayNameHint')}</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="activation-email" className="block text-sm font-extrabold text-ink">
              {t('activation.emailLabel')}
            </label>
            <input
              id="activation-email"
              type="email"
              dir="ltr"
              autoComplete="email"
              maxLength={MAX_EMAIL_LENGTH}
              className="field"
              placeholder={t('activation.emailPlaceholder')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
              required
            />
            <p className="text-xs font-semibold text-ink-muted">{t('activation.emailHint')}</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="activation-code" className="block text-sm font-extrabold text-ink">
              {t('activation.codeLabel')}
            </label>
            <input
              id="activation-code"
              type="text"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              className="field font-mono uppercase tracking-wider"
              placeholder={t('activation.codePlaceholder')}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              disabled={busy}
              required
            />
          </div>

          {error ? (
            <p role="alert" className="rounded-xl border-2 border-ink bg-[var(--danger-bg)] px-3.5 py-2 text-sm font-bold text-[var(--danger-text)]">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary w-full py-3 text-base" disabled={busy}>
            {busy ? t('activation.submitting') : t('activation.submit')}
          </button>
        </form>

        <button
          type="button"
          className="btn btn-ghost flex w-full items-center justify-center gap-2 py-2.5 text-sm"
          onClick={onCancel}
          disabled={busy}
        >
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          {t('activation.backToReading')}
        </button>
      </div>
    </div>
  );
}