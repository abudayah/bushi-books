import { useCallback, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';
import { PinPad } from '../components/PinPad';
import { ApiTab } from './settings/ApiTab';
import { LimitsTab } from './settings/LimitsTab';
import { RuntimeTab } from './settings/RuntimeTab';
import { UpdatesTab } from './settings/UpdatesTab';

interface Props {
  onBack: () => void;
}

const TABS = [
  { id: 'api', label: 'API & Endpoints', icon: '🔑' },
  { id: 'limits', label: 'Safety & Limits', icon: '🛡' },
  { id: 'updates', label: 'Updates', icon: '⬆' },
  { id: 'runtime', label: 'Under the Hood', icon: '🧰' },
] as const;

type TabId = (typeof TABS)[number]['id'];

export function DadSettings({ onBack }: Props) {
  const { config, refreshConfig, notify } = useApp();
  const [token, setToken] = useState<string | null>(null);
  const [pinError, setPinError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<TabId>('api');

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

  const [debugBusy, setDebugBusy] = useState(false);

  const toggleDebug = useCallback(async () => {
    if (!token || !config) return;
    setDebugBusy(true);
    try {
      const next = !config.debugMode;
      await api.invoke('config:update', { token, patch: { debugMode: next } });
      await refreshConfig();
      notify(next ? 'Debug Mode ON — live output will show during book creation.' : 'Debug Mode OFF.', 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setDebugBusy(false);
    }
  }, [token, config, refreshConfig, notify]);

  const relock = useCallback(() => {
    if (token) void api.invoke('pin:lock', { token });
    setToken(null);
    setPinError('');
    notify('Dad settings locked.', 'info');
  }, [token, notify]);

  if (!config) return <div className="card h-64 animate-pulse opacity-40" />;

  if (!token) {
    return (
      <div className="fade-in mx-auto max-w-md space-y-6 py-6 text-center">
        <img src="./icon.png" alt="Bushi" className="mx-auto h-20 w-20 rounded-2xl border-2 border-ink shadow-[0_4px_0_#2D1B4E]" />
        <div>
          <h1 className="text-2xl font-extrabold text-ink">Dad’s settings</h1>
          <p className="mt-1 text-sm font-semibold text-ink-muted">Enter the 4-digit PIN to continue.</p>
        </div>
        <div className="card p-6">
          <PinPad busy={busy} error={pinError} onSubmit={(pin) => void verify(pin)} />
        </div>
        <button className="btn btn-ghost" onClick={onBack}>
          ← Back to books
        </button>
      </div>
    );
  }

  return (
    <div className="fade-in space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-ghost" onClick={onBack}>
          ← Books
        </button>
        <h1 className="flex-1 text-xl font-extrabold text-ink">Dad’s settings</h1>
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
          Debug: {config.debugMode ? 'ON' : 'OFF'}
        </button>
        <button className="btn btn-ghost" onClick={relock}>
          🔒 Lock
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((option) => (
          <button
            key={option.id}
            onClick={() => setTab(option.id)}
            className={`btn ${tab === option.id ? 'btn-primary' : 'btn-ghost'}`}
          >
            <span>{option.icon}</span>
            {option.label}
          </button>
        ))}
      </div>

      <div className="card p-6">
        {tab === 'api' ? <ApiTab token={token} config={config} /> : null}
        {tab === 'limits' ? <LimitsTab token={token} config={config} onRelock={relock} /> : null}
        {tab === 'updates' ? <UpdatesTab /> : null}
        {tab === 'runtime' ? <RuntimeTab token={token} /> : null}
      </div>

      <p className="text-xs font-semibold text-ink-muted">
        Skills, steering commands, MCP servers and smart model routing live in the app code and arrive with each GitHub
        release — nothing to configure here.
      </p>
    </div>
  );
}