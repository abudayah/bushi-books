import { useEffect, useState } from 'react';
import type { BookGenerationUsage, ModelKind, RouteTask, RuntimeInfo } from '../../../shared/types';
import { api, errorMessage, formatDate } from '../../lib/api';
import { useApp } from '../../state/AppContext';

function formatCount(n: number): string {
  return n.toLocaleString();
}

function cachePercent(entry: Pick<BookGenerationUsage, 'inputTokens' | 'cachedTokens'>): string | null {
  if (!entry.inputTokens || !entry.cachedTokens) return null;
  const pct = Math.min(100, Math.round((entry.cachedTokens / entry.inputTokens) * 100));
  return `${pct}% cached`;
}

const TASK_LABELS: Record<RouteTask, string> = {
  outline: 'Outline',
  story: 'Story',
  cover: 'Cover',
  page: 'Page illustrations',
};

const KIND_LABELS: Record<ModelKind, string> = {
  text: 'Text',
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
};

const KINDS: ModelKind[] = ['text', 'image', 'audio', 'video'];

function StatusBadge({ on }: { on: boolean }) {
  return <span className={`chip ${on ? 'chip-gold' : ''}`}>{on ? 'Active' : 'Off'}</span>;
}

export function RuntimeTab({ token }: { token: string }) {
  const { config, refreshConfig, notify } = useApp();
  const [info, setInfo] = useState<RuntimeInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const debugOn = config?.debugMode === true;

  useEffect(() => {
    void api
      .invoke('config:runtimeInfo')
      .then(setInfo)
      .catch((error) => notify(errorMessage(error), 'bad'));
  }, [notify]);

  const toggleDebug = async () => {
    setBusy(true);
    try {
      await api.invoke('config:update', { token, patch: { debugMode: !debugOn } });
      await refreshConfig();
      notify(debugOn ? 'Debug Mode off — back to pure magic.' : 'Debug Mode on — live telemetry during generation.', 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  if (!info) return <div className="h-40 animate-pulse rounded-2xl bg-subtle" />;

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-800">Debug Mode</p>
          <p className="mt-0.5 text-xs text-slate-600">
            Show a plain live model &amp; generation output box below the progress screen. Hidden for kids when off.
          </p>
        </div>
        <button
          role="switch"
          aria-checked={debugOn}
          aria-label="Dad Debug Mode"
          className={`rounded-md border px-3.5 py-1.5 text-xs font-semibold transition ${
            debugOn
              ? 'border-slate-800 bg-slate-800 text-white'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
          }`}
          disabled={busy}
          onClick={() => void toggleDebug()}
        >
          {debugOn ? 'ON' : 'OFF'}
        </button>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-ink-muted">Smart model routing</h3>
          <span className={`chip ${config?.api.storyProvider === 'gemini' ? 'chip-gold' : ''}`}>
            Storyteller + Voice: {config?.api.storyProvider === 'gemini' ? 'Google Gemini' : 'Alibaba Bailian'}
          </span>
        </div>
        <div className="space-y-2">
          {info.routing.map((route) => (
            <div key={route.task} className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-ink bg-surface px-4 py-3">
              <span className="w-36 shrink-0 text-sm font-bold text-ink">{TASK_LABELS[route.task]}</span>
              <span className="flex flex-wrap items-center gap-1.5">
                {route.models.map((model, index) => (
                  <span key={model} className="flex items-center gap-1.5">
                    {index > 0 ? <span className="text-xs font-bold text-ink-muted">→</span> : null}
                    <span className={`chip ${index === 0 ? 'chip-gold' : ''}`}>{model}</span>
                  </span>
                ))}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">
          Recent book token &amp; image usage
        </h3>
        {!info.recentUsage || info.recentUsage.length === 0 ? (
          <div className="rounded-2xl border-2 border-ink bg-subtle px-4 py-3 text-xs font-semibold text-ink-muted">
            Token and image counts will appear here after your next book is created.
          </div>
        ) : (
          <div className="space-y-2.5">
            {(() => {
              const totals = info.recentUsage.reduce(
                (acc, item) => ({
                  inputTokens: acc.inputTokens + item.inputTokens,
                  outputTokens: acc.outputTokens + item.outputTokens,
                  cachedTokens: acc.cachedTokens + item.cachedTokens,
                  imageCount: acc.imageCount + item.imageCount,
                }),
                { inputTokens: 0, outputTokens: 0, cachedTokens: 0, imageCount: 0 },
              );
              const totalCache = cachePercent(totals);
              return (
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-ink bg-subtle px-4 py-3 font-mono text-xs font-bold text-ink">
                  <span className="chip chip-gold">{info.recentUsage.length} recent book(s)</span>
                  <span>In: {formatCount(totals.inputTokens)}</span>
                  <span>· Out: {formatCount(totals.outputTokens)}</span>
                  {totals.cachedTokens > 0 ? (
                    <span>
                      · Cached: {formatCount(totals.cachedTokens)}
                      {totalCache ? ` (${totalCache})` : ''}
                    </span>
                  ) : null}
                  <span>· Images: {formatCount(totals.imageCount)}</span>
                </div>
              );
            })()}

            <div className="space-y-2">
              {info.recentUsage.slice(0, 8).map((entry) => {
                const hit = cachePercent(entry);
                return (
                  <div
                    key={`${entry.bookId}-${entry.completedAt}`}
                    className="rounded-2xl border-2 border-ink bg-surface px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-ink">{entry.bookTitle}</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`chip ${entry.provider === 'gemini' ? 'chip-gold' : ''}`}>
                          {entry.provider === 'gemini' ? 'Gemini' : 'Alibaba'}
                        </span>
                        <span className="text-[11px] font-semibold text-ink-muted">{formatDate(entry.completedAt)}</span>
                      </div>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] font-semibold text-ink-muted">
                      <span>In: {formatCount(entry.inputTokens)}</span>
                      <span>Out: {formatCount(entry.outputTokens)}</span>
                      {entry.cachedTokens > 0 ? (
                        <span className="text-[#166534]">
                          Cached: {formatCount(entry.cachedTokens)}
                          {hit ? ` (${hit})` : ''}
                        </span>
                      ) : null}
                      {entry.thinkingTokens ? <span>Thinking: {formatCount(entry.thinkingTokens)}</span> : null}
                      <span>Images: {entry.imageCount}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">Available Alibaba models</h3>
        <div className="space-y-3">
          {KINDS.map((kind) => {
            const models = info.catalog.filter((model) => model.kind === kind);
            if (models.length === 0) return null;
            return (
              <div key={kind} className="rounded-2xl border-2 border-ink bg-subtle px-4 py-3">
                <p className="mb-2 text-xs font-extrabold uppercase tracking-wider text-ink">{KIND_LABELS[kind]}</p>
                <div className="flex flex-wrap gap-1.5">
                  {models.map((model) => (
                    <span key={model.id} className={`chip ${model.enabled ? 'chip-gold' : ''}`} title={model.id}>
                      {model.label}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">Built-in skills</h3>
        <div className="space-y-2">
          {info.skills.length === 0 ? (
            <p className="text-sm font-semibold text-ink-muted">No skills are bundled with this build.</p>
          ) : (
            info.skills.map((skill) => (
              <div key={skill.id} className="flex items-start gap-3 rounded-2xl border-2 border-ink bg-surface px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-ink">{skill.name}</p>
                  <p className="mt-0.5 text-xs font-semibold text-ink-muted">{skill.description}</p>
                </div>
                <StatusBadge on={skill.enabled} />
              </div>
            ))
          )}
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">Remote MCP servers</h3>
        <div className="space-y-2">
          {info.mcpServers.map((server) => (
            <div key={server.id} className="flex items-start gap-3 rounded-2xl border-2 border-ink bg-surface px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-ink">{server.name}</p>
                <p className="mt-0.5 break-all font-mono text-xs text-ink-muted">{server.url}</p>
              </div>
              <StatusBadge on={server.enabled} />
            </div>
          ))}
        </div>
      </section>

      <p className="text-xs font-semibold text-ink-muted">
        Managed in code — updates automatically with each GitHub release.
      </p>
    </div>
  );
}