import {
  Book,
  BookOpen,
  Gift,
  Images,
  Library,
  MessageSquare,
  Palette,
  Sparkles,
  Sunrise,
  type LucideIcon,
} from 'lucide-react';
import {
  BOOK_LAYOUT_CHOICES,
  COMIC_PANEL_COUNTS,
  ILLUSTRATION_FREQUENCIES,
  type ComicPanelCount,
  type IllustrationFrequency,
  type PageLayoutChoice,
} from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';

const FREQ_ICONS: Record<IllustrationFrequency, LucideIcon> = {
  'every-page': Palette,
  'every-2-3-pages': Images,
  'cover-only': Book,
  'bushi-decides': Sparkles,
};

const LAYOUT_ICONS: Record<PageLayoutChoice, LucideIcon> = {
  'picture-book': Sunrise,
  'text-and-picture': BookOpen,
  'comic-book': MessageSquare,
  'chapter-book': Library,
  'surprise-me': Gift,
};

function PanelDiagram({ count }: { count: ComicPanelCount }) {
  return (
    <div
      className={`mx-auto grid h-10 w-12 gap-1 rounded-lg border-2 border-ink bg-surface p-1 ${
        count === 3 ? 'grid-cols-2' : count === 2 ? 'grid-cols-1' : 'grid-cols-2'
      }`}
      aria-hidden="true"
    >
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className={`rounded-sm border border-ink/60 bg-subtle ${count === 3 && i === 0 ? 'col-span-2' : ''}`}
        />
      ))}
    </div>
  );
}

interface Props {
  illustrationFrequency: IllustrationFrequency;
  pageLayout: PageLayoutChoice;
  comicPanelCount: ComicPanelCount;
  onFrequencyChange: (value: IllustrationFrequency) => void;
  onLayoutChange: (value: PageLayoutChoice) => void;
  onPanelCountChange: (value: ComicPanelCount) => void;
}

export function BookStyleStep({
  illustrationFrequency,
  pageLayout,
  comicPanelCount,
  onFrequencyChange,
  onLayoutChange,
  onPanelCountChange,
}: Props) {
  const { t } = useI18n();

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-extrabold text-ink">{t('wizard.book.heading')}</h2>
        <p className="mt-0.5 text-sm text-ink-muted">{t('wizard.book.subtitle')}</p>
      </div>

      <section className="space-y-2.5">
        <div>
          <label className="block text-sm font-extrabold text-ink">{t('wizard.book.freqLabel')}</label>
          <p className="text-xs font-semibold text-ink-muted">{t('wizard.book.freqHint')}</p>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {ILLUSTRATION_FREQUENCIES.map((option) => {
            const Icon = FREQ_ICONS[option];
            return (
            <button
              key={option}
              type="button"
              onClick={() => onFrequencyChange(option)}
              aria-pressed={illustrationFrequency === option}
              className={`tile flex flex-col items-start gap-1 p-3.5 text-start ${
                illustrationFrequency === option ? 'tile-selected' : ''
              }`}
            >
              <Icon className="h-6 w-6 text-purple-dark" aria-hidden="true" />
              <span className="text-sm font-extrabold text-ink">
                {t(`wizard.freq.${option}` as TranslationKey)}
              </span>
              <span className="text-xs font-semibold text-ink-muted">
                {t(`wizard.freq.${option}.desc` as TranslationKey)}
              </span>
            </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-2.5">
        <label className="block text-sm font-extrabold text-ink">{t('wizard.book.layoutLabel')}</label>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {BOOK_LAYOUT_CHOICES.map((option) => {
            const Icon = LAYOUT_ICONS[option];
            return (
            <button
              key={option}
              type="button"
              onClick={() => onLayoutChange(option)}
              aria-pressed={pageLayout === option}
              className={`tile flex flex-col items-start gap-1 p-3.5 text-start ${
                pageLayout === option ? 'tile-selected' : ''
              }`}
            >
              <Icon className="h-6 w-6 text-purple-dark" aria-hidden="true" />
              <span className="text-sm font-extrabold text-ink">
                {t(`wizard.layout.${option}` as TranslationKey)}
              </span>
              <span className="text-xs font-semibold text-ink-muted">
                {t(`wizard.layout.${option}.desc` as TranslationKey)}
              </span>
            </button>
            );
          })}
        </div>
      </section>

      {pageLayout === 'comic-book' ? (
        <section className="space-y-2.5 rounded-2xl border-2 border-ink bg-subtle/60 p-4">
          <div>
            <label className="block text-sm font-extrabold text-ink">{t('wizard.book.panelsLabel')}</label>
            <p className="text-xs font-semibold text-ink-muted">{t('wizard.book.panelsHint')}</p>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            {COMIC_PANEL_COUNTS.map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => onPanelCountChange(count)}
                aria-pressed={comicPanelCount === count}
                className={`tile flex flex-col items-center gap-1.5 p-3 text-center ${
                  comicPanelCount === count ? 'tile-selected' : 'bg-surface'
                }`}
              >
                <PanelDiagram count={count} />
                <span className="text-xs font-extrabold text-ink">
                  {t('wizard.book.panelsCount', { count })}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
