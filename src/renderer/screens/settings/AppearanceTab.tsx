import { useState } from 'react';
import { Check } from 'lucide-react';
import { THEME_DEFINITIONS } from '../../../shared/themes';
import type { AppTheme, UiLanguage } from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import { errorMessage } from '../../lib/api';
import { useApp } from '../../state/AppContext';

export function AppearanceTab() {
  const { config, setPreferences, notify } = useApp();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  const activeTheme: AppTheme = config?.theme ?? 'classic';
  const activeLang: UiLanguage = config?.uiLanguage ?? 'en';

  const selectTheme = async (theme: AppTheme) => {
    if (theme === activeTheme || busy) return;
    setBusy(true);
    try {
      await setPreferences({ theme });
      notify(t('appearance.savedToast'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const selectLanguage = async (uiLanguage: UiLanguage) => {
    if (uiLanguage === activeLang || busy) return;
    setBusy(true);
    try {
      await setPreferences({ uiLanguage });
      notify(uiLanguage === 'ar' ? 'تم حفظ التفضيلات!' : 'Preferences saved!', 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-extrabold text-ink">{t('appearance.themeHeading')}</h2>
          <p className="mt-0.5 text-xs font-semibold text-ink-muted">{t('appearance.themeSubtitle')}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          {THEME_DEFINITIONS.map((theme, idx) => {
            const selected = activeTheme === theme.id;
            const [canvas, subtle, primary, accent, ink] = theme.swatches;
            return (
              <button
                key={theme.id}
                type="button"
                disabled={busy}
                aria-pressed={selected}
                onClick={() => void selectTheme(theme.id)}
                className={`tile flex flex-col gap-3 p-3.5 text-start lg:col-span-2 ${idx === 3 ? 'lg:col-start-2' : ''} ${
                  selected ? 'tile-selected' : 'bg-surface'
                }`}
              >
                {/* Mini visual preview card */}
                <div
                  className="flex h-16 w-full flex-col justify-between rounded-xl border-2 p-2.5"
                  style={{ backgroundColor: canvas, borderColor: ink }}
                  aria-hidden="true"
                >
                  <div className="flex items-center justify-between">
                    <span className="h-2.5 w-12 rounded-full" style={{ backgroundColor: ink, opacity: 0.75 }} />
                    <span className="h-3.5 w-3.5 rounded-full border" style={{ backgroundColor: accent, borderColor: ink }} />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-4 flex-1 rounded-md border" style={{ backgroundColor: subtle, borderColor: ink }} />
                    <span className="h-4 w-10 rounded-md border" style={{ backgroundColor: primary, borderColor: ink }} />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-extrabold text-ink">
                      {t(`appearance.theme.${theme.id}` as TranslationKey)}
                    </span>
                    {selected ? (
                      <span className="chip chip-gold text-[10px]">
                        <Check className="h-3 w-3" aria-hidden="true" />
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs font-semibold text-ink-muted">
                    {t(`appearance.theme.${theme.id}.desc` as TranslationKey)}
                  </p>
                </div>

                {/* Color swatches */}
                <div className="flex items-center gap-1.5" aria-hidden="true">
                  {theme.swatches.map((hex, idx) => (
                    <span
                      key={idx}
                      className="h-4 w-4 rounded-full border border-ink/50"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-3 border-t-2 border-subtle pt-5">
        <div>
          <h2 className="text-base font-extrabold text-ink">{t('appearance.langHeading')}</h2>
          <p className="mt-0.5 text-xs font-semibold text-ink-muted">{t('appearance.langSubtitle')}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              { id: 'en', badge: 'EN', labelKey: 'appearance.lang.en', descKey: 'appearance.lang.en.desc' },
              { id: 'ar', badge: 'ع', labelKey: 'appearance.lang.ar', descKey: 'appearance.lang.ar.desc' },
            ] as const
          ).map((option) => {
            const selected = activeLang === option.id;
            return (
              <button
                key={option.id}
                type="button"
                disabled={busy}
                aria-pressed={selected}
                onClick={() => void selectLanguage(option.id)}
                className={`tile flex items-center gap-3 p-4 text-start ${selected ? 'tile-selected' : 'bg-surface'}`}
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border-2 border-ink bg-subtle text-lg font-extrabold text-ink">
                  {option.badge}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-base font-extrabold text-ink">{t(option.labelKey)}</span>
                    {selected ? (
                      <span className="chip chip-gold text-[10px]">
                        <Check className="h-3 w-3" aria-hidden="true" />
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs font-semibold text-ink-muted">{t(option.descKey)}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
