import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../../../shared/types';
import { api, errorMessage } from '../../lib/api';
import { useApp } from '../../state/AppContext';

export function UpdatesTab() {
  const { info, notify } = useApp();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.invoke('updates:status').then(setStatus);
    return api.onUpdate(setStatus);
  }, []);

  const check = async () => {
    setBusy(true);
    try {
      setStatus(await api.invoke('updates:check'));
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    try {
      const result = await api.invoke('updates:install');
      notify(result.message, result.ok ? 'good' : 'bad');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  };

  const openRelease = async () => {
    try {
      await api.invoke('updates:openRelease');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  };

  const tone =
    status?.state === 'ready' || status?.state === 'current'
      ? 'text-emerald-300'
      : status?.state === 'error'
        ? 'text-gold'
        : 'text-lav-soft';

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-lav/20 bg-ink/40 p-4">
        <p className="text-sm font-bold text-cream">Bushi Books {status?.currentVersion ?? info?.version ?? '1.0.0'}</p>
        <p className={`mt-1 text-sm ${tone}`}>{status?.message ?? 'Checking…'}</p>
        {status?.newVersion ? (
          <p className="mt-1 text-xs text-lav-soft/70">New version available: {status.newVersion}</p>
        ) : null}
        {status?.state === 'downloading' ? (
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-ink">
            <div className="shimmer h-full rounded-full" style={{ width: `${status.percent}%` }} />
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy || status?.state === 'checking'} onClick={() => void check()}>
          {busy || status?.state === 'checking' ? 'Checking…' : 'Check for updates'}
        </button>
        {status?.state === 'ready' ? (
          <button className="btn btn-gold" onClick={() => void install()}>
            Restart &amp; install
          </button>
        ) : null}
        <button className="btn btn-ghost" onClick={() => void openRelease()}>
          Open GitHub Releases
        </button>
      </div>

      <p className="text-xs text-lav-soft/60">
        Updates come from <span className="font-mono">abudayah/bushi-books</span> GitHub Releases. Skills, steering
        commands, MCP configuration and the smart model routing all ship inside those releases. If an unsigned macOS
        build cannot install itself, use “Open GitHub Releases” to download the new .dmg.
      </p>
    </div>
  );
}