import { Earth, NotebookPen, Palette, Users } from 'lucide-react';
import type {
  BookLanguage,
  ComicPanelCount,
  Genre,
  IllustrationFrequency,
  PageLayoutChoice,
  StoryCharacter,
  StoryPlot,
  StorySetting,
} from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import type { WizardStepIndex } from './WizardStepper';

interface Props {
  title: string;
  idea: string;
  language: BookLanguage;
  genre: Genre;
  pageCount: number;
  age: number;
  characters: StoryCharacter[];
  setting: StorySetting;
  customSetting: string;
  plot: StoryPlot;
  illustrationFrequency: IllustrationFrequency;
  pageLayout: PageLayoutChoice;
  comicPanelCount: ComicPanelCount;
  onJump: (step: WizardStepIndex) => void;
}

export function ReviewStep({
  title,
  idea,
  language,
  genre,
  pageCount,
  age,
  characters,
  setting,
  customSetting,
  plot,
  illustrationFrequency,
  pageLayout,
  comicPanelCount,
  onJump,
}: Props) {
  const { t } = useI18n();

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold text-ink">{t('wizard.review.heading')}</h2>
        <p className="mt-0.5 text-sm text-ink-muted">{t('wizard.review.subtitle')}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border-2 border-ink bg-subtle/50 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-ink-muted">
              <NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />
              {t('wizard.review.storySection')}
            </span>
            <button type="button" className="text-xs font-bold text-purple-dark hover:underline" onClick={() => onJump(0)}>
              {t('common.edit')}
            </button>
          </div>
          <p className="text-base font-extrabold text-ink" dir={language === 'ar' ? 'rtl' : 'ltr'}>
            {title.trim() || t('wizard.review.titleInvented')}
          </p>
          <p className="mt-1 line-clamp-2 text-xs text-ink-muted" dir={language === 'ar' ? 'rtl' : 'ltr'}>
            {idea.trim() || t('wizard.review.ideaInvented')}
          </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <span className="chip chip-gold">{language === 'ar' ? 'العربية' : 'English'}</span>
            <span className="chip">{t(`genre.${genre}` as TranslationKey)}</span>
            <span className="chip">{t('library.pagesShort', { count: pageCount })}</span>
            <span className="chip">{t('library.ageShort', { age })}</span>
          </div>
        </div>

        <div className="rounded-2xl border-2 border-ink bg-subtle/50 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-ink-muted">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              {t('wizard.review.charsSection')}
            </span>
            <button type="button" className="text-xs font-bold text-purple-dark hover:underline" onClick={() => onJump(1)}>
              {t('common.edit')}
            </button>
          </div>
          {characters.length === 0 ? (
            <p className="text-xs font-semibold text-ink-muted">{t('wizard.review.charsInvented')}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {characters.map((c) => (
                <span key={c.id} className="chip chip-gold">
                  {c.name} · {t(`wizard.chars.role.${c.role}` as TranslationKey)}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border-2 border-ink bg-subtle/50 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-ink-muted">
              <Earth className="h-3.5 w-3.5" aria-hidden="true" />
              {t('wizard.review.worldSection')}
            </span>
            <button type="button" className="text-xs font-bold text-purple-dark hover:underline" onClick={() => onJump(2)}>
              {t('common.edit')}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="chip chip-gold">
              {setting === 'custom' && customSetting.trim()
                ? customSetting.trim().slice(0, 36)
                : t(`wizard.setting.${setting}` as TranslationKey)}
            </span>
            <span className="chip">{t(`wizard.plot.${plot}` as TranslationKey)}</span>
          </div>
        </div>

        <div className="rounded-2xl border-2 border-ink bg-subtle/50 p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-ink-muted">
              <Palette className="h-3.5 w-3.5" aria-hidden="true" />
              {t('wizard.review.bookSection')}
            </span>
            <button type="button" className="text-xs font-bold text-purple-dark hover:underline" onClick={() => onJump(3)}>
              {t('common.edit')}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="chip chip-gold">{t(`wizard.freq.${illustrationFrequency}` as TranslationKey)}</span>
            <span className="chip">{t(`wizard.layout.${pageLayout}` as TranslationKey)}</span>
            {pageLayout === 'comic-book' ? (
              <span className="chip">{t('wizard.book.panelsCount', { count: comicPanelCount })}</span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
