import { useEffect, useState } from 'react';

interface Props {
  busy?: boolean;
  error: string;
  onSubmit: (pin: string) => void;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'];

export function PinPad({ busy, error, onSubmit }: Props) {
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
    <div className="mx-auto w-full max-w-xs">
      <div className="mb-5 flex justify-center gap-3">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className={`h-14 w-12 rounded-2xl border text-center text-3xl leading-[3.2rem] transition ${
              pin.length > index
                ? 'border-gold bg-gold/20 text-gold glow-gold'
                : 'border-lav/30 bg-ink/70 text-lav-soft/40'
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
            onClick={() => press(key)}
            className={`rounded-2xl border border-lav/25 bg-ink/70 py-3.5 text-xl font-semibold text-cream transition hover:border-lav/70 hover:bg-lav/15 disabled:opacity-40 ${
              key === 'clear' || key === 'back' ? 'text-sm text-lav-soft' : ''
            }`}
          >
            {key === 'clear' ? 'Clear' : key === 'back' ? '⌫' : key}
          </button>
        ))}
      </div>
      <p className={`mt-4 min-h-5 text-center text-sm ${error ? 'text-rose-300' : 'text-lav-soft/60'}`}>
        {error || 'Dad’s settings are PIN protected.'}
      </p>
    </div>
  );
}