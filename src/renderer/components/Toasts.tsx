import { useApp } from '../state/AppContext';

const TONES: Record<string, string> = {
  info: 'bg-surface text-ink',
  good: 'bg-[var(--good-bg)] text-[var(--good-text)]',
  bad: 'bg-[var(--danger-bg)] text-[var(--danger-text)]',
};

export function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex w-full max-w-xl -translate-x-1/2 flex-col gap-2 px-4">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          onClick={() => dismiss(toast.id)}
          className={`fade-in pointer-events-auto rounded-2xl border-2 border-ink px-4 py-3 text-start text-sm font-bold shadow-ink-md ${TONES[toast.tone]}`}
        >
          {toast.text}
        </button>
      ))}
    </div>
  );
}
