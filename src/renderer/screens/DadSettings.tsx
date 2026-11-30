import { useCallback, useState } from 'react';
import { PinPad } from '../components/PinPad';
import { PinSetupModal } from '../components/PinSetupModal';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage, formatNumber } from '../lib/api';
import { useApp } from '../state/AppContext';
import { ApiTab } from './settings/ApiTab';
import { AppearanceTab } from './settings/AppearanceTab';
import { LimitsTab } from './settings/LimitsTab';
import { RuntimeTab } from './settings/RuntimeTab';
import { UpdatesTab } from './settings/UpdatesTab';

interface Props {
  onBack: () => void;
  onOpenActivation?: () => void;
}

const TABS = [
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: '🎨', dadOnly: false },
  { id: 'api', labelKey: 'settings.tab.api', icon: '🔑', dadOnly: true },
  { id: 'limits', labelKey: 'settings.tab.limits', icon: '🛡', dadOnly: true },
  { id: 'updates', labelKey: 'settings.tab.updates', icon: '⬆', dadOnly: true },
  { id: 'runtime', labelKey: 'settings.tab.runtime', icon: '🧰', dadOnly: true },
] as const;

const MANAGED_TABS = [
  { id: 'managed', labelKey: 'settings.managedTab', icon: '☁️' },
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: '🎨' },
] as const;

type TabId = (typeof TABS)[number]['id'] | 'managed';

export function DadSettings({ onBack, onOpenActivation }: Props) {
  const {
    config,
    cloudStatus,
    refreshConfig,
    refreshCloudStatus,
    setLocalDevBypass,
    notify,
    dadToken: token,
    setDadToken: setToken,
    lockDad,
  } = useApp();
  const { t, lang, isRtl } = useI18n();
  const isManaged = Boolean(cloudStatus?.activated);
  const [pinError, setPinError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<TabId>(isManaged ? 'managed' : 'appearance');
  const [debugBusy, setDebugBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [deactivateBusy, setDeactivateBusy] = useState(false);

  const verify = useCallback(
    async (pin: string) => {
      setBusy(true);
      setPinError('');
      try {
        const result = await api.invoke('pin:verify', { pin });
        if (result.ok && result.token) {
          setToken(result.token);
          await refreshConfig();
        } else {
          setPinError(result.message);
        }
      } catch (error) {
        setPinError(errorMessage(error));
      } finally {
        setBusy(false);
      }
    },
    [refreshConfig, setToken],
  );

  const toggleDebug = useCallback(async () => {
    if (!token || !config) return;
    setDebugBusy(true);
    try {
      const next = !config.debugMode;
      await api.invoke('config:update', { token, patch: { debugMode: next } });
      await refreshConfig();
      notify(next ? t('settings.debugOnToast') : t('settings.debugOffToast'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setDebugBusy(false);
    }
  }, [token, config, refreshConfig, notify, t]);

  const relock = useCallback(() => {
    lockDad();
    setPinError('');
    notify(t('settings.lockedToast'), 'info');
  }, [lockDad, notify, t]);

  const handleSyncConfig = useCallback(async () => {
    setSyncBusy(true);
    try {
      await api.invoke('cloud:syncConfig');
      await refreshCloudStatus();
      notify(t('settings.managedSyncToast'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setSyncBusy(false);
    }
  }, [refreshCloudStatus, notify, t]);

  const handleDeactivate = useCallback(async () => {
    setDeactivateBusy(true);
    try {
      await api.invoke('cloud:deactivate');
      await refreshCloudStatus();
      setLocalDevBypass(false);
      notify(t('settings.managedDeactivateToast'), 'info');
      onOpenActivation?.();
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setDeactivateBusy(false);
    }
  }, [refreshCloudStatus, setLocalDevBypass, notify, t, onOpenActivation]);

  if (!config) return <div className="card h-64 animate-pulse opacity-40" />;

  const activeManagedTab = tab === 'appearance' ? 'appearance' : 'managed';
  const activeTabMeta = TABS.find((item) => item.id === tab) ?? TABS[0];
  const needsPin = !isManaged && activeTabMeta.dadOnly && !token;
  const backArrow = isRtl ? '→' : '←';

  return (
    <div className="fade-in space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-ghost" onClick={onBack}>
          {backArrow} {t('settings.books')}
        </button>
        <h1 className="flex-1 text-xl font-extrabold text-ink">{t('settings.title')}</h1>
        {!isManaged && onOpenActivation ? (
          <button type="button" className="btn btn-ghost text-xs" onClick={onOpenActivation}>
            ☁️ {t('settings.activateCodeButton')}
          </button>
        ) : null}
        {!isManaged && token ? (
          <>
            <button
              role="switch"
              aria-checked={config.debugMode}
              disabled={debugBusy}
              onClick={() => void toggleDebug()}
              className={`rounded-md border px-3 py-1.5 font-mono text-xs font-semibold transition ${
                config.debugMode
                  ? 'border-slate-800 bg-slate-800 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {t('settings.debugLabel', { state: config.debugMode ? t('common.on') : t('common.offUpper') })}
            </button>
            <button className="btn btn-ghost" onClick={relock}>
              {t('settings.lock')}
            </button>
          </>
        ) : null}
      </div>

      {isManaged ? (
        <>
          <div className="flex flex-wrap gap-2">
            {MANAGED_TABS.map((option) => (
              <button
                key={option.id}
                onClick={() => setTab(option.id)}
                className={`btn ${activeManagedTab === option.id ? 'btn-primary' : 'btn-ghost'}`}
              >
                <span>{option.icon}</span>
                {t(option.labelKey as TranslationKey)}
              </button>
            ))}
          </div>

          <div className="card p-6">
            {activeManagedTab === 'appearance' ? (
              <AppearanceTab />
            ) : (
              <div className="space-y-6">
                <div>
                  <h2 className="text-lg font-extrabold text-ink">{t('settings.managedTitle')}</h2>
                  <p className="mt-1 text-sm font-semibold text-ink-muted">{t('settings.managedSubtitle')}</p>
                </div>

                <dl className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border-2 border-ink/15 bg-subtle p-4">
                    <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                      {t('settings.managedMode')}
                    </dt>
                    <dd className="mt-1 text-base font-extrabold text-ink">
                      {cloudStatus?.mode === 'teacher' ? t('settings.managedModeTeacher') : t('settings.managedModeFamily')}
                    </dd>
                  </div>
                  <div className="rounded-xl border-2 border-ink/15 bg-subtle p-4">
                    <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                      {t('settings.managedLabel')}
                    </dt>
                    <dd className="mt-1 text-base font-extrabold text-ink">{cloudStatus?.label ?? '—'}</dd>
                  </div>
                  <div className="rounded-xl border-2 border-ink/15 bg-subtle p-4">
                    <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                      {t('settings.managedConfigVersion')}
                    </dt>
                    <dd className="mt-1 font-mono text-base font-bold text-ink">
                      {cloudStatus?.configVersion !== null && cloudStatus?.configVersion !== undefined
                        ? String(cloudStatus.configVersion)
                        : '—'}
                    </dd>
                  </div>
                  {cloudStatus?.quota ? (
                    <div className="rounded-xl border-2 border-ink/15 bg-subtle p-4">
                      <dt className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">
                        {t('settings.managedQuota')}
                      </dt>
                      <dd className="mt-1 text-base font-extrabold text-ink">
                        {t('settings.managedQuotaValue', {
                          used: formatNumber(cloudStatus.quota.books.used, lang),
                          limit: formatNumber(cloudStatus.quota.books.limit, lang),
                        })}
                      </dd>
                    </div>
                  ) : null}
                </dl>

                <div className="flex flex-wrap gap-3 border-t border-ink/15 pt-4">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={syncBusy || deactivateBusy}
                    onClick={() => void handleSyncConfig()}
                  >
                    {syncBusy ? t('settings.managedSyncing') : t('settings.managedSync')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={syncBusy || deactivateBusy}
                    onClick={() => void handleDeactivate()}
                  >
                    {deactivateBusy ? t('settings.managedDeactivating') : t('settings.managedDeactivate')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-2">
              {TABS.map((option) => (
                <button
                  key={option.id}
                  onClick={() => setTab(option.id)}
                  className={`btn ${tab === option.id ? 'btn-primary' : 'btn-ghost'}`}
                >
                  <span>{option.icon}</span>
                  {t(option.labelKey as TranslationKey)}
                  {option.dadOnly && !token ? <span aria-hidden="true" className="text-xs opacity-75">🔒</span> : null}
                </button>
              ))}
            </div>
            {!token ? <p className="text-xs font-semibold text-ink-muted">{t('settings.lockExplanation')}</p> : null}
          </div>

          <div className="card p-6">
            {tab === 'appearance' ? (
              <AppearanceTab />
            ) : needsPin && !config.hasPin ? (
              <PinSetupModal
                onComplete={async (newToken) => {
                  if (newToken) setToken(newToken);
                  await refreshConfig();
                  notify(t('pinSetup.savedToast'), 'good');
                }}
              />
            ) : needsPin ? (
              <div className="mx-auto max-w-md space-y-5 py-4 text-center">
                <img src="./icon.png" alt="Bushi" className="mx-auto h-16 w-16 rounded-2xl border-2 border-ink shadow-ink-sm" />
                <div>
                  <h2 className="text-xl font-extrabold text-ink">{t('settings.dadTitle')}</h2>
                  <p className="mt-1 text-sm font-semibold text-ink-muted">{t('settings.pinPrompt')}</p>
                </div>
                <PinPad busy={busy} error={pinError} onSubmit={(pin) => void verify(pin)} />
              </div>
            ) : tab === 'api' && token ? (
              <ApiTab token={token} config={config} />
            ) : tab === 'limits' && token ? (
              <LimitsTab token={token} config={config} onRelock={relock} />
            ) : tab === 'updates' ? (
              <UpdatesTab />
            ) : tab === 'runtime' && token ? (
              <RuntimeTab token={token} />
            ) : null}
          </div>

          {token ? (
            <p className="text-xs font-semibold text-ink-muted">{t('settings.footerNote')}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
