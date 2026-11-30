import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Square, TriangleAlert, Volume2, X } from 'lucide-react';
import {
  DEFAULT_GEMINI_STORY_MODEL,
  DEFAULT_TTS_SPEED,
  DEFAULT_TTS_TONE,
  DEFAULT_TTS_VOICE,
  filterCompatibleGeminiStoryModels,
  GEMINI_STORY_MODEL_PRESETS,
  GEMINI_TTS_VOICES,
  REGION_PRESETS,
} from '../../../shared/catalog';
import {
  TTS_SPEEDS,
  TTS_TONES,
  type ConnectionTestResult,
  type GeminiTestResult,
  type SafeConfig,
  type StoryProvider,
  type TtsProvider,
  type TtsSpeed,
  type TtsTone,
} from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import { api, errorMessage } from '../../lib/api';
import { audioDataUrlToBlobUrl } from '../../lib/audio';
import { useApp } from '../../state/AppContext';

interface Props {
  token: string;
  config: SafeConfig;
}

const STORY_PROVIDERS: {
  id: StoryProvider;
  labelKey: TranslationKey;
  badgeKey: TranslationKey;
  detailKey: TranslationKey;
}[] = [
  {
    id: 'alibaba',
    labelKey: 'api.provider.alibaba.label',
    badgeKey: 'api.provider.alibaba.badge',
    detailKey: 'api.provider.alibaba.detail',
  },
  {
    id: 'gemini',
    labelKey: 'api.provider.gemini.label',
    badgeKey: 'api.provider.gemini.badge',
    detailKey: 'api.provider.gemini.detail',
  },
];

const TTS_ENGINE_OPTIONS: {
  id: TtsProvider;
  labelKey: TranslationKey;
  badgeKey: TranslationKey;
  detailKey: TranslationKey;
}[] = [
  {
    id: 'gemini',
    labelKey: 'api.ttsProvider.gemini.label',
    badgeKey: 'api.ttsProvider.gemini.badge',
    detailKey: 'api.ttsProvider.gemini.detail',
  },
  {
    id: 'system',
    labelKey: 'api.ttsProvider.system.label',
    badgeKey: 'api.ttsProvider.system.badge',
    detailKey: 'api.ttsProvider.system.detail',
  },
];

const SYSTEM_PREVIEW_LINES = {
  en: 'Once upon a starry evening, a curious little lantern glowed softly and whispered, Ready for a brand-new adventure?',
  ar: 'في مساءٍ مضيءٍ بالنجوم، أضاءَ فانوسٌ صغيرٌ بلطفٍ وهمسَ قائلاً: هل أنتم مستعدون لمغامرةٍ جميلةٍ جديدة؟',
} as const;

const SYSTEM_SPEED_RATE: Record<TtsSpeed, number> = {
  slow: 0.8,
  normal: 0.95,
  lively: 1.12,
};

export function ApiTab({ token, config }: Props) {
  const { refreshConfig, notify } = useApp();
  const { t, lang } = useI18n();
  const [storyProvider, setStoryProvider] = useState<StoryProvider>(config.api.storyProvider ?? 'alibaba');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiStoryModel, setGeminiStoryModel] = useState<string>(
    config.api.geminiStoryModel || DEFAULT_GEMINI_STORY_MODEL,
  );
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiResult, setGeminiResult] = useState<GeminiTestResult | null>(null);

  const [ttsProvider, setTtsProvider] = useState<TtsProvider>(config.api.ttsProvider ?? 'system');
  const [ttsVoice, setTtsVoice] = useState<string>(config.api.ttsVoice || DEFAULT_TTS_VOICE);
  const [ttsTone, setTtsTone] = useState<TtsTone>(config.api.ttsTone ?? DEFAULT_TTS_TONE);
  const [ttsSpeed, setTtsSpeed] = useState<TtsSpeed>(config.api.ttsSpeed ?? DEFAULT_TTS_SPEED);
  const [ttsCustomDirection, setTtsCustomDirection] = useState<string>(config.api.ttsCustomDirection ?? '');
  const [previewState, setPreviewState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [previewStatus, setPreviewStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const previewRequestRef = useRef(0);

  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(config.api.baseUrl);
  const [imageApiKey, setImageApiKey] = useState('');
  const [imageBaseUrl, setImageBaseUrl] = useState(config.api.imageBaseUrl);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ConnectionTestResult | null>(null);

  const releasePreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, []);

  const stopPreview = useCallback(() => {
    previewRequestRef.current += 1;
    const audio = previewAudioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.src = '';
      previewAudioRef.current = null;
    }
    releasePreviewUrl();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPreviewState('idle');
  }, [releasePreviewUrl]);

  useEffect(() => () => stopPreview(), [stopPreview]);

  const discoveredStoryModels = useMemo(() => {
    const presetIds = new Set(GEMINI_STORY_MODEL_PRESETS.map((item) => item.id));
    const discovered = filterCompatibleGeminiStoryModels(geminiResult?.models ?? []).filter(
      (id) => !presetIds.has(id),
    );
    if (
      geminiStoryModel &&
      geminiStoryModel !== 'auto' &&
      !presetIds.has(geminiStoryModel) &&
      !discovered.includes(geminiStoryModel)
    ) {
      discovered.unshift(geminiStoryModel);
    }
    return discovered;
  }, [geminiResult?.models, geminiStoryModel]);

  const hasEffectiveGeminiKey = config.api.hasGeminiApiKey || geminiApiKey.trim().length > 0;
  const showGeminiCard = storyProvider === 'gemini' || ttsProvider === 'gemini';

  const patch = () => ({
    storyProvider,
    geminiStoryModel,
    ttsProvider,
    ttsVoice,
    ttsTone,
    ttsSpeed,
    ttsCustomDirection,
    baseUrl,
    imageBaseUrl,
    ...(apiKey ? { apiKey } : {}),
    ...(imageApiKey ? { imageApiKey } : {}),
    ...(geminiApiKey ? { geminiApiKey } : {}),
  });

  const save = async () => {
    setBusy(true);
    try {
      await api.invoke('config:update', { token, patch: { api: patch() } });
      await refreshConfig();
      setApiKey('');
      setImageApiKey('');
      setGeminiApiKey('');
      notify(t('api.savedToast'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.invoke('config:test', { token, api: patch() }));
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setTesting(false);
    }
  };

  const testGemini = async () => {
    setTestingGemini(true);
    setGeminiResult(null);
    try {
      setGeminiResult(
        await api.invoke('config:testGemini', {
          token,
          ...(geminiApiKey ? { geminiApiKey } : {}),
        }),
      );
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setTestingGemini(false);
    }
  };

  const previewVoice = async () => {
    if (previewState !== 'idle') {
      stopPreview();
      return;
    }

    setPreviewStatus(null);
    const reqId = previewRequestRef.current + 1;
    previewRequestRef.current = reqId;

    if (ttsProvider === 'system') {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setPreviewStatus({ ok: false, text: t('api.ttsPreviewNoSpeech') });
        return;
      }
      const utterance = new SpeechSynthesisUtterance(SYSTEM_PREVIEW_LINES[lang]);
      utterance.lang = lang === 'ar' ? 'ar' : 'en-US';
      utterance.rate = SYSTEM_SPEED_RATE[ttsSpeed] ?? 0.95;
      utterance.onend = () => {
        if (previewRequestRef.current === reqId) setPreviewState('idle');
      };
      utterance.onerror = () => {
        if (previewRequestRef.current === reqId) setPreviewState('idle');
      };
      setPreviewState('playing');
      setPreviewStatus({ ok: true, text: t('api.ttsPreviewSystemSuccess') });
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
      return;
    }

    setPreviewState('loading');
    try {
      const res = await api.invoke('tts:previewVoice', {
        token,
        language: lang,
        ...(geminiApiKey ? { geminiApiKey } : {}),
        ttsVoice,
        ttsTone,
        ttsCustomDirection,
        ttsSpeed,
      });
      if (previewRequestRef.current !== reqId) return;
      if (!res.ok || !res.audioDataUrl) {
        setPreviewState('idle');
        setPreviewStatus({ ok: false, text: t('api.ttsPreviewFailed', { reason: res.message }) });
        return;
      }

      releasePreviewUrl();
      const previewUrl = audioDataUrlToBlobUrl(res.audioDataUrl);
      previewUrlRef.current = previewUrl;
      const audio = new Audio(previewUrl);
      previewAudioRef.current = audio;
      audio.onended = () => {
        if (previewRequestRef.current === reqId) {
          previewAudioRef.current = null;
          releasePreviewUrl();
          setPreviewState('idle');
        }
      };
      audio.onerror = () => {
        if (previewRequestRef.current === reqId) {
          previewAudioRef.current = null;
          releasePreviewUrl();
          setPreviewState('idle');
          setPreviewStatus({ ok: false, text: t('api.ttsPreviewFailed', { reason: 'Audio playback error.' }) });
        }
      };
      setPreviewState('playing');
      await audio.play();
      if (previewRequestRef.current !== reqId) return;
      setPreviewStatus({
        ok: true,
        text: t('api.ttsPreviewSuccess', { voice: res.voice, model: res.model ?? 'Gemini TTS' }),
      });
    } catch (error) {
      if (previewRequestRef.current !== reqId) return;
      setPreviewState('idle');
      setPreviewStatus({ ok: false, text: t('api.ttsPreviewFailed', { reason: errorMessage(error) }) });
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-4 rounded-2xl border-2 border-ink bg-subtle p-4">
        <div>
          <p className="text-sm font-extrabold text-ink">{t('api.providerHeading')}</p>
          <p className="mt-0.5 text-xs font-semibold text-ink-muted">{t('api.providerSubtitle')}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t('api.providerAria')}>
          {STORY_PROVIDERS.map((option) => {
            const active = storyProvider === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setStoryProvider(option.id);
                  setGeminiResult(null);
                }}
                className={`tile p-3.5 text-start ${active ? 'tile-selected' : 'bg-surface'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-ink">{t(option.labelKey)}</span>
                  <span className={`chip ${active ? 'bg-surface' : ''}`}>{t(option.badgeKey)}</span>
                </div>
                <p className="mt-1 text-xs font-semibold text-ink-muted">{t(option.detailKey)}</p>
              </button>
            );
          })}
        </div>

        {showGeminiCard ? (
          <div className="space-y-4 rounded-2xl border-2 border-ink bg-surface p-4">
            <div>
              <label htmlFor="gemini-api-key" className="mb-1.5 block text-sm font-bold text-ink">
                {t('api.geminiKeyLabel')}
              </label>
              <input
                id="gemini-api-key"
                className="field font-mono"
                dir="ltr"
                type="password"
                autoComplete="off"
                placeholder={
                  config.api.hasGeminiApiKey
                    ? t('api.keyPlaceholderSaved', { hint: config.api.geminiApiKeyHint })
                    : 'AIza…'
                }
                value={geminiApiKey}
                onChange={(event) => setGeminiApiKey(event.target.value)}
              />
              <p className="mt-1 text-xs font-semibold text-ink-muted">{t('api.geminiKeyHint')}</p>
            </div>

            {storyProvider === 'gemini' ? (
              <div>
                <label htmlFor="gemini-story-model" className="mb-1.5 block text-sm font-bold text-ink">
                  {t('api.geminiModelLabel')}
                </label>
                <select
                  id="gemini-story-model"
                  className="field"
                  value={geminiStoryModel}
                  onChange={(event) => setGeminiStoryModel(event.target.value)}
                >
                  <optgroup label={t('api.geminiModelPresetsGroup')}>
                    {GEMINI_STORY_MODEL_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.id === 'auto'
                          ? t('api.geminiModelAuto')
                          : `${preset.label} (${preset.id})`}
                      </option>
                    ))}
                  </optgroup>
                  {discoveredStoryModels.length > 0 ? (
                    <optgroup label={t('api.geminiModelDiscoveredGroup')}>
                      {discoveredStoryModels.map((modelId) => (
                        <option key={modelId} value={modelId}>
                          {modelId}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </select>
                <p className="mt-1 text-xs font-semibold text-ink-muted">{t('api.geminiModelHint')}</p>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-gold"
                disabled={testingGemini}
                onClick={() => void testGemini()}
              >
                {testingGemini ? t('api.testingGeminiButton') : t('api.testGeminiButton')}
              </button>
              <span className="text-xs font-semibold text-ink-muted">{t('api.geminiAutoRouteHint')}</span>
            </div>

            {geminiResult ? (
              <div className="space-y-2 rounded-2xl border-2 border-ink bg-subtle p-3.5 text-sm font-semibold">
                <p className={`flex items-center gap-1.5 ${geminiResult.ok ? 'text-[#166534]' : 'text-[#BE123C]'}`}>
                  {geminiResult.ok ? (
                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  {geminiResult.message}
                </p>
                {geminiResult.models.length > 0 ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-ink-muted">
                      {t('api.geminiModelsReported', { count: geminiResult.models.length })}
                    </summary>
                    <p className="mt-2 break-words font-mono text-[11px] text-ink-muted" dir="ltr">
                      {geminiResult.models.join(', ')}
                    </p>
                  </details>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Dad-only Expressive Read-Aloud Voice Controls */}
      <div className="space-y-4 rounded-2xl border-2 border-ink bg-subtle p-4">
        <div>
          <p className="text-sm font-extrabold text-ink">{t('api.ttsHeading')}</p>
          <p className="mt-0.5 text-xs font-semibold text-ink-muted">{t('api.ttsSubtitle')}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t('api.ttsProviderAria')}>
          {TTS_ENGINE_OPTIONS.map((option) => {
            const active = ttsProvider === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  stopPreview();
                  setPreviewStatus(null);
                  setTtsProvider(option.id);
                }}
                className={`tile p-3.5 text-start ${active ? 'tile-selected' : 'bg-surface'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-ink">{t(option.labelKey)}</span>
                  <span className={`chip ${active ? 'bg-surface' : ''}`}>{t(option.badgeKey)}</span>
                </div>
                <p className="mt-1 text-xs font-semibold text-ink-muted">{t(option.detailKey)}</p>
              </button>
            );
          })}
        </div>

        <div className="space-y-4 rounded-2xl border-2 border-ink bg-surface p-4">
          {ttsProvider === 'gemini' && !hasEffectiveGeminiKey ? (
            <p className="rounded-xl border-2 border-ink bg-subtle px-3 py-2 text-xs font-bold text-[#B45309]">
              {t('api.ttsNeedsGeminiKey')}
            </p>
          ) : null}

          {ttsProvider === 'gemini' ? (
            <>
              <div>
                <label htmlFor="tts-voice-select" className="mb-1.5 block text-sm font-bold text-ink">
                  {t('api.ttsVoiceLabel')}
                </label>
                <select
                  id="tts-voice-select"
                  className="field"
                  value={ttsVoice}
                  onChange={(event) => {
                    stopPreview();
                    setTtsVoice(event.target.value);
                  }}
                >
                  {GEMINI_TTS_VOICES.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {t(`api.ttsVoice.${preset.id}` as TranslationKey)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <p className="mb-1.5 text-sm font-bold text-ink">{t('api.ttsToneLabel')}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {TTS_TONES.map((toneOption) => {
                    const active = ttsTone === toneOption;
                    return (
                      <button
                        key={toneOption}
                        type="button"
                        onClick={() => {
                          stopPreview();
                          setTtsTone(toneOption);
                        }}
                        className={`rounded-xl border-2 border-ink px-3 py-2 text-start text-xs font-extrabold transition ${
                          active
                            ? 'bg-gold text-ink shadow-ink-sm'
                            : 'bg-subtle text-ink-muted hover:bg-surface'
                        }`}
                      >
                        {t(`api.ttsTone.${toneOption}` as TranslationKey)}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}

          <div>
            <p className="mb-1.5 text-sm font-bold text-ink">{t('api.ttsSpeedLabel')}</p>
            <div className="flex flex-wrap gap-2">
              {TTS_SPEEDS.map((speedOption) => {
                const active = ttsSpeed === speedOption;
                return (
                  <button
                    key={speedOption}
                    type="button"
                    onClick={() => {
                      stopPreview();
                      setTtsSpeed(speedOption);
                    }}
                    className={`rounded-full border-2 border-ink px-4 py-1.5 text-xs font-extrabold transition ${
                      active
                        ? 'bg-gold text-ink shadow-ink-sm'
                        : 'bg-subtle text-ink-muted hover:bg-surface'
                    }`}
                  >
                    {t(`api.ttsSpeed.${speedOption}` as TranslationKey)}
                  </button>
                );
              })}
            </div>
          </div>

          {ttsProvider === 'gemini' ? (
            <div>
              <label htmlFor="tts-custom-direction" className="mb-1.5 block text-sm font-bold text-ink">
                {t('api.ttsCustomDirectionLabel')}
              </label>
              <input
                id="tts-custom-direction"
                className="field"
                maxLength={240}
                placeholder={t('api.ttsCustomDirectionPlaceholder')}
                value={ttsCustomDirection}
                onChange={(event) => setTtsCustomDirection(event.target.value)}
              />
              <p className="mt-1 text-xs font-semibold text-ink-muted">{t('api.ttsCustomDirectionHint')}</p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="btn btn-gold flex items-center gap-2"
              disabled={previewState === 'loading'}
              onClick={() => void previewVoice()}
            >
              {previewState === 'playing' ? (
                <Square className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
              {previewState === 'loading'
                ? t('api.ttsPreviewingButton')
                : previewState === 'playing'
                  ? t('api.ttsStopPreviewButton')
                  : t('api.ttsPreviewButton')}
            </button>
            {previewStatus ? (
              <span className={`flex items-center gap-1.5 text-xs font-bold ${previewStatus.ok ? 'text-[#166534]' : 'text-[#BE123C]'}`}>
                {previewStatus.ok ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                {previewStatus.text}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-bold text-ink">{t('api.keyLabel')}</label>
        <input
          className="field font-mono"
          dir="ltr"
          type="password"
          autoComplete="off"
          placeholder={
            config.api.hasApiKey
              ? t('api.keyPlaceholderSaved', { hint: config.api.apiKeyHint })
              : 'sk-…'
          }
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
        />
        <p className="mt-1 text-xs font-semibold text-ink-muted">
          {storyProvider === 'gemini' ? t('api.keyHintGeminiActive') : t('api.keyHint')}
        </p>
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-bold text-ink">{t('api.baseUrlLabel')}</label>
        <input
          className="field font-mono text-sm"
          dir="ltr"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
        />
        <div className="mt-2 flex flex-wrap gap-2">
          {REGION_PRESETS.map((preset) => {
            const active = baseUrl.replace(/\/+$/, '') === preset.baseUrl;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => setBaseUrl(preset.baseUrl)}
                className={`rounded-full border-2 border-ink px-3 py-1 text-xs font-bold transition ${
                  active ? 'bg-gold text-ink shadow-ink-sm' : 'bg-surface text-ink-muted hover:bg-subtle'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs font-semibold text-ink-muted">{t('api.regionHint')}</p>
      </div>

      <div className="rounded-2xl border-2 border-ink bg-subtle p-4">
        <p className="mb-3 text-sm font-extrabold text-ink">{t('api.imageOverrideTitle')}</p>
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-ink">{t('api.imageKeyLabel')}</label>
            <input
              className="field font-mono"
              dir="ltr"
              type="password"
              autoComplete="off"
              placeholder={
                config.api.hasImageApiKey
                  ? t('api.imageKeySaved', { hint: config.api.imageApiKeyHint })
                  : t('api.imageKeyReuse')
              }
              value={imageApiKey}
              onChange={(event) => setImageApiKey(event.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-ink">{t('api.imageEndpointLabel')}</label>
            <input
              className="field font-mono text-sm"
              dir="ltr"
              placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
              value={imageBaseUrl}
              onChange={(event) => setImageBaseUrl(event.target.value)}
            />
            <p className="mt-1 text-xs font-semibold text-ink-muted">{t('api.imageEndpointHint')}</p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {busy ? t('api.savingButton') : t('api.saveButton')}
        </button>
        <button type="button" className="btn btn-gold" disabled={testing} onClick={() => void test()}>
          {testing ? t('api.testingButton') : t('api.testAlibabaButton')}
        </button>
      </div>

      {result ? (
        <div className="space-y-2 rounded-2xl border-2 border-ink bg-surface p-4 text-sm font-semibold">
          <p className={`flex items-center gap-1.5 ${result.ok ? 'text-[#166534]' : 'text-[#BE123C]'}`}>
            {result.ok ? (
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <X className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            {result.message}
          </p>
          {result.imageOk !== null ? (
            <p className={`flex items-center gap-1.5 ${result.imageOk ? 'text-[#166534]' : 'text-[#B45309]'}`}>
              {result.imageOk ? (
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              {result.imageMessage}
            </p>
          ) : null}
          {result.models.length > 0 ? (
            <details>
              <summary className="cursor-pointer text-xs text-ink-muted">
                {t('api.modelsReported', { count: result.models.length })}
              </summary>
              <p className="mt-2 break-words font-mono text-[11px] text-ink-muted" dir="ltr">
                {result.models.join(', ')}
              </p>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
