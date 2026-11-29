import { useCallback, useState } from 'react';
import { PinPad } from '../components/PinPad';
import { PinSetupModal } from '../components/PinSetupModal';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';
import { ApiTab } from './settings/ApiTab';
import { AppearanceTab } from './settings/AppearanceTab';
import { LimitsTab } from './settings/LimitsTab';
import { RuntimeTab } from './settings/RuntimeTab';
import { UpdatesTab } from './settings/UpdatesTab';

interface Props {
  onBack: () => void;
}

const TABS = [
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: '🎨', dadOnly: false },
  { id: 'api', labelKey: 'settings.tab.api', icon: '🔑', dadOnly: true },
  { id: 'limits', labelKey: 'settings.tab.limits', icon: '🛡', dadOnly: true },
  { id: 'updates', labelKey: 'settings.tab.updates', icon: '⬆', dadOnly: true },
  { id: 'runtime', labelKey: 'settings.tab.runtime', icon: '🧰', dadOnly: true },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function DadSettings({ onBack }: Props) {
  const { config, refreshConfig, notify } = useApp();
  const { t, isRtl } = useI18n();
  const [token, setToken] = useState<string | null>(null);
  const [pinError, setPinError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<TabId>('appearance');
  const [debugBusy, setDebugBusy] = useState(false);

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
    [refreshConfig],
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
    if (token) void api.invoke('pin:lock', { token });
    setToken(null);
    setPinError('');
    notify(t('settings.lockedToast'), 'info');
  }, [token, notify, t]);

  if (!config) return <div className="card h-64 animate-pulse opacity-40" />;

  const activeTabMeta = TABS.find((item) => item.id === tab) ?? TABS[0];
  const needsPin = activeTabMeta.dadOnly && !token;
  const backArrow = isRtl ? '→' : '←';

  return (
    <div className="fade-in space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-ghost" onClick={onBack}>
          {backArrow} {t('settings.books')}
        </button>
        <h1 className="flex-1 text-xl font-extrabold text-ink">{t('settings.title')}</h1>
        {token ? (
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
    </div>
  );
}
