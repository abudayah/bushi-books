import { useState } from 'react';
import { REGION_PRESETS } from '../../../shared/catalog';
import type { ConnectionTestResult, GeminiTestResult, SafeConfig, StoryProvider } from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import { api, errorMessage } from '../../lib/api';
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

export function ApiTab({ token, config }: Props) {
  const { refreshConfig, notify } = useApp();
  const { t } = useI18n();
  const [storyProvider, setStoryProvider] = useState<StoryProvider>(config.api.storyProvider ?? 'alibaba');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiResult, setGeminiResult] = useState<GeminiTestResult | null>(null);

  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(config.api.baseUrl);
  const [imageApiKey, setImageApiKey] = useState('');
  const [imageBaseUrl, setImageBaseUrl] = useState(config.api.imageBaseUrl);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ConnectionTestResult | null>(null);

  const patch = () => ({
    storyProvider,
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

        {storyProvider === 'gemini' ? (
          <div className="space-y-3 rounded-2xl border-2 border-ink bg-surface p-4">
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
                <p className={geminiResult.ok ? 'text-[#166534]' : 'text-[#BE123C]'}>
                  {geminiResult.ok ? '✓' : '✕'} {geminiResult.message}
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
          <p className={result.ok ? 'text-[#166534]' : 'text-[#BE123C]'}>
            {result.ok ? '✓' : '✕'} {result.message}
          </p>
          {result.imageOk !== null ? (
            <p className={result.imageOk ? 'text-[#166534]' : 'text-[#B45309]'}>
              {result.imageOk ? '✓' : '!'} {result.imageMessage}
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
