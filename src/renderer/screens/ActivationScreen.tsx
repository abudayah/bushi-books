import { useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { CloudStatus } from '../../shared/types';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  onActivated: (status: CloudStatus) => void;
  onLocalDevBypass: () => void;
  /** Escape hatch so a wrong Teacher Mode pick never traps the user on this screen. */
  onSwitchToFamily?: () => void;
}

function getDefaultServerUrl(cloudStatus: CloudStatus | null): string {
  if (cloudStatus?.apiBaseUrl) return cloudStatus.apiBaseUrl;
  const envUrl = import.meta.env?.VITE_BUSHI_CLOUD_URL;
  return typeof envUrl === 'string' ? envUrl.trim() : '';
}

function friendlyActivationError(raw: string, t: ReturnType<typeof useI18n>['t']): string {
  const lower = raw.toLowerCase();
  if (lower.includes('revoked')) return t('activation.errorRevoked');
  if (lower.includes('invalid') || lower.includes('used') || lower.includes('not found') || lower.includes('404') || lower.includes('409')) {
    return t('activation.errorInvalidCode');
  }
  if (lower.includes('fetch') || lower.includes('network') || lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('offline') || lower.includes('timeout')) {
    return t('activation.errorOffline');
  }
  return raw;
}

export function ActivationScreen({ onActivated, onLocalDevBypass, onSwitchToFamily }: Props) {
  const { cloudStatus, refreshCloudStatus, setWorkspaceMode, setPreferences, notify } = useApp();
  const { t, lang } = useI18n();

  const initialServerUrl = getDefaultServerUrl(cloudStatus);
  const [code, setCode] = useState('');
  const [label, setLabel] = useState(cloudStatus?.label ?? '');
  const [apiBaseUrl, setApiBaseUrl] = useState(initialServerUrl);
  const [showServerUrl, setShowServerUrl] = useState(initialServerUrl.length === 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedCode = code.trim().toUpperCase();
    const trimmedUrl = apiBaseUrl.trim().replace(/\/+$/, '');
    const trimmedLabel = label.trim();

    if (!trimmedCode) {
      setError(t('activation.errorCodeRequired'));
      return;
    }
    if (!trimmedUrl) {
      setShowServerUrl(true);
      setError(t('activation.errorServerRequired'));
      return;
    }
    if (!/^https?:\/\//i.test(trimmedUrl)) {
      setShowServerUrl(true);
      setError(t('activation.errorServerInvalid'));
      return;
    }

    setBusy(true);
    setError('');
    try {
      const status = await api.invoke('cloud:activate', {
        apiBaseUrl: trimmedUrl,
        code: trimmedCode,
        ...(trimmedLabel ? { label: trimmedLabel } : {}),
      });
      await refreshCloudStatus();
      setWorkspaceMode(status.mode === 'teacher' ? 'teacher' : 'family');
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
          <div
            role="alert"
            className="rounded-xl border-2 border-ink bg-gold/30 px-4 py-3 text-sm text-ink"
          >
            <p className="font-extrabold">{t('activation.revokedTitle')}</p>
            <p className="mt-0.5 font-semibold text-ink-muted">{t('activation.revokedBody')}</p>
          </div>
        ) : null}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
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
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="activation-label" className="block text-sm font-extrabold text-ink">
              {t('activation.labelLabel')}{' '}
              <span className="font-semibold text-ink-muted">{t('common.optional')}</span>
            </label>
            <input
              id="activation-label"
              type="text"
              className="field"
              placeholder={t('activation.labelPlaceholder')}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              disabled={busy}
            />
          </div>

          <div>
            <button
              type="button"
              className="text-xs font-bold text-purple-dark underline decoration-dotted underline-offset-4 hover:text-purple"
              onClick={() => setShowServerUrl((v) => !v)}
              aria-expanded={showServerUrl}
            >
              {t('activation.serverToggle')}
            </button>
            {showServerUrl ? (
              <div className="mt-2 space-y-1.5">
                <label htmlFor="activation-server-url" className="block text-xs font-extrabold text-ink-muted">
                  {t('activation.serverLabel')}
                </label>
                <input
                  id="activation-server-url"
                  type="url"
                  dir="ltr"
                  className="field font-mono text-sm"
                  placeholder={t('activation.serverPlaceholder')}
                  value={apiBaseUrl}
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                  disabled={busy}
                />
              </div>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="rounded-xl border-2 border-ink bg-red-100 px-3.5 py-2 text-sm font-bold text-red-900">
              {error}
            </p>
          ) : null}

          <button type="submit" className="btn btn-primary w-full py-3 text-base" disabled={busy}>
            {busy ? t('activation.submitting') : t('activation.submit')}
          </button>
        </form>

        {!cloudStatus?.revoked && onSwitchToFamily ? (
          <button
            type="button"
            className="btn btn-ghost flex w-full items-center justify-center gap-2 py-2.5 text-sm"
            onClick={onSwitchToFamily}
            disabled={busy}
          >
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
            {t('activation.backToFamily')}
          </button>
        ) : null}

        <div className="border-t border-ink/15 pt-4 text-center">
          <button
            type="button"
            className="text-xs font-bold text-ink-muted underline decoration-dotted underline-offset-4 hover:text-ink"
            onClick={onLocalDevBypass}
            disabled={busy}
          >
            {t('activation.localDevLink')}
          </button>
        </div>
      </div>
    </div>
  );
}
