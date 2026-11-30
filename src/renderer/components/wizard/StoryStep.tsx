import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { MIN_PAGES } from '../../../shared/limits';
import { GENRES, type BookLanguage, type Genre } from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import { VoiceInput } from '../VoiceInput';

const IDEAS_EN = [
  'A little fox who learns to share the last date at iftar.',
  'A glass telescope that shows the kindness people did today.',
  'The library cat who guards a door to a glowing garden.',
  'A young inventor in Baghdad who builds a flying water clock.',
];

const IDEAS_AR = [
  'ثعلب صغير يتعلم مشاركة آخر تمرة عند الإفطار مع أصدقائه.',
  'منظار زجاجي سحري يُظهر أعمال اللطف التي فعلها الناس اليوم.',
  'قطة المكتبة التي تحرس باباً سرياً يقود إلى حديقة مضيئة.',
  'مخترع صغير في بغداد يصنع ساعة مائية تطير بين الغيوم.',
];

interface Props {
  title: string;
  idea: string;
  language: BookLanguage;
  genre: Genre;
  pageCount: number;
  maxPages: number;
  age: number;
  hasApiKey: boolean;
  usingGemini?: boolean;
  onTitleChange: (value: string) => void;
  onIdeaChange: (value: string) => void;
  onLanguageChange: (value: BookLanguage) => void;
  onGenreChange: (value: Genre) => void;
  onPageCountChange: (value: number) => void;
  onAgeChange: (value: number) => void;
}

export function StoryStep({
  title,
  idea,
  language,
  genre,
  pageCount,
  maxPages,
  age,
  hasApiKey,
  usingGemini = false,
  onTitleChange,
  onIdeaChange,
  onLanguageChange,
  onGenreChange,
  onPageCountChange,
  onAgeChange,
}: Props) {
  const { t } = useI18n();
  const [ideaIndex, setIdeaIndex] = useState(0);

  const surprise = () => {
    const pool = language === 'ar' ? IDEAS_AR : IDEAS_EN;
    onIdeaChange(pool[ideaIndex % pool.length]);
    setIdeaIndex((value) => value + 1);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-extrabold text-ink">{t('wizard.story.heading')}</h2>
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-bold text-ink">
          {t('wizard.story.bookTitle')}{' '}
          <span className="font-medium text-ink-muted">{t('common.optional')}</span>
        </label>
        <input
          className="field text-base"
          dir={language === 'ar' ? 'rtl' : 'ltr'}
          placeholder={t('wizard.story.bookTitlePlaceholder')}
          value={title}
          maxLength={90}
          onChange={(event) => onTitleChange(event.target.value)}
        />
        <p className="mt-1 text-xs text-ink-muted">{t('wizard.story.bookTitleHint')}</p>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <label className="text-sm font-bold text-ink">
            {t('wizard.story.ideaLabel')}{' '}
            <span className="font-medium text-ink-muted">{t('common.optional')}</span>
          </label>
          <button type="button" className="chip chip-gold inline-flex cursor-pointer items-center gap-1" onClick={surprise}>
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            {t('wizard.story.surpriseMe')}
          </button>
        </div>
        <p className="mb-2 text-sm text-ink-muted">{t('wizard.story.ideaPrompt')}</p>
        <VoiceInput
          language={language}
          disabled={!hasApiKey}
          onTranscript={(transcript) =>
            onIdeaChange(((idea.trim() ? idea.trim() + ' ' : '') + transcript).slice(0, 400))
          }
        />
        <textarea
          className="field mt-3 min-h-24 resize-y"
          dir={language === 'ar' ? 'rtl' : 'ltr'}
          placeholder={t('wizard.story.ideaPlaceholder')}
          value={idea}
          maxLength={400}
          onChange={(event) => onIdeaChange(event.target.value)}
        />
        <p className="mt-2 text-xs leading-relaxed text-ink-muted">
          {usingGemini ? t('voice.privacyHintGemini') : t('voice.privacyHint')}
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-bold text-ink">{t('wizard.story.languageLabel')}</label>
          <p className="mb-2 text-[11px] font-semibold text-ink-muted">{t('wizard.story.languageHint')}</p>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { value: 'en', label: 'English', hint: t('wizard.story.langEnHint') },
                { value: 'ar', label: 'العربية', hint: t('wizard.story.langArHint') },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => onLanguageChange(option.value)}
                className={`tile p-3 text-center ${language === option.value ? 'tile-selected' : ''}`}
              >
                <span className="block text-base font-extrabold">{option.label}</span>
                <span className="mt-0.5 block text-[11px] font-semibold text-ink-muted">{option.hint}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1 block text-sm font-bold text-ink">{t('wizard.story.genreLabel')}</label>
          <p className="mb-2 text-[11px] font-semibold text-ink-muted">&nbsp;</p>
          <select
            className="field"
            value={genre}
            onChange={(event) => onGenreChange(event.target.value as Genre)}
          >
            {GENRES.map((option) => (
              <option key={option} value={option}>
                {t(`genre.${option}` as TranslationKey)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-sm font-bold text-ink">
            {t('wizard.story.pagesLabel')} <span className="text-purple-dark">{pageCount}</span>
          </label>
          <input
            type="range"
            min={MIN_PAGES}
            max={maxPages}
            value={pageCount}
            className="range-accent w-full"
            onChange={(event) => onPageCountChange(Number(event.target.value))}
          />
          <div className="mt-1 flex justify-between text-xs font-semibold text-ink-muted">
            <span>{MIN_PAGES}</span>
            <span>{t('wizard.story.maxPages', { max: maxPages })}</span>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-bold text-ink">
            {t('wizard.story.ageLabel')} <span className="text-purple-dark">{age}</span>
          </label>
          <input
            type="range"
            min={1}
            max={12}
            value={age}
            className="range-accent w-full"
            onChange={(event) => onAgeChange(Number(event.target.value))}
          />
          <div className="mt-1 flex justify-between text-xs font-semibold text-ink-muted">
            <span>1</span>
            <span>12</span>
          </div>
        </div>
      </div>
    </div>
  );
}
