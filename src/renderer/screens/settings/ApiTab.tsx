import { useState } from 'react';
import { REGION_PRESETS } from '../../../shared/catalog';
import type { ConnectionTestResult, GeminiTestResult, SafeConfig, StoryProvider } from '../../../shared/types';
import { api, errorMessage } from '../../lib/api';
import { useApp } from '../../state/AppContext';

interface Props {
  token: string;
  config: SafeConfig;
}

const STORY_PROVIDERS: { id: StoryProvider; label: string; badge: string; detail: string }[] = [
  {
    id: 'alibaba',
    label: 'Alibaba Bailian',
    badge: 'Default',
    detail: 'Qwen writes stories, transcribes voice & generates illustrations',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    badge: 'Storyteller + Voice',
    detail: 'Gemini 2.5 Pro & Flash write stories & transcribe voice; Alibaba generates illustrations',
  },
];

export function ApiTab({ token, config }: Props) {
  const { refreshConfig, notify } = useApp();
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
          <p className="text-sm font-extrabold text-ink">Storyteller &amp; Voice Provider</p>
          <p className="mt-0.5 text-xs font-semibold text-ink-muted">
            Pick who writes stories and transcribes voice-to-text. Illustrations always stay on Alibaba Bailian.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Storyteller Provider">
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
                className={`tile p-3.5 text-left ${active ? 'tile-selected' : 'bg-surface'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-ink">{option.label}</span>
                  <span className={`chip ${active ? 'bg-surface' : ''}`}>{option.badge}</span>
                </div>
                <p className="mt-1 text-xs font-semibold text-ink-muted">{option.detail}</p>
              </button>
            );
          })}
        </div>

        {storyProvider === 'gemini' ? (
          <div className="space-y-3 rounded-2xl border-2 border-ink bg-surface p-4">
            <div>
              <label htmlFor="gemini-api-key" className="mb-1.5 block text-sm font-bold text-ink">
                Google Gemini API Key
              </label>
              <input
                id="gemini-api-key"
                className="field font-mono"
                type="password"
                autoComplete="off"
                placeholder={
                  config.api.hasGeminiApiKey
                    ? `Saved (${config.api.geminiApiKeyHint}) — type to replace`
                    : 'AIza…'
                }
                value={geminiApiKey}
                onChange={(event) => setGeminiApiKey(event.target.value)}
              />
              <p className="mt-1 text-xs font-semibold text-ink-muted">
                Used for story writing &amp; voice-to-text; Alibaba still generates illustrations. Stored only on this
                computer in config.json.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn btn-gold"
                disabled={testingGemini}
                onClick={() => void testGemini()}
              >
                {testingGemini ? 'Testing Gemini…' : 'Test Gemini Key'}
              </button>
              <span className="text-xs font-semibold text-ink-muted">
                Auto-routes Gemini 2.5 Pro &amp; Flash with automatic fallback.
              </span>
            </div>

            {geminiResult ? (
              <div className="space-y-2 rounded-2xl border-2 border-ink bg-subtle p-3.5 text-sm font-semibold">
                <p className={geminiResult.ok ? 'text-[#166534]' : 'text-[#BE123C]'}>
                  {geminiResult.ok ? '✓' : '✕'} {geminiResult.message}
                </p>
                {geminiResult.models.length > 0 ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-ink-muted">
                      {geminiResult.models.length} Gemini model(s) reported
                    </summary>
                    <p className="mt-2 break-words font-mono text-[11px] text-ink-muted">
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
          {storyProvider === 'gemini'
            ? 'Still powers all book illustrations. Stored only on this computer in config.json.'
            : 'Stored only on this computer in config.json. Never committed, never sent anywhere except Alibaba.'}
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
                type="button"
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

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save API settings'}
        </button>
        <button type="button" className="btn btn-gold" disabled={testing} onClick={() => void test()}>
          {testing ? 'Testing…' : 'Test Alibaba connection'}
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