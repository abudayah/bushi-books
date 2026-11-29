import {
  STORY_PLOTS,
  STORY_SETTINGS,
  type BookLanguage,
  type StoryPlot,
  type StorySetting,
} from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import { VoiceInput } from '../VoiceInput';

const SETTING_ICONS: Record<StorySetting, string> = {
  'enchanted-forest': '🌲',
  'underwater-kingdom': '🐠',
  'outer-space': '🚀',
  'dinosaur-island': '🦕',
  'magical-school': '🏰',
  'desert-adventure': '🐪',
  'futuristic-city': '🌆',
  custom: '🌈',
  'bushi-decides': '✨',
};

const PLOT_ICONS: Record<StoryPlot, string> = {
  'exciting-adventure': '🗺️',
  'solving-mystery': '🔍',
  'hidden-treasure': '💎',
  'rescuing-someone': '🛟',
  'making-friend': '💛',
  'magical-power': '⚡',
  'going-on-journey': '🧭',
  'surprise-adventure': '🎁',
  'bushi-decides': '✨',
};

interface Props {
  setting: StorySetting;
  customSetting: string;
  plot: StoryPlot;
  storyLanguage: BookLanguage;
  hasApiKey: boolean;
  onSettingChange: (value: StorySetting) => void;
  onCustomSettingChange: (value: string) => void;
  onPlotChange: (value: StoryPlot) => void;
}

export function WorldStep({
  setting,
  customSetting,
  plot,
  storyLanguage,
  hasApiKey,
  onSettingChange,
  onCustomSettingChange,
  onPlotChange,
}: Props) {
  const { t } = useI18n();

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-extrabold text-ink">{t('wizard.world.heading')}</h2>
        <p className="mt-0.5 text-sm text-ink-muted">{t('wizard.world.subtitle')}</p>
      </div>

      <section className="space-y-2.5">
        <label className="block text-sm font-extrabold text-ink">{t('wizard.world.settingLabel')}</label>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {STORY_SETTINGS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onSettingChange(option)}
              aria-pressed={setting === option}
              className={`tile flex flex-col items-start gap-1 p-3 text-start ${
                setting === option ? 'tile-selected' : ''
              }`}
            >
              <span className="text-2xl leading-none" aria-hidden="true">
                {SETTING_ICONS[option]}
              </span>
              <span className="text-xs font-extrabold leading-snug text-ink">
                {t(`wizard.setting.${option}` as TranslationKey)}
              </span>
              <span className="text-[11px] font-semibold leading-snug text-ink-muted">
                {t(`wizard.setting.${option}.desc` as TranslationKey)}
              </span>
            </button>
          ))}
        </div>

        {setting === 'custom' ? (
          <div className="mt-3 space-y-2 rounded-2xl border-2 border-ink bg-subtle/60 p-3.5">
            <label className="block text-xs font-extrabold text-ink">
              {t('wizard.world.customSettingLabel')}
            </label>
            <VoiceInput
              language={storyLanguage}
              disabled={!hasApiKey}
              compact
              onTranscript={(transcript) =>
                onCustomSettingChange(
                  ((customSetting.trim() ? customSetting.trim() + ' ' : '') + transcript).slice(0, 200),
                )
              }
            />
            <input
              className="field text-sm"
              dir={storyLanguage === 'ar' ? 'rtl' : 'ltr'}
              placeholder={t('wizard.world.customSettingPlaceholder')}
              value={customSetting}
              maxLength={200}
              onChange={(event) => onCustomSettingChange(event.target.value)}
            />
          </div>
        ) : null}
      </section>

      <section className="space-y-2.5">
        <label className="block text-sm font-extrabold text-ink">{t('wizard.world.plotLabel')}</label>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {STORY_PLOTS.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => onPlotChange(option)}
              aria-pressed={plot === option}
              className={`tile flex flex-col items-start gap-1 p-3 text-start ${
                plot === option ? 'tile-selected' : ''
              }`}
            >
              <span className="text-2xl leading-none" aria-hidden="true">
                {PLOT_ICONS[option]}
              </span>
              <span className="text-xs font-extrabold leading-snug text-ink">
                {t(`wizard.plot.${option}` as TranslationKey)}
              </span>
              <span className="text-[11px] font-semibold leading-snug text-ink-muted">
                {t(`wizard.plot.${option}.desc` as TranslationKey)}
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
