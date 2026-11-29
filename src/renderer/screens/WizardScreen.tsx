import { useState } from 'react';
import { resolveBookFormat } from '../../shared/creative';
import { HARD_MAX_PAGES } from '../../shared/limits';
import type {
  BookLanguage,
  ComicPanelCount,
  Genre,
  IllustrationFrequency,
  PageLayoutChoice,
  StoryCharacter,
  StoryPlot,
  StorySetting,
} from '../../shared/types';
import { BookStyleStep } from '../components/wizard/BookStyleStep';
import { CharactersStep } from '../components/wizard/CharactersStep';
import { ReviewStep } from '../components/wizard/ReviewStep';
import { StoryStep } from '../components/wizard/StoryStep';
import { WizardStepper, type WizardStepIndex } from '../components/wizard/WizardStepper';
import { WorldStep } from '../components/wizard/WorldStep';
import { useI18n } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  onStarted: (jobId: string, bookId: string) => void;
  onCancel: () => void;
}

export function WizardScreen({ onStarted, onCancel }: Props) {
  const { activeProfile, config, usage, notify, refreshUsage } = useApp();
  const { t, isRtl } = useI18n();
  const maxPages = Math.min(HARD_MAX_PAGES, config?.limits.maxPages ?? HARD_MAX_PAGES);

  const [step, setStep] = useState<WizardStepIndex>(0);
  const [title, setTitle] = useState('');
  const [idea, setIdea] = useState('');
  // Story language defaults to the current UI language initially, and stays 100% independent of app UI language.
  const [language, setLanguage] = useState<BookLanguage>(config?.uiLanguage === 'ar' ? 'ar' : 'en');
  const [genre, setGenre] = useState<Genre>('adventure');
  const [pageCount, setPageCount] = useState(Math.min(8, maxPages));
  const [age, setAge] = useState(activeProfile?.age ?? 7);

  // Creative studio options (all optional with smart defaults)
  const [characters, setCharacters] = useState<StoryCharacter[]>([]);
  const [setting, setSetting] = useState<StorySetting>('bushi-decides');
  const [customSetting, setCustomSetting] = useState('');
  const [plot, setPlot] = useState<StoryPlot>('bushi-decides');
  const [illustrationFrequency, setIllustrationFrequency] = useState<IllustrationFrequency>('bushi-decides');
  const [pageLayout, setPageLayout] = useState<PageLayoutChoice>('text-and-picture');
  const [comicPanelCount, setComicPanelCount] = useState<ComicPanelCount>(3);
  const [busy, setBusy] = useState(false);

  const limitReached = usage?.remaining !== null && usage?.remaining !== undefined && usage.remaining <= 0;
  const usingGemini = config?.api.storyProvider === 'gemini';
  const hasStoryKey = usingGemini ? Boolean(config?.api.hasGeminiApiKey) : Boolean(config?.api.hasApiKey);

  const start = async () => {
    if (!activeProfile) {
      notify(t('wizard.pickReaderError'), 'bad');
      return;
    }
    setBusy(true);
    try {
      const format = resolveBookFormat(pageLayout, 'chapter', age, genre);
      const result = await api.invoke('generate:start', {
        profileId: activeProfile.id,
        title,
        idea,
        format,
        genre,
        language,
        pageCount,
        age,
        characters,
        setting,
        customSetting: setting === 'custom' ? customSetting : undefined,
        plot,
        illustrationFrequency,
        pageLayout,
        comicPanelCount: pageLayout === 'comic-book' ? comicPanelCount : undefined,
      });
      await refreshUsage();
      onStarted(result.jobId, result.bookId);
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const prevStep = () => {
    if (step === 0) onCancel();
    else setStep((step - 1) as WizardStepIndex);
  };

  const nextStep = () => {
    if (step < 4) setStep((step + 1) as WizardStepIndex);
  };

  const backArrow = isRtl ? '→' : '←';
  const nextArrow = isRtl ? '←' : '→';

  return (
    <div className="fade-in mx-auto max-w-3xl space-y-4">
      {!hasStoryKey ? (
        <div className="rounded-2xl border-2 border-ink bg-gold px-4 py-3 text-sm font-bold text-ink">
          {usingGemini ? t('wizard.noGeminiKeyBanner') : t('wizard.noApiBanner')}
        </div>
      ) : null}
      {limitReached ? (
        <div className="rounded-2xl border-2 border-ink bg-[#FFE4E6] px-4 py-3 text-sm font-bold text-[#BE123C]">
          {t('wizard.limitBanner')}
        </div>
      ) : null}

      <div className="card space-y-5 p-6">
        <div className="flex items-center gap-4">
          <img
            src="./icon.png"
            alt="Bushi"
            className="h-14 w-14 rounded-2xl border-2 border-ink shadow-ink-sm"
          />
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-extrabold text-ink">{t('wizard.title')}</h1>
            <p className="text-sm text-ink-muted">{t('wizard.subtitle')}</p>
          </div>
        </div>

        <WizardStepper step={step} onSelect={setStep} characterCount={characters.length} />

        <div className="pt-1">
          {step === 0 ? (
            <StoryStep
              title={title}
              idea={idea}
              language={language}
              genre={genre}
              pageCount={pageCount}
              maxPages={maxPages}
              age={age}
              hasApiKey={hasStoryKey}
              usingGemini={usingGemini}
              onTitleChange={setTitle}
              onIdeaChange={setIdea}
              onLanguageChange={setLanguage}
              onGenreChange={setGenre}
              onPageCountChange={setPageCount}
              onAgeChange={setAge}
            />
          ) : step === 1 ? (
            <CharactersStep
              characters={characters}
              storyLanguage={language}
              hasApiKey={hasStoryKey}
              onChange={setCharacters}
            />
          ) : step === 2 ? (
            <WorldStep
              setting={setting}
              customSetting={customSetting}
              plot={plot}
              storyLanguage={language}
              hasApiKey={hasStoryKey}
              onSettingChange={setSetting}
              onCustomSettingChange={setCustomSetting}
              onPlotChange={setPlot}
            />
          ) : step === 3 ? (
            <BookStyleStep
              illustrationFrequency={illustrationFrequency}
              pageLayout={pageLayout}
              comicPanelCount={comicPanelCount}
              onFrequencyChange={setIllustrationFrequency}
              onLayoutChange={setPageLayout}
              onPanelCountChange={setComicPanelCount}
            />
          ) : (
            <ReviewStep
              title={title}
              idea={idea}
              language={language}
              genre={genre}
              pageCount={pageCount}
              age={age}
              characters={characters}
              setting={setting}
              customSetting={customSetting}
              plot={plot}
              illustrationFrequency={illustrationFrequency}
              pageLayout={pageLayout}
              comicPanelCount={comicPanelCount}
              onJump={setStep}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-subtle pt-4">
          <p className="text-sm text-ink-muted">
            {t('wizard.writtenBy')}{' '}
            <span className="font-extrabold text-ink">{activeProfile?.name ?? '—'}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-ghost" onClick={prevStep} disabled={busy}>
              {backArrow} {t('common.back')}
            </button>
            {step < 4 ? (
              <>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy || limitReached}
                  onClick={() => void start()}
                >
                  {t('wizard.quickCreate')}
                </button>
                <button type="button" className="btn btn-primary" onClick={nextStep} disabled={busy}>
                  {t('common.next')} {nextArrow}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-gold"
                disabled={busy || limitReached}
                onClick={() => void start()}
              >
                {busy ? t('wizard.starting') : t('wizard.createBook')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
