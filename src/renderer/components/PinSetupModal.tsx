import { useCallback, useState } from 'react';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { PinPad } from './PinPad';

interface Props {
  onComplete: (token: string | null) => Promise<void> | void;
}

export function PinSetupModal({ onComplete }: Props) {
  const { t } = useI18n();
  const [firstPin, setFirstPin] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = useCallback(
    async (pin: string) => {
      setError('');
      if (firstPin === null) {
        setFirstPin(pin);
        return;
      }
      if (pin !== firstPin) {
        setFirstPin(null);
        setError(t('pinSetup.mismatch'));
        return;
      }
      setBusy(true);
      try {
        const result = await api.invoke('pin:setup', { pin });
        if (!result.ok) {
          setFirstPin(null);
          setError(result.message);
          return;
        }
        await onComplete(result.token);
      } catch (err) {
        setFirstPin(null);
        setError(errorMessage(err));
      } finally {
        setBusy(false);
      }
    },
    [firstPin, onComplete, t],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-setup-title"
    >
      <div className="card w-full max-w-md space-y-5 p-6 text-center">
        <img src="./icon.png" alt="Bushi" className="mx-auto h-16 w-16 rounded-2xl border-2 border-ink shadow-ink-sm" />
        <div>
          <h2 id="pin-setup-title" className="text-xl font-extrabold text-ink">
            {firstPin === null ? t('pinSetup.title') : t('pinSetup.confirmTitle')}
          </h2>
          <p className="mt-1 text-sm font-semibold text-ink-muted">
            {firstPin === null ? t('pinSetup.subtitle') : t('pinSetup.confirmSubtitle')}
          </p>
        </div>
        <PinPad busy={busy} error={error} onSubmit={(pin) => void handleSubmit(pin)} />
        {firstPin !== null ? (
          <button
            type="button"
            disabled={busy}
            className="btn btn-ghost text-xs"
            onClick={() => {
              setFirstPin(null);
              setError('');
            }}
          >
            {t('pinSetup.startOver')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
