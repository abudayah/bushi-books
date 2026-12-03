import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, HandHeart, Sparkles, Zap } from 'lucide-react';
import { hasStoryCredentials } from '../../shared/access';
import { resolveBookFormat } from '../../shared/creative';
import { HARD_MAX_PAGES } from '../../shared/limits';
import {
  MAX_ACTIVE_CUSTOM_SKILLS,
  TASHKEEL_LEVELS,
  type BookLanguage,
  type ComicPanelCount,
  type CustomSkill,
  type Genre,
  type IllustrationFrequency,
  type PageLayoutChoice,
  type StoryCharacter,
  type StoryPlot,
  type StorySetting,
  type TashkeelLevel,
} from '../../shared/types';
import { CustomSkillsModal } from '../components/CustomSkillsModal';
import { BookStyleStep } from '../components/wizard/BookStyleStep';
import { CharactersStep } from '../components/wizard/CharactersStep';
import { ReviewStep } from '../components/wizard/ReviewStep';
import { StoryStep } from '../components/wizard/StoryStep';
import { WizardStepper, type WizardStepIndex } from '../components/wizard/WizardStepper';
import { WorldStep } from '../components/wizard/WorldStep';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { track, telemetryEvents, ageBandFor } from '../lib/telemetry';
import { useApp } from '../state/AppContext';

interface Props {
  onStarted: (jobId: string, bookId: string) => void;
  onCancel: () => void;
}

export function WizardScreen({ onStarted, onCancel }: Props) {
  const { activeProfile, config, usage, notify, refreshUsage, accessState } = useApp();
  const { t } = useI18n();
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

  const startedRef = useRef(false);
  const funnelRef = useRef({ step, language, pageCount, age, pageLayout });
  useEffect(() => {
    funnelRef.current = { step, language, pageCount, age, pageLayout };
  });
  useEffect(
    () => () => {
      if (startedRef.current) return;
      const ctx = funnelRef.current;
      track(
        telemetryEvents.wizardAbandoned({
          stepIndex: ctx.step,
          ageBand: ageBandFor(ctx.age),
          bookLanguage: ctx.language,
          pageCount: ctx.pageCount,
          layoutChoice: ctx.pageLayout,
        }),
      );
    },
    [],
  );

  // Classroom & Sunnah options (all optional, off by default)
  const [includeAdhkar, setIncludeAdhkar] = useState(false);
  const [includeHadith, setIncludeHadith] = useState(false);
  const [tashkeelLevel, setTashkeelLevel] = useState<TashkeelLevel>('auto');
  const [customSkills, setCustomSkills] = useState<CustomSkill[]>([]);
  const [customSkillIds, setCustomSkillIds] = useState<string[]>([]);
  const [skillsModalOpen, setSkillsModalOpen] = useState(false);

  const refreshCustomSkills = useCallback(async () => {
    try {
      setCustomSkills(await api.invoke('customSkills:list'));
    } catch {
      setCustomSkills([]);
    }
  }, []);

  useEffect(() => {
    void refreshCustomSkills();
  }, [refreshCustomSkills]);

  const availableSkills = customSkills.filter((skill) => skill.enabled);
  const selectedSkillIds = customSkillIds
    .filter((id) => availableSkills.some((skill) => skill.id === id))
    .slice(0, MAX_ACTIVE_CUSTOM_SKILLS);

  const toggleSkill = (skill: CustomSkill) => {
    const selected = selectedSkillIds.includes(skill.id);
    setCustomSkillIds(
      selected ? selectedSkillIds.filter((id) => id !== skill.id) : [...selectedSkillIds, skill.id],
    );
    void api
      .invoke('cloud:enqueueEvent', {
        type: 'skill.select',
        payload: {
          skillId: skill.id,
          selected: !selected,
          compiled: {
            title: skill.title,
            appliesTo: skill.appliesTo,
            ageBands: skill.ageBands,
            languages: skill.languages,
          },
        },
      })
      .catch(() => undefined);
  };

  const limitReached = usage?.remaining !== null && usage?.remaining !== undefined && usage.remaining <= 0;
  const usingGemini = config?.api.storyProvider === 'gemini';
  const hasStoryKey = hasStoryCredentials({
    accessState,
    storyProvider: config?.api.storyProvider,
    hasApiKey: config?.api.hasApiKey,
    hasGeminiApiKey: config?.api.hasGeminiApiKey,
  });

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
        includeAdhkar,
        includeHadith,
        tashkeelLevel: language === 'ar' ? tashkeelLevel : undefined,
        customSkillIds: selectedSkillIds,
      });
      startedRef.current = true;
      track(
        telemetryEvents.wizardCompleted({
          stepIndex: step,
          ageBand: ageBandFor(age),
          bookLanguage: language,
          pageCount,
          layoutChoice: pageLayout,
        }),
      );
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

  return (
    <div className="fade-in mx-auto max-w-3xl space-y-4">
      {!hasStoryKey ? (
        <div className="rounded-2xl border-2 border-ink bg-gold px-4 py-3 text-sm font-bold text-[var(--on-accent)]">
          {usingGemini ? t('wizard.noGeminiKeyBanner') : t('wizard.noApiBanner')}
        </div>
      ) : null}
      {limitReached ? (
        <div className="rounded-2xl border-2 border-ink bg-[var(--danger-bg)] px-4 py-3 text-sm font-bold text-[var(--danger-text)]">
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

        {step >= 3 ? (
          <section className="space-y-4 rounded-2xl border-2 border-ink bg-subtle/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-extrabold text-ink">{t('wizard.sunnah.heading')}</h2>
                <p className="text-xs font-semibold text-ink-muted">{t('wizard.sunnah.subtitle')}</p>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={includeAdhkar}
                className={`tile flex flex-col items-start gap-1 p-3 text-start ${includeAdhkar ? 'tile-selected' : ''}`}
                onClick={() => setIncludeAdhkar((value) => !value)}
              >
                <span className="flex items-center gap-1.5 text-sm font-extrabold text-ink">
                  <HandHeart className="h-4 w-4 shrink-0 text-purple-dark" aria-hidden="true" />
                  {t('wizard.sunnah.adhkar')}
                </span>
                <span className="text-xs font-semibold text-ink-muted">{t('wizard.sunnah.adhkarHint')}</span>
              </button>
              <button
                type="button"
                aria-pressed={includeHadith}
                className={`tile flex flex-col items-start gap-1 p-3 text-start ${includeHadith ? 'tile-selected' : ''}`}
                onClick={() => setIncludeHadith((value) => !value)}
              >
                <span className="flex items-center gap-1.5 text-sm font-extrabold text-ink">
                  <BookOpen className="h-4 w-4 shrink-0 text-purple-dark" aria-hidden="true" />
                  {t('wizard.sunnah.hadith')}
                </span>
                <span className="text-xs font-semibold text-ink-muted">{t('wizard.sunnah.hadithHint')}</span>
              </button>
            </div>

            {language === 'ar' ? (
              <div className="space-y-1.5">
                <span className="block text-xs font-extrabold text-ink">{t('wizard.sunnah.tashkeel')}</span>
                <div className="flex flex-wrap gap-1.5">
                  {TASHKEEL_LEVELS.map((level) => (
                    <button
                      key={level}
                      type="button"
                      aria-pressed={tashkeelLevel === level}
                      className={`chip ${tashkeelLevel === level ? 'chip-gold' : ''}`}
                      onClick={() => setTashkeelLevel(level)}
                    >
                      {t(`wizard.tashkeel.${level}` as TranslationKey)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-ink">{t('wizard.sunnah.skillsLabel')}</span>
                <span className="text-xs font-bold text-ink-muted">
                  {t('skills.selectedCount', { count: selectedSkillIds.length, max: MAX_ACTIVE_CUSTOM_SKILLS })} ·{' '}
                  {t('skills.maxActiveHint')}
                </span>
              </div>
              {availableSkills.length === 0 ? (
                <p className="text-xs font-semibold text-ink-muted">{t('skills.noneAvailable')}</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {availableSkills.map((skill) => {
                    const selected = selectedSkillIds.includes(skill.id);
                    const blocked = !selected && selectedSkillIds.length >= MAX_ACTIVE_CUSTOM_SKILLS;
                    return (
                      <button
                        key={skill.id}
                        type="button"
                        aria-pressed={selected}
                        disabled={blocked}
                        title={blocked ? t('skills.limitReached') : undefined}
                        className={`chip ${selected ? 'chip-gold' : ''}`}
                        onClick={() => toggleSkill(skill)}
                      >
                        {skill.title}
                      </button>
                    );
                  })}
                </div>
              )}
              {selectedSkillIds.length >= MAX_ACTIVE_CUSTOM_SKILLS ? (
                <p className="text-xs font-bold text-ink-muted">{t('skills.limitReached')}</p>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost px-3 py-1 text-sm"
                onClick={() => setSkillsModalOpen(true)}
              >
                {t('skills.manageButton')}
              </button>
            </div>
          </section>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t-2 border-subtle pt-4">
          <p className="text-sm text-ink-muted">
            {t('wizard.writtenBy')}{' '}
            <span className="font-extrabold text-ink">{activeProfile?.name ?? '—'}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-ghost flex items-center gap-2" onClick={prevStep} disabled={busy}>
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
              {t('common.back')}
            </button>
            {step < 4 ? (
              <>
                <button
                  type="button"
                  className="btn btn-ghost flex items-center gap-2"
                  disabled={busy || limitReached}
                  onClick={() => void start()}
                >
                  <Zap className="h-4 w-4" aria-hidden="true" />
                  {t('wizard.quickCreate')}
                </button>
                <button type="button" className="btn btn-primary flex items-center gap-2" onClick={nextStep} disabled={busy}>
                  {t('common.next')}
                  <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-gold flex items-center gap-2"
                disabled={busy || limitReached}
                onClick={() => void start()}
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                {busy ? t('wizard.starting') : t('wizard.createBook')}
              </button>
            )}
          </div>
        </div>
      </div>

      <CustomSkillsModal
        open={skillsModalOpen}
        skills={customSkills}
        onClose={() => setSkillsModalOpen(false)}
        onChanged={refreshCustomSkills}
      />
    </div>
  );
}
