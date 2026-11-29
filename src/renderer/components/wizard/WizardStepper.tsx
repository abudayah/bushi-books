import { useI18n, type TranslationKey } from '../../i18n';

export type WizardStepIndex = 0 | 1 | 2 | 3 | 4;

interface StepDef {
  index: WizardStepIndex;
  icon: string;
  labelKey: TranslationKey;
}

export const WIZARD_STEPS: readonly StepDef[] = [
  { index: 0, icon: '📝', labelKey: 'wizard.step.story' },
  { index: 1, icon: '🦸', labelKey: 'wizard.step.characters' },
  { index: 2, icon: '🌍', labelKey: 'wizard.step.world' },
  { index: 3, icon: '🎨', labelKey: 'wizard.step.book' },
  { index: 4, icon: '✨', labelKey: 'wizard.step.create' },
] as const;

interface Props {
  step: WizardStepIndex;
  onSelect: (step: WizardStepIndex) => void;
  characterCount: number;
}

export function WizardStepper({ step, onSelect, characterCount }: Props) {
  const { t } = useI18n();
  return (
    <nav aria-label={t('wizard.title')} className="grid grid-cols-5 gap-2">
      {WIZARD_STEPS.map((item) => {
        const active = item.index === step;
        const visited = item.index < step;
        return (
          <button
            key={item.index}
            type="button"
            onClick={() => onSelect(item.index)}
            aria-current={active ? 'step' : undefined}
            className={`tile flex flex-col items-center gap-1 px-2 py-2.5 text-center ${
              active ? 'tile-selected' : visited ? 'bg-surface' : ''
            }`}
          >
            <span className="text-lg leading-none" aria-hidden="true">
              {item.icon}
            </span>
            <span className="line-clamp-1 text-[11px] font-extrabold leading-tight sm:text-xs">
              {t(item.labelKey)}
              {item.index === 1 && characterCount > 0 ? ` (${characterCount})` : ''}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
