import { KeyRound, ShieldAlert, WifiOff } from 'lucide-react';
import type { AccessDenialReason, AiOperation } from '../../shared/access';
import { useI18n, type TranslationKey } from '../i18n';
import { Modal } from './Modal';

const FEATURE_KEY: Record<AiOperation, TranslationKey> = {
  generateStory: 'feature.story',
  explainWord: 'feature.wordHelp',
  transcribeVoice: 'feature.voice',
  generateImage: 'feature.illustration',
  regenerateImage: 'feature.illustration',
  readAloud: 'feature.readAloud',
  previewVoice: 'feature.voicePreview',
};

export interface AccessPromptState {
  operation: AiOperation;
  reason: AccessDenialReason;
}

interface Props {
  prompt: AccessPromptState | null;
  onActivate: () => void;
  onClose: () => void;
}

/**
 * One notice for every AI gate. An activated installation that is offline must never be
 * told to activate again, so the reason — not the access state — chooses the copy.
 */
export function AccessPrompt({ prompt, onActivate, onClose }: Props) {
  const { t } = useI18n();
  if (!prompt) return null;

  const feature = t(FEATURE_KEY[prompt.operation]);
  const needsActivation = prompt.reason === 'activation-required' || prompt.reason === 'revoked';

  const title =
    prompt.reason === 'revoked'
      ? t('accessPrompt.revokedTitle')
      : prompt.reason === 'offline'
        ? t('accessPrompt.offlineTitle')
        : prompt.reason === 'config-unavailable'
          ? t('accessPrompt.unavailableTitle')
          : prompt.reason === 'capability-disabled'
            ? t('accessPrompt.disabledTitle')
            : t('accessPrompt.title');

  const body =
    prompt.reason === 'revoked'
      ? t('accessPrompt.revokedBody')
      : prompt.reason === 'offline'
        ? t('accessPrompt.offlineBody')
        : prompt.reason === 'config-unavailable'
          ? t('accessPrompt.unavailableBody')
          : prompt.reason === 'capability-disabled'
            ? t('accessPrompt.disabledBody', { feature })
            : t('accessPrompt.body', { feature });

  const Icon = prompt.reason === 'offline' ? WifiOff : needsActivation ? KeyRound : ShieldAlert;

  return (
    <Modal open title={title} onClose={onClose}>
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border-2 border-ink bg-subtle">
            <Icon className="h-5 w-5 text-purple-dark" aria-hidden="true" />
          </span>
          <p className="text-sm font-semibold text-ink" role="status">
            {body}
          </p>
        </div>

        {needsActivation ? (
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className="btn btn-primary flex-1 py-2.5" onClick={onActivate}>
              {t('accessPrompt.activate')}
            </button>
            <button type="button" className="btn btn-ghost flex-1 py-2.5" onClick={onClose}>
              {t('accessPrompt.keepReading')}
            </button>
          </div>
        ) : (
          <button type="button" className="btn btn-primary w-full py-2.5" onClick={onClose}>
            {t('accessPrompt.dismiss')}
          </button>
        )}
      </div>
    </Modal>
  );
}