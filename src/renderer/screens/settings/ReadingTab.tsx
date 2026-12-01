import { ReadingPreferencesFields } from '../../components/ReadingPreferencesFields';
import { useI18n } from '../../i18n';
import { useApp } from '../../state/AppContext';

export function ReadingTab() {
  const { config } = useApp();
  const { t } = useI18n();
  const language = config?.uiLanguage === 'ar' ? 'ar' : 'en';

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold text-ink">{t('reading.title')}</h2>
        <p className="mt-1 text-sm font-semibold text-ink-muted">{t('reading.subtitle')}</p>
      </div>
      <div className="max-w-md">
        <ReadingPreferencesFields language={language} idPrefix="settings" />
      </div>
    </div>
  );
}