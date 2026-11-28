import { useState } from 'react';
import { REGION_PRESETS } from '../../../shared/catalog';
import type { ConnectionTestResult, SafeConfig } from '../../../shared/types';
import { api, errorMessage } from '../../lib/api';
import { useApp } from '../../state/AppContext';

interface Props {
  token: string;
  config: SafeConfig;
}

export function ApiTab({ token, config }: Props) {
  const { refreshConfig, notify } = useApp();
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
      notify('API settings saved.', 'good');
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
        <label className="mb-1.5 block text-sm font-bold text-ink">Alibaba Token Plan API key</label>
        <input
          className="field font-mono"
          type="password"
          autoComplete="off"
          placeholder={config.api.hasApiKey ? `Saved (${config.api.apiKeyHint}) — type to replace` : 'sk-…'}
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
        />
        <p className="mt-1 text-xs font-semibold text-ink-muted">
          Stored only on this computer in config.json. Never committed, never sent anywhere except Alibaba.
        </p>
      </div>

      <div>
        <label className="mb-1.5 block text-sm font-bold text-ink">Base URL (OpenAI-compatible)</label>
        <input className="field font-mono text-sm" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
        <div className="mt-2 flex flex-wrap gap-2">
          {REGION_PRESETS.map((preset) => {
            const active = baseUrl.replace(/\/+$/, '') === preset.baseUrl;
            return (
              <button
                key={preset.id}
                onClick={() => setBaseUrl(preset.baseUrl)}
                className={`rounded-full border-2 border-ink px-3 py-1 text-xs font-bold transition ${
                  active ? 'bg-gold text-ink shadow-[0_3px_0_#2D1B4E]' : 'bg-surface text-ink-muted hover:bg-subtle'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs font-semibold text-ink-muted">
          Singapore is the default: it answers reliably from outside China, where Beijing times out.
        </p>
      </div>

      <div className="rounded-2xl border-2 border-ink bg-subtle p-4">
        <p className="mb-3 text-sm font-extrabold text-ink">Optional image API override</p>
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-ink">Image API key (blank = reuse main key)</label>
            <input
              className="field font-mono"
              type="password"
              autoComplete="off"
              placeholder={config.api.hasImageApiKey ? `Saved (${config.api.imageApiKeyHint})` : 'reuse main key'}
              value={imageApiKey}
              onChange={(event) => setImageApiKey(event.target.value)}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-bold text-ink">Image endpoint (blank = derive from Base URL)</label>
            <input
              className="field font-mono text-sm"
              placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
              value={imageBaseUrl}
              onChange={(event) => setImageBaseUrl(event.target.value)}
            />
            <p className="mt-1 text-xs font-semibold text-ink-muted">
              Alibaba image models use the synchronous multimodal-generation API. A custom non-Alibaba endpoint is
              treated as OpenAI-compatible /images/generations.
            </p>
          </div>
        </div>
      </div>

      <div className="flex gap-2">
        <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save API settings'}
        </button>
        <button className="btn btn-gold" disabled={testing} onClick={() => void test()}>
          {testing ? 'Testing…' : 'Test connection'}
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
                {result.models.length} models reported by the endpoint
              </summary>
              <p className="mt-2 break-words font-mono text-[11px] text-ink-muted">{result.models.join(', ')}</p>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}