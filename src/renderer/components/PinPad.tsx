import { useEffect, useState } from 'react';
import { Delete } from 'lucide-react';
import { useI18n } from '../i18n';

interface Props {
  busy?: boolean;
  error: string;
  onSubmit: (pin: string) => void;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];

export function PinPad({ busy, error, onSubmit }: Props) {
  const { t } = useI18n();
  const [pin, setPin] = useState('');

  useEffect(() => {
    if (pin.length === 4 && !busy) {
      const timer = setTimeout(() => {
        onSubmit(pin);
        setPin('');
      }, 120);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [pin, busy, onSubmit]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) setPin((current) => (current + event.key).slice(0, 4));
      else if (event.key === 'Backspace') setPin((current) => current.slice(0, -1));
      else if (event.key === 'Escape') setPin('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const press = (key: string) => {
    if (key === 'clear') setPin('');
    else if (key === 'back') setPin((current) => current.slice(0, -1));
    else setPin((current) => (current + key).slice(0, 4));
  };

  return (
    <div className="mx-auto w-full max-w-xs" dir="ltr">
      <div className="mb-5 flex justify-center gap-3">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className={`h-14 w-12 rounded-2xl border-2 border-ink text-center text-3xl leading-[3.2rem] transition ${
              pin.length > index ? 'bg-gold text-[var(--on-accent)] shadow-ink-sm' : 'bg-surface text-ink-muted'
            }`}
          >
            {pin.length > index ? '•' : ''}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            aria-label={key === 'back' ? t('pin.backspace') : undefined}
            onClick={() => press(key)}
            className={`btn btn-ghost py-3.5 text-xl ${key === 'clear' || key === 'back' ? 'text-sm' : ''}`}
          >
            {key === 'clear' ? t('common.clear') : key === 'back' ? <Delete className="mx-auto h-5 w-5" aria-hidden="true" /> : key}
          </button>
        ))}
      </div>
      <p className={`mt-4 min-h-5 text-center text-sm font-semibold ${error ? 'text-[var(--danger-text)]' : 'text-ink-muted'}`}>
        {error || t('settings.pinProtected')}
      </p>
    </div>
  );
}
