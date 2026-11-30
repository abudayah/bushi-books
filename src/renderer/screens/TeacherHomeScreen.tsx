import { useI18n } from '../i18n';
import { formatNumber } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  onCreateStory: () => void;
  onOpenClassroomBooks: () => void;
  onSwitchToKids: () => void;
}

export function TeacherHomeScreen({ onCreateStory, onOpenClassroomBooks, onSwitchToKids }: Props) {
  const { cloudStatus, setLibraryClassroomOnly, setWorkspaceMode } = useApp();
  const { t, lang } = useI18n();

  const label = cloudStatus?.label?.trim();
  const quota = cloudStatus?.quota;

  const handleOpenClassroomBooks = () => {
    setLibraryClassroomOnly(true);
    onOpenClassroomBooks();
  };

  const handleSwitchToKids = () => {
    setWorkspaceMode('kids');
    onSwitchToKids();
  };

  return (
    <div className="fade-in mx-auto max-w-4xl space-y-8 py-4">
      <div className="card flex flex-wrap items-center justify-between gap-4 p-6">
        <div className="flex items-center gap-4">
          <img src="./icon.png" alt="Bushi Books" className="h-16 w-16 rounded-2xl border-2 border-ink shadow-ink-sm" />
          <div>
            <h1 className="text-2xl font-extrabold text-ink">
              {label ? t('teacher.greetingNamed', { name: label }) : t('teacher.greetingGeneric')}
            </h1>
            <p className="mt-1 text-sm font-semibold text-ink-muted">{t('teacher.subtitle')}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {quota ? (
            <span className="chip chip-gold px-3.5 py-1.5 text-xs font-extrabold">
              {t('teacher.quotaPill', {
                used: formatNumber(quota.books.used, lang),
                limit: formatNumber(quota.books.limit, lang),
              })}
            </span>
          ) : null}
          <button type="button" className="btn btn-ghost px-4 py-2 text-sm" onClick={handleSwitchToKids}>
            🧒 {t('teacher.switchToKids')}
          </button>
        </div>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <button
          type="button"
          onClick={onCreateStory}
          className="card group flex flex-col items-start gap-3 p-6 text-start transition hover:-translate-y-0.5 hover:bg-subtle"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-ink bg-purple text-2xl text-surface shadow-ink-sm">
            ✨
          </span>
          <div>
            <h2 className="text-xl font-extrabold text-ink group-hover:text-purple-dark">
              {t('teacher.createCardTitle')}
            </h2>
            <p className="mt-1 text-sm font-semibold text-ink-muted">{t('teacher.createCardBody')}</p>
          </div>
        </button>

        <button
          type="button"
          onClick={handleOpenClassroomBooks}
          className="card group flex flex-col items-start gap-3 p-6 text-start transition hover:-translate-y-0.5 hover:bg-subtle"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-ink bg-gold text-2xl text-ink shadow-ink-sm">
            📚
          </span>
          <div>
            <h2 className="text-xl font-extrabold text-ink group-hover:text-purple-dark">
              {t('teacher.booksCardTitle')}
            </h2>
            <p className="mt-1 text-sm font-semibold text-ink-muted">{t('teacher.booksCardBody')}</p>
          </div>
        </button>
      </div>
    </div>
  );
}
