import { useApp } from '../state/AppContext';

const TONES: Record<string, string> = {
  info: 'bg-surface text-ink',
  good: 'bg-[#DCFCE7] text-[#166534]',
  bad: 'bg-[#FFE4E6] text-[#BE123C]',
};

export function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[60] flex w-full max-w-xl -translate-x-1/2 flex-col gap-2 px-4">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          onClick={() => dismiss(toast.id)}
          className={`fade-in pointer-events-auto rounded-2xl border-2 border-ink px-4 py-3 text-left text-sm font-bold shadow-[0_4px_0_#2D1B4E] ${TONES[toast.tone]}`}
        >
          {toast.text}
        </button>
      ))}
    </div>
  );
}