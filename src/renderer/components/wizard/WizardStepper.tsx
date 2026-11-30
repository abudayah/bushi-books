import { Earth, NotebookPen, Palette, Sparkles, Users, type LucideIcon } from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n';

export type WizardStepIndex = 0 | 1 | 2 | 3 | 4;

interface StepDef {
  index: WizardStepIndex;
  icon: LucideIcon;
  labelKey: TranslationKey;
}

export const WIZARD_STEPS: readonly StepDef[] = [
  { index: 0, icon: NotebookPen, labelKey: 'wizard.step.story' },
  { index: 1, icon: Users, labelKey: 'wizard.step.characters' },
  { index: 2, icon: Earth, labelKey: 'wizard.step.world' },
  { index: 3, icon: Palette, labelKey: 'wizard.step.book' },
  { index: 4, icon: Sparkles, labelKey: 'wizard.step.create' },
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
            <item.icon className="h-5 w-5 text-purple-dark" aria-hidden="true" />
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
