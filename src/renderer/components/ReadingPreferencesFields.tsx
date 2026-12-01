import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_TTS_SPEED, DEFAULT_TTS_VOICE } from '../../shared/catalog';
import { TTS_SPEEDS, TTS_VOICES, type BookLanguage, type TtsVoice } from '../../shared/types';
import { useI18n, type TranslationKey } from '../i18n';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/AppContext';

interface Props {
  language: BookLanguage;
  idPrefix: string;
}

/** Storyteller Voice and Reading Speed, shared by the reader popover and Settings. */
export function ReadingPreferencesFields({ language, idPrefix }: Props) {
  const { config, setPreferences, requestAi, reportAiError, notify } = useApp();
  const { t } = useI18n();
  const [previewing, setPreviewing] = useState(false);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const previewRef = useRef<HTMLAudioElement | null>(null);

  const voice = config?.reading.voice ?? DEFAULT_TTS_VOICE;
  const speed = config?.reading.speed ?? DEFAULT_TTS_SPEED;

  const stopPreview = useCallback(() => {
    const audio = previewRef.current;
    if (audio) {
      audio.pause();
      audio.src = '';
      previewRef.current = null;
    }
    setPreviewPlaying(false);
  }, []);

  useEffect(() => () => stopPreview(), [stopPreview]);

  const preview = async () => {
    if (previewRef.current) {
      stopPreview();
      return;
    }
    if (!requestAi('previewVoice')) return;
    setPreviewing(true);
    try {
      const result = await api.invoke('tts:previewVoice', { language, ttsVoice: voice, ttsSpeed: speed });
      if (result.ok && result.audioDataUrl) {
        const audio = new Audio(result.audioDataUrl);
        previewRef.current = audio;
        audio.onended = () => {
          if (previewRef.current === audio) previewRef.current = null;
          setPreviewPlaying(false);
        };
        await audio.play();
        setPreviewPlaying(true);
      } else {
        notify(t('reading.previewFailed', { reason: result.message }), 'bad');
      }
    } catch (error) {
      if (!reportAiError('previewVoice', error)) notify(t('reading.previewFailed', { reason: errorMessage(error) }), 'bad');
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor={`${idPrefix}-voice`} className="block text-xs font-extrabold uppercase tracking-wide text-ink-muted">
          {t('reading.voiceLabel')}
        </label>
        <select
          id={`${idPrefix}-voice`}
          className="field text-sm"
          value={voice}
          onChange={(event) => {
            stopPreview();
            void setPreferences({ reading: { voice: event.target.value as TtsVoice } });
          }}
        >
          {TTS_VOICES.map((option) => (
            <option key={option} value={option}>
              {t(`reading.voice.${option}` as TranslationKey)}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <span className="block text-xs font-extrabold uppercase tracking-wide text-ink-muted">
          {t('reading.speedLabel')}
        </span>
        <div className="flex rounded-full border-2 border-ink bg-subtle p-1" role="group" aria-label={t('reading.speedLabel')}>
          {TTS_SPEEDS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={speed === option}
              onClick={() => {
                stopPreview();
                void setPreferences({ reading: { speed: option } });
              }}
              className={`flex-1 rounded-full px-2 py-1 text-xs font-bold transition ${
                speed === option ? 'bg-purple text-surface' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {t(`reading.speed.${option}` as TranslationKey)}
            </button>
          ))}
        </div>
      </div>

      <button type="button" className="btn btn-ghost w-full py-2 text-xs" disabled={previewing} onClick={() => void preview()}>
        {previewing ? t('reading.previewing') : previewPlaying ? t('reading.stopPreview') : t('reading.preview')}
      </button>
    </div>
  );
}