import { useApp } from '../state/AppContext';

const TONES: Record<string, string> = {
  info: 'border-lav/40 bg-ink-2/95 text-lav-soft',
  good: 'border-emerald-400/40 bg-emerald-950/90 text-emerald-200',
  bad: 'border-rose-400/40 bg-rose-950/90 text-rose-200',
};

export function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex w-full max-w-xl -translate-x-1/2 flex-col gap-2 px-4">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          onClick={() => dismiss(toast.id)}
          className={`fade-in pointer-events-auto rounded-2xl border px-4 py-3 text-left text-sm font-medium shadow-2xl backdrop-blur ${TONES[toast.tone]}`}
        >
          {toast.text}
        </button>
      ))}
    </div>
  );
}