import { useCallback, useEffect, useState } from 'react';
import { BrainCog, Library, Smile, Sparkles } from 'lucide-react';
import type { CustomSkill } from '../../shared/types';
import { CustomSkillsModal } from '../components/CustomSkillsModal';
import { useI18n } from '../i18n';
import { api, formatNumber } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  onCreateStory: () => void;
  onOpenClassroomBooks: () => void;
  onSwitchToKids: () => void;
}

export function TeacherHomeScreen({ onCreateStory, onOpenClassroomBooks, onSwitchToKids }: Props) {
  const { cloudStatus, setLibraryClassroomOnly, setWorkspaceMode } = useApp();
  const { t, lang } = useI18n();
  const [skills, setSkills] = useState<CustomSkill[]>([]);
  const [skillsOpen, setSkillsOpen] = useState(false);

  const refreshSkills = useCallback(async () => {
    try {
      setSkills(await api.invoke('customSkills:list'));
    } catch {
      setSkills([]);
    }
  }, []);

  useEffect(() => {
    void refreshSkills();
  }, [refreshSkills]);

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
    <div className="fade-in mx-auto max-w-5xl space-y-8 py-4">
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
          <button
            type="button"
            className="btn btn-ghost flex items-center gap-2 px-4 py-2 text-sm"
            onClick={handleSwitchToKids}
          >
            <Smile className="h-4 w-4" aria-hidden="true" />
            {t('teacher.switchToKids')}
          </button>
        </div>
      </div>

      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        <button
          type="button"
          onClick={onCreateStory}
          className="card group flex flex-col items-start gap-3 p-6 text-start transition hover:-translate-y-0.5 hover:bg-subtle"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-ink bg-purple text-surface shadow-ink-sm">
            <Sparkles className="h-6 w-6" aria-hidden="true" />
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
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-ink bg-gold text-ink shadow-ink-sm">
            <Library className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-xl font-extrabold text-ink group-hover:text-purple-dark">
              {t('teacher.booksCardTitle')}
            </h2>
            <p className="mt-1 text-sm font-semibold text-ink-muted">{t('teacher.booksCardBody')}</p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSkillsOpen(true)}
          className="card group flex flex-col items-start gap-3 p-6 text-start transition hover:-translate-y-0.5 hover:bg-subtle"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-ink bg-subtle text-purple-dark shadow-ink-sm">
            <BrainCog className="h-6 w-6" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-xl font-extrabold text-ink group-hover:text-purple-dark">
              {t('teacher.skillsCardTitle')}
            </h2>
            <p className="mt-1 text-sm font-semibold text-ink-muted">{t('teacher.skillsCardBody')}</p>
          </div>
        </button>
      </div>

      <CustomSkillsModal
        open={skillsOpen}
        skills={skills}
        onClose={() => setSkillsOpen(false)}
        onChanged={refreshSkills}
      />
    </div>
  );
}