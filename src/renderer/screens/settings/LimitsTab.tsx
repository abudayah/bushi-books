import { useState } from 'react';
import { HARD_MAX_PAGES, MIN_PAGES } from '../../../shared/limits';
import type { SafeConfig } from '../../../shared/types';
import { api, errorMessage } from '../../lib/api';
import { useApp } from '../../state/AppContext';

interface Props {
  token: string;
  config: SafeConfig;
  onRelock: () => void;
}

export function LimitsTab({ token, config, onRelock }: Props) {
  const { refreshConfig, refreshUsage, usage, info, notify } = useApp();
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
      notify('Limits saved.', 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const changePin = async () => {
    if (!/^\d{4}$/.test(newPin)) {
      notify('The new PIN must be exactly 4 digits.', 'bad');
      return;
    }
    if (newPin !== confirmPin) {
      notify('The two new PINs do not match.', 'bad');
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

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-bold text-ink">
            Max pages per book <span className="text-purple-dark">{maxPages}</span>
          </label>
          <input
            type="range"
            min={MIN_PAGES}
            max={HARD_MAX_PAGES}
            value={maxPages}
            className="w-full accent-[#8B5CF6]"
            onChange={(event) => setMaxPages(Number(event.target.value))}
          />
          <p className="mt-1 text-xs font-semibold text-ink-muted">
            The app hard-caps every book at {HARD_MAX_PAGES} pages, whatever is set here.
          </p>
        </div>

        <div>
          <label className="flex items-center gap-2 text-sm font-bold text-ink">
            <input type="checkbox" className="accent-[#8B5CF6]" checked={unlimited} onChange={(event) => setUnlimited(event.target.checked)} />
            No daily limit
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
              <span className="text-sm font-semibold text-ink-muted">books per day</span>
            </div>
          ) : null}
          <p className="mt-1 text-xs font-semibold text-ink-muted">
            Today: {usage?.count ?? 0} book(s) made
            {usage?.limit !== null && usage?.limit !== undefined ? ` of ${usage.limit}` : ''}.
          </p>
        </div>

        <button className="btn btn-primary" disabled={busy} onClick={() => void saveLimits()}>
          Save limits
        </button>
      </section>

      <section className="rounded-2xl border-2 border-ink bg-subtle p-4">
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">Change PIN</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            className="field text-center font-mono tracking-[0.4em]"
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="current"
            value={currentPin}
            onChange={(event) => setCurrentPin(event.target.value.replace(/\D/g, ''))}
          />
          <input
            className="field text-center font-mono tracking-[0.4em]"
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="new"
            value={newPin}
            onChange={(event) => setNewPin(event.target.value.replace(/\D/g, ''))}
          />
          <input
            className="field text-center font-mono tracking-[0.4em]"
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="repeat"
            value={confirmPin}
            onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, ''))}
          />
        </div>
        <button
          className="btn btn-gold mt-3"
          disabled={busy || currentPin.length !== 4 || newPin.length !== 4}
          onClick={() => void changePin()}
        >
          Update PIN
        </button>
        <p className="mt-2 text-xs font-semibold text-ink-muted">
          The PIN is stored as a salted scrypt hash — never in plain text. Last changed{' '}
          {new Date(config.pinUpdatedAt).toLocaleDateString()}.
        </p>
      </section>

      <section className="rounded-2xl border-2 border-ink bg-subtle p-4 text-xs font-semibold text-ink-muted">
        <p className="mb-1 font-bold text-ink">Everything stays on this computer</p>
        <p className="break-all font-mono">{info?.userDataPath}</p>
        <button
          className="btn btn-ghost mt-2 px-3 py-1 text-xs"
          onClick={() => void api.invoke('app:openUserData').then((r) => notify(r.message, r.ok ? 'good' : 'bad'))}
        >
          Open folder
        </button>
      </section>
    </div>
  );
}