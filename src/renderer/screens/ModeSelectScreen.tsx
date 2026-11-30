import { Home, KeyRound, School } from 'lucide-react';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppContext';

interface Props {
  onSelect: (mode: 'teacher' | 'family') => void;
}

export function ModeSelectScreen({ onSelect }: Props) {
  const { setPreferences } = useApp();
  const { t, lang } = useI18n();

  return (
    <div className="fade-in mx-auto flex min-h-full max-w-3xl flex-col justify-center gap-6 py-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <img src="./icon.png" alt="Bushi Books" className="sparkle-float h-24 w-24 rounded-3xl border-2 border-ink shadow-ink-md" />
        <h1 className="text-3xl font-extrabold text-ink">{t('modeSelect.title')}</h1>
        <p className="max-w-xl text-sm font-semibold text-ink-muted">{t('modeSelect.subtitle')}</p>
        <button
          type="button"
          className="btn btn-ghost px-3 py-1 text-xs"
          onClick={() => void setPreferences({ uiLanguage: lang === 'ar' ? 'en' : 'ar' })}
        >
          {t('activation.languageToggle')}
        </button>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onSelect('teacher')}
          className="card group flex flex-col items-start gap-3 p-6 text-start transition hover:-translate-y-0.5 hover:bg-subtle"
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-ink bg-purple text-surface shadow-ink-sm">
            <School className="h-7 w-7" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-xl font-extrabold text-ink group-hover:text-purple-dark">
              {t('modeSelect.teacherTitle')}
            </h2>
            <p className="text-sm font-bold text-ink-muted" dir={lang === 'ar' ? 'ltr' : 'rtl'}>
              {t('modeSelect.teacherTitleAlt')}
            </p>
          </div>
          <p className="text-sm font-semibold text-ink-muted">{t('modeSelect.teacherBody')}</p>
          <span className="chip chip-gold mt-auto inline-flex items-center gap-1.5 text-xs font-extrabold">
            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            {t('modeSelect.teacherRequiresCode')}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelect('family')}
          className="card group flex flex-col items-start gap-3 p-6 text-start transition hover:-translate-y-0.5 hover:bg-subtle"
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-ink bg-gold text-ink shadow-ink-sm">
            <Home className="h-7 w-7" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-xl font-extrabold text-ink group-hover:text-purple-dark">
              {t('modeSelect.familyTitle')}
            </h2>
            <p className="text-sm font-bold text-ink-muted" dir={lang === 'ar' ? 'ltr' : 'rtl'}>
              {t('modeSelect.familyTitleAlt')}
            </p>
          </div>
          <p className="text-sm font-semibold text-ink-muted">{t('modeSelect.familyBody')}</p>
          <span className="chip mt-auto text-xs font-extrabold">{t('modeSelect.familyFree')}</span>
        </button>
      </div>
    </div>
  );
}