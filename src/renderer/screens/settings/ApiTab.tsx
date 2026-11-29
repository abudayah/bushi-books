import { useState } from 'react';
import { REGION_PRESETS } from '../../../shared/catalog';
import type { ConnectionTestResult, SafeConfig } from '../../../shared/types';
import { useI18n } from '../../i18n';
import { api, errorMessage } from '../../lib/api';
import { useApp } from '../../state/AppContext';

interface Props {
  token: string;
  config: SafeConfig;
}

export function ApiTab({ token, config }: Props) {
  const { refreshConfig, notify } = useApp();
  const { t } = useI18n();
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(config.api.baseUrl);
  const [imageApiKey, setImageApiKey] = useState('');
  const [imageBaseUrl, setImageBaseUrl] = useState(config.api.imageBaseUrl);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ConnectionTestResult | null>(null);

  const patch = () => ({
    baseUrl,
    imageBaseUrl,
    ...(apiKey ? { apiKey } : {}),
    ...(imageApiKey ? { imageApiKey } : {}),
  });

  const save = async () => {
    setBusy(true);
    try {
      await api.invoke('config:update', { token, patch: { api: patch() } });
      await refreshConfig();
      setApiKey('');
      setImageApiKey('');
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

  return (
    <div className="space-y-5">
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
        <p className="mt-1 text-xs font-semibold text-ink-muted">{t('api.keyHint')}</p>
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
        <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {busy ? t('api.savingButton') : t('api.saveButton')}
        </button>
        <button className="btn btn-gold" disabled={testing} onClick={() => void test()}>
          {testing ? t('api.testingButton') : t('api.testButton')}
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
