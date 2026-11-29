import { useState } from 'react';
import { HARD_MAX_PAGES, MIN_PAGES } from '../../../shared/limits';
import type { SafeConfig } from '../../../shared/types';
import { useI18n } from '../../i18n';
import { api, errorMessage, formatDate } from '../../lib/api';
import { useApp } from '../../state/AppContext';

interface Props {
  token: string;
  config: SafeConfig;
  onRelock: () => void;
}

export function LimitsTab({ token, config, onRelock }: Props) {
  const { refreshConfig, refreshUsage, usage, info, notify } = useApp();
  const { t, lang } = useI18n();
  const [maxPages, setMaxPages] = useState(config.limits.maxPages);
  const [unlimited, setUnlimited] = useState(config.limits.dailyBookLimit === null);
  const [daily, setDaily] = useState(config.limits.dailyBookLimit ?? 5);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [busy, setBusy] = useState(false);

  const saveLimits = async () => {
    setBusy(true);
    try {
      await api.invoke('config:update', {
        token,
        patch: { limits: { maxPages, dailyBookLimit: unlimited ? null : daily } },
      });
      await refreshConfig();
      await refreshUsage();
      notify(t('limits.savedToast'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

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
      const result = await api.invoke('pin:change', { token, currentPin, newPin });
      notify(result.message, 'good');
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      onRelock();
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const limitPart =
    usage?.limit !== null && usage?.limit !== undefined
      ? t('limits.todayLimitOf', { limit: usage.limit })
      : '';

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-bold text-ink">
            {t('limits.maxPagesLabel')} <span className="text-purple-dark">{maxPages}</span>
          </label>
          <input
            type="range"
            min={MIN_PAGES}
            max={HARD_MAX_PAGES}
            value={maxPages}
            className="range-accent w-full"
            onChange={(event) => setMaxPages(Number(event.target.value))}
          />
          <p className="mt-1 text-xs font-semibold text-ink-muted">
            {t('limits.hardCapHint', { max: HARD_MAX_PAGES })}
          </p>
        </div>

        <div>
          <label className="flex items-center gap-2 text-sm font-bold text-ink">
            <input
              type="checkbox"
              className="range-accent"
              checked={unlimited}
              onChange={(event) => setUnlimited(event.target.checked)}
            />
            {t('limits.noDailyLimit')}
          </label>
          {!unlimited ? (
            <div className="mt-2 flex items-center gap-3">
              <input
                type="number"
                min={1}
                max={200}
                className="field w-28"
                value={daily}
                onChange={(event) => setDaily(Number(event.target.value))}
              />
              <span className="text-sm font-semibold text-ink-muted">{t('limits.booksPerDay')}</span>
            </div>
          ) : null}
          <p className="mt-1 text-xs font-semibold text-ink-muted">
            {t('limits.todayUsage', { count: usage?.count ?? 0, limitPart })}
          </p>
        </div>

        <button className="btn btn-primary" disabled={busy} onClick={() => void saveLimits()}>
          {t('limits.saveButton')}
        </button>
      </section>

      <section className="rounded-2xl border-2 border-ink bg-subtle p-4">
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">
          {t('limits.changePinHeading')}
        </h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            className="field text-center font-mono tracking-[0.4em]"
            dir="ltr"
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder={t('limits.currentPin')}
            value={currentPin}
            onChange={(event) => setCurrentPin(event.target.value.replace(/\D/g, ''))}
          />
          <input
            className="field text-center font-mono tracking-[0.4em]"
            dir="ltr"
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder={t('limits.newPin')}
            value={newPin}
            onChange={(event) => setNewPin(event.target.value.replace(/\D/g, ''))}
          />
          <input
            className="field text-center font-mono tracking-[0.4em]"
            dir="ltr"
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder={t('limits.repeatPin')}
            value={confirmPin}
            onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, ''))}
          />
        </div>
        <button
          className="btn btn-gold mt-3"
          disabled={busy || currentPin.length !== 4 || newPin.length !== 4}
          onClick={() => void changePin()}
        >
          {t('limits.updatePinButton')}
        </button>
        <p className="mt-2 text-xs font-semibold text-ink-muted">
          {t('limits.pinSecurityHint', { date: config.pinUpdatedAt ? formatDate(config.pinUpdatedAt, lang) : '—' })}
        </p>
      </section>

      <section className="rounded-2xl border-2 border-ink bg-subtle p-4 text-xs font-semibold text-ink-muted">
        <p className="mb-1 font-bold text-ink">{t('limits.localTitle')}</p>
        <p className="break-all font-mono" dir="ltr">{info?.userDataPath}</p>
        <button
          className="btn btn-ghost mt-2 px-3 py-1 text-xs"
          onClick={() => void api.invoke('app:openUserData').then((r) => notify(r.message, r.ok ? 'good' : 'bad'))}
        >
          {t('limits.openFolder')}
        </button>
      </section>
    </div>
  );
}
