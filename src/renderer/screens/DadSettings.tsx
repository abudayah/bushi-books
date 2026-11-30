import { useCallback, useState } from 'react';
import {
  ArrowLeft,
  Cloud,
  Download,
  Home,
  KeyRound,
  Lock,
  Palette,
  RefreshCw,
  School,
  Shield,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { AppWorkspaceMode } from '../../shared/types';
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
  onSwitchMode: (mode: AppWorkspaceMode) => void;
}

const TABS = [
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: Palette, dadOnly: false },
  { id: 'api', labelKey: 'settings.tab.api', icon: KeyRound, dadOnly: true },
  { id: 'limits', labelKey: 'settings.tab.limits', icon: Shield, dadOnly: true },
  { id: 'updates', labelKey: 'settings.tab.updates', icon: Download, dadOnly: true },
  { id: 'runtime', labelKey: 'settings.tab.runtime', icon: Wrench, dadOnly: true },
] as const satisfies readonly { id: string; labelKey: TranslationKey; icon: LucideIcon; dadOnly: boolean }[];

const MANAGED_TABS = [
  { id: 'managed', labelKey: 'settings.managedTab', icon: Cloud },
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: Palette },
] as const satisfies readonly { id: string; labelKey: TranslationKey; icon: LucideIcon }[];

type TabId = (typeof TABS)[number]['id'] | 'managed';

function formatSyncTime(iso: string, lang: 'en' | 'ar'): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(lang === 'ar' ? 'ar-SA' : undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function DadSettings({ onBack, onOpenActivation, onSwitchMode }: Props) {
  const {
    config,
    cloudStatus,
    cloudConfig,
    workspaceMode,
    refreshConfig,
    refreshCloudStatus,
    setLocalDevBypass,
    notify,
    dadToken: token,
    setDadToken: setToken,
    lockDad,
  } = useApp();
  const { t, lang } = useI18n();
  const isManaged = Boolean(cloudStatus?.activated);
  const [pinError, setPinError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<TabId>(isManaged ? 'managed' : 'appearance');
  const [debugBusy, setDebugBusy] = useState(false);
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
  const lastSyncedAt = cloudConfig?.updatedAt ? formatSyncTime(cloudConfig.updatedAt, lang) : '';

  const modeSwitcher = (
    <section className="card space-y-3 p-5">
      <div>
        <h2 className="text-base font-extrabold text-ink">{t('settings.workspaceModeTitle')}</h2>
        <p className="mt-0.5 text-xs font-semibold text-ink-muted">{t('settings.workspaceModeSubtitle')}</p>
      </div>
      <div role="group" aria-label={t('mode.switcherLabel')} className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-pressed={workspaceMode === 'teacher'}
          onClick={() => onSwitchMode('teacher')}
          className={`btn flex items-center gap-2 ${workspaceMode === 'teacher' ? 'btn-primary' : 'btn-ghost'}`}
        >
          <School className="h-4 w-4" aria-hidden="true" />
          {t('settings.modeTeacher')}
        </button>
        <button
          type="button"
          aria-pressed={workspaceMode === 'family'}
          onClick={() => onSwitchMode('family')}
          className={`btn flex items-center gap-2 ${workspaceMode === 'family' ? 'btn-primary' : 'btn-ghost'}`}
        >
          <Home className="h-4 w-4" aria-hidden="true" />
          {t('settings.modeFamily')}
        </button>
        {workspaceMode === 'kids' ? (
          <span className="chip chip-gold self-center text-xs font-extrabold">{t('settings.modeKidsActive')}</span>
        ) : null}
      </div>
    </section>
  );

  return (
    <div className="fade-in space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-ghost flex items-center gap-2" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
          {t('settings.books')}
        </button>
        <h1 className="flex-1 text-xl font-extrabold text-ink">{t('settings.title')}</h1>
        {!isManaged && onOpenActivation ? (
          <button type="button" className="btn btn-ghost flex items-center gap-2 text-xs" onClick={onOpenActivation}>
            <Cloud className="h-4 w-4" aria-hidden="true" />
            {t('settings.activateCodeButton')}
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
            <button className="btn btn-ghost flex items-center gap-2" onClick={relock}>
              <Lock className="h-4 w-4" aria-hidden="true" />
              {t('settings.lock')}
            </button>
          </>
        ) : null}
      </div>

      {modeSwitcher}

      {isManaged ? (
        <>
          <div className="flex flex-wrap gap-2">
            {MANAGED_TABS.map((option) => (
              <button
                key={option.id}
                onClick={() => setTab(option.id)}
                className={`btn flex items-center gap-2 ${activeManagedTab === option.id ? 'btn-primary' : 'btn-ghost'}`}
              >
                <option.icon className="h-4 w-4" aria-hidden="true" />
                {t(option.labelKey)}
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

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink/15 pt-4">
                  <p className="flex items-center gap-2 text-xs font-bold text-ink-muted" role="status">
                    <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {lastSyncedAt
                      ? t('settings.autoSyncLast', { time: lastSyncedAt })
                      : t('settings.autoSyncPending')}
                  </p>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={deactivateBusy}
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
                  className={`btn flex items-center gap-2 ${tab === option.id ? 'btn-primary' : 'btn-ghost'}`}
                >
                  <option.icon className="h-4 w-4" aria-hidden="true" />
                  {t(option.labelKey)}
                  {option.dadOnly && !token ? <Lock className="h-3 w-3 opacity-75" aria-hidden="true" /> : null}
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
