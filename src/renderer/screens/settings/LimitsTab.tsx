import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { HARD_MAX_PAGES } from '../../../shared/limits';
import { useI18n } from '../../i18n';
import { api, errorMessage, formatDate, formatNumber } from '../../lib/api';
import { PinSetupModal } from '../../components/PinSetupModal';
import { useApp } from '../../state/AppContext';

function serverMaxPages(policy: unknown, fallback: number): number {
  const value = policy && typeof policy === 'object' ? (policy as { maxPages?: unknown }).maxPages : undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(HARD_MAX_PAGES, Math.floor(parsed)) : fallback;
}

/** Transparency screen: the backend owns every value shown here. */
export function LimitsTab() {
  const { config, cloudStatus, cloudConfig, accessState, usage, refreshConfig, notify } = useApp();
  const { t, lang } = useI18n();
  const [showPinSetup, setShowPinSetup] = useState(false);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [busy, setBusy] = useState(false);

  if (!config) return <div className="card h-64 animate-pulse opacity-40" />;

  const quota = cloudStatus?.quota ?? null;
  const maxPages = serverMaxPages(cloudConfig?.config.policy, config.limits.maxPages);
  const activated = accessState === 'activated';

  const changePin = async () => {
    if (!/^\d{4}$/.test(newPin)) {
      notify(t('limits.pinDigitsError'), 'bad');
      return;
    }
    if (newPin !== confirmPin) {
      notify(t('limits.pinMismatchError'), 'bad');
      return;
    }
    setBusy(true);
    try {
      const unlocked = await api.invoke('pin:verify', { pin: currentPin });
      if (!unlocked.ok || !unlocked.token) {
        notify(unlocked.message, 'bad');
        return;
      }
      const result = await api.invoke('pin:change', { token: unlocked.token, currentPin, newPin });
      void api.invoke('pin:lock', { token: unlocked.token });
      notify(result.message, 'good');
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      await refreshConfig();
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <p className="rounded-xl border-2 border-ink/15 bg-subtle px-4 py-3 text-xs font-semibold text-ink-muted">
        {t('limits.readOnlyHint')}
      </p>

      <dl className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border-2 border-ink/15 bg-subtle p-4">
          <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">{t('limits.accessLabel')}</dt>
          <dd className="mt-1 text-base font-extrabold text-ink">
            {activated ? t('limits.accessActivated') : t('limits.accessReadOnly')}
          </dd>
        </div>
        <div className="rounded-xl border-2 border-ink/15 bg-subtle p-4">
          <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">{t('limits.maxPagesLabel')}</dt>
          <dd className="mt-1 text-base font-extrabold text-ink">{formatNumber(maxPages, lang)}</dd>
        </div>
        <div className="rounded-xl border-2 border-ink/15 bg-subtle p-4">
          <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">{t('limits.dailyBooks')}</dt>
          <dd className="mt-1 text-base font-extrabold text-ink">
            {quota
              ? `${formatNumber(quota.books.used, lang)} / ${formatNumber(quota.books.limit, lang)}`
              : activated
                ? t('limits.notSynced')
                : '—'}
          </dd>
        </div>
        <div className="rounded-xl border-2 border-ink/15 bg-subtle p-4">
          <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">{t('limits.extraOps')}</dt>
          <dd className="mt-1 text-base font-extrabold text-ink">
            {quota
              ? `${formatNumber(quota.secondary.used, lang)} / ${formatNumber(quota.secondary.limit, lang)}`
              : activated
                ? t('limits.notSynced')
                : '—'}
          </dd>
        </div>
      </dl>

      {quota?.resetsAt ? (
        <p className="text-xs font-semibold text-ink-muted">
          {t('limits.resetsAt', { time: formatDate(quota.resetsAt, lang) })}
        </p>
      ) : null}

      <p className="text-xs font-semibold text-ink-muted" role="status">
        {cloudConfig?.updatedAt
          ? t('settings.autoSyncLast', { time: formatDate(cloudConfig.updatedAt, lang) })
          : t('settings.autoSyncPending')}
      </p>

      {usage ? (
        <p className="text-xs font-semibold text-ink-muted">
          {t('limits.todayUsage', {
            count: formatNumber(usage.count, lang),
            limitPart: usage.limit === null ? '' : t('limits.todayLimitOf', { limit: formatNumber(usage.limit, lang) }),
          })}
        </p>
      ) : null}

      <section className="space-y-2 rounded-xl border-2 border-ink/15 p-4">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-ink">
          <ShieldCheck className="h-4 w-4 text-purple-dark" aria-hidden="true" />
          {t('limits.safetyHeading')}
        </h3>
        <p className="text-xs font-semibold text-ink-muted">{t('limits.safetyBody')}</p>
      </section>

      <section className="space-y-3 rounded-xl border-2 border-ink/15 p-4">
        <h3 className="text-sm font-extrabold text-ink">{t('limits.pinHeading')}</h3>
        <p className="text-xs font-semibold text-ink-muted">{t('limits.pinScopedHint')}</p>
        {config.hasPin ? (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                className="field"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                placeholder={t('limits.currentPin')}
                aria-label={t('limits.currentPin')}
                value={currentPin}
                onChange={(event) => setCurrentPin(event.target.value)}
                disabled={busy}
              />
              <input
                className="field"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                placeholder={t('limits.newPin')}
                aria-label={t('limits.newPin')}
                value={newPin}
                onChange={(event) => setNewPin(event.target.value)}
                disabled={busy}
              />
              <input
                className="field"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                placeholder={t('limits.repeatPin')}
                aria-label={t('limits.repeatPin')}
                value={confirmPin}
                onChange={(event) => setConfirmPin(event.target.value)}
                disabled={busy}
              />
            </div>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void changePin()}>
              {t('limits.updatePinButton')}
            </button>
            {config.pinUpdatedAt ? (
              <p className="text-xs font-semibold text-ink-muted">
                {t('limits.pinSecurityHint', { date: formatDate(config.pinUpdatedAt, lang) })}
              </p>
            ) : null}
          </div>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={() => setShowPinSetup(true)}>
            {t('pinSetup.title')}
          </button>
        )}
      </section>


      {showPinSetup ? (
        <PinSetupModal
          onComplete={async () => {
            setShowPinSetup(false);
            await refreshConfig();
            notify(t('pinSetup.savedToast'), 'good');
          }}
        />
      ) : null}
    </div>
  );
}