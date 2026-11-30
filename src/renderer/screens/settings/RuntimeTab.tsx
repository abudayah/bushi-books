import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { BookGenerationUsage, DiagnosticsReport, ModelKind, ProviderUsageBreakdown, RuntimeInfo, StoryProvider } from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import { api, errorMessage, formatDate } from '../../lib/api';
import { useApp } from '../../state/AppContext';

const KINDS: ModelKind[] = ['text', 'image', 'audio', 'video'];

function formatCount(n: number): string {
  return n.toLocaleString();
}

function resolveProviderBreakdown(entry: BookGenerationUsage): { provider: StoryProvider; usage: ProviderUsageBreakdown }[] {
  if (entry.byProvider) {
    const rows: { provider: StoryProvider; usage: ProviderUsageBreakdown }[] = [];
    for (const provider of ['gemini', 'alibaba'] as const) {
      const usage = entry.byProvider[provider];
      if (usage) rows.push({ provider, usage });
    }
    if (rows.length > 0) return rows;
  }
  // Legacy entries recorded before per-provider tracking: Gemini wrote the story, Alibaba painted the images.
  if (entry.provider === 'gemini' && entry.imageCount > 0) {
    const rows: { provider: StoryProvider; usage: ProviderUsageBreakdown }[] = [];
    if (entry.inputTokens > 0 || entry.outputTokens > 0 || entry.cachedTokens > 0 || entry.thinkingTokens) {
      rows.push({
        provider: 'gemini',
        usage: {
          inputTokens: entry.inputTokens,
          outputTokens: entry.outputTokens,
          cachedTokens: entry.cachedTokens,
          ...(entry.thinkingTokens ? { thinkingTokens: entry.thinkingTokens } : {}),
          imageCount: 0,
        },
      });
    }
    rows.push({
      provider: 'alibaba',
      usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, imageCount: entry.imageCount },
    });
    return rows;
  }
  return [
    {
      provider: entry.provider,
      usage: {
        inputTokens: entry.inputTokens,
        outputTokens: entry.outputTokens,
        cachedTokens: entry.cachedTokens,
        ...(entry.thinkingTokens ? { thinkingTokens: entry.thinkingTokens } : {}),
        imageCount: entry.imageCount,
      },
    },
  ];
}

function cacheRatio(entry: Pick<BookGenerationUsage, 'inputTokens' | 'cachedTokens'>): number | null {
  if (!entry.inputTokens || !entry.cachedTokens) return null;
  return Math.min(100, Math.round((entry.cachedTokens / entry.inputTokens) * 100));
}

export function RuntimeTab({ token }: { token: string }) {
  const { config, refreshConfig, notify } = useApp();
  const { t } = useI18n();
  const [info, setInfo] = useState<RuntimeInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const debugOn = config?.debugMode === true;

  const loadDiagnostics = () =>
    api
      .invoke('diagnostics:report', { token })
      .then(setDiagnostics)
      .catch((error) => notify(errorMessage(error), 'bad'));

  useEffect(() => {
    void loadDiagnostics();
  }, [token]);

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
      notify(debugOn ? t('settings.debugOffToast') : t('settings.debugOnToast'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const exportDiagnostics = async () => {
    setDiagnosticsBusy(true);
    try {
      const result = await api.invoke('diagnostics:export', { token });
      if (result.ok) notify(t('runtime.diagnosticsSaved'), 'good');
      else if (!result.cancelled) notify(result.message, 'bad');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  const copyDiagnostics = async () => {
    setDiagnosticsBusy(true);
    try {
      const report = await api.invoke('diagnostics:report', { token });
      setDiagnostics(report);
      await navigator.clipboard.writeText(report.text || t('runtime.diagnosticsEmpty'));
      notify(t('runtime.diagnosticsCopied'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  const clearDiagnostics = async () => {
    setDiagnosticsBusy(true);
    try {
      await api.invoke('diagnostics:clear', { token });
      await loadDiagnostics();
      notify(t('runtime.diagnosticsCleared'), 'good');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setDiagnosticsBusy(false);
    }
  };

  const exportBackup = async () => {
    setBackupBusy(true);
    try {
      const result = await api.invoke('library:exportBackup', { token });
      if (result.ok) notify(result.message, 'good');
      else if (!result.cancelled) notify(result.message, 'bad');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBackupBusy(false);
    }
  };

  const importBackup = async () => {
    setBackupBusy(true);
    try {
      const result = await api.invoke('library:importBackup', { token });
      if (result.ok) notify(result.message, 'good');
      else if (!result.cancelled) notify(result.message, 'bad');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBackupBusy(false);
    }
  };

  if (!info) return <div className="h-40 animate-pulse rounded-2xl bg-subtle" />;

  const activeProviderLabel =
    config?.api.storyProvider === 'gemini'
      ? t('api.provider.gemini.label')
      : t('api.provider.alibaba.label');

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-800">{t('runtime.debugTitle')}</p>
          <p className="mt-0.5 text-xs text-slate-600">{t('runtime.debugSubtitle')}</p>
        </div>
        <button
          role="switch"
          aria-checked={debugOn}
          aria-label={t('runtime.debugAria')}
          className={`rounded-md border px-3.5 py-1.5 text-xs font-semibold transition ${
            debugOn
              ? 'border-slate-800 bg-slate-800 text-white'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
          }`}
          disabled={busy}
          onClick={() => void toggleDebug()}
        >
          {debugOn ? t('common.on') : t('common.offUpper')}
        </button>
      </section>

      <section className="rounded-lg border border-slate-300 bg-slate-50 px-4 py-3">
        <p className="text-sm font-semibold text-slate-800">{t('runtime.diagnosticsTitle')}</p>
        <p className="mt-0.5 text-xs text-slate-600">{t('runtime.diagnosticsSubtitle')}</p>
        <p className="mt-2 text-xs font-semibold text-slate-700" role="status" aria-live="polite">
          {diagnostics === null
            ? t('runtime.diagnosticsLoading')
            : diagnostics.count === 0
              ? t('runtime.diagnosticsNone')
              : t('runtime.diagnosticsCount', {
                  count: diagnostics.count,
                  when: diagnostics.lastAt ? formatDate(diagnostics.lastAt) : '—',
                })}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-ghost px-3 py-1.5 text-xs"
            disabled={diagnosticsBusy}
            onClick={() => void exportDiagnostics()}
          >
            {t('runtime.diagnosticsExport')}
          </button>
          <button
            type="button"
            className="btn btn-ghost px-3 py-1.5 text-xs"
            disabled={diagnosticsBusy}
            onClick={() => void copyDiagnostics()}
          >
            {t('runtime.diagnosticsCopy')}
          </button>
          <button
            type="button"
            className="btn btn-ghost px-3 py-1.5 text-xs"
            disabled={diagnosticsBusy || diagnostics?.count === 0}
            onClick={() => void clearDiagnostics()}
          >
            {t('runtime.diagnosticsClear')}
          </button>
        </div>
      </section>

      <section className="rounded-lg border border-slate-300 bg-slate-50 px-4 py-3">
        <p className="text-sm font-semibold text-slate-800">{t('runtime.backupTitle')}</p>
        <p className="mt-0.5 text-xs text-slate-600">{t('runtime.backupSubtitle')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-ghost px-3 py-1.5 text-xs"
            disabled={backupBusy}
            onClick={() => void exportBackup()}
          >
            {backupBusy ? t('runtime.backupBusy') : t('runtime.backupExport')}
          </button>
          <button
            type="button"
            className="btn btn-ghost px-3 py-1.5 text-xs"
            disabled={backupBusy}
            onClick={() => void importBackup()}
          >
            {t('runtime.backupImport')}
          </button>
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-ink-muted">
            {t('runtime.routingHeading')}
          </h3>
          <span className={`chip ${config?.api.storyProvider === 'gemini' ? 'chip-gold' : ''}`}>
            {t('runtime.providerBadge', { provider: activeProviderLabel })}
          </span>
        </div>
        <div className="space-y-2">
          {info.routing.map((route) => (
            <div key={route.task} className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-ink bg-surface px-4 py-3">
              <span className="w-36 shrink-0 text-sm font-bold text-ink">
                {t(`runtime.task.${route.task}` as TranslationKey)}
              </span>
              <span className="flex flex-wrap items-center gap-1.5" dir="ltr">
                {route.models.map((model, index) => (
                  <span key={model} className="flex items-center gap-1.5">
                    {index > 0 ? <ArrowRight className="h-3 w-3 text-ink-muted" aria-hidden="true" /> : null}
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
          {t('runtime.usageHeading')}
        </h3>
        {!info.recentUsage || info.recentUsage.length === 0 ? (
          <div className="rounded-2xl border-2 border-ink bg-subtle px-4 py-3 text-xs font-semibold text-ink-muted">
            {t('runtime.usageEmpty')}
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
              const totalCachePct = cacheRatio(totals);
              return (
                <div className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-ink bg-subtle px-4 py-3 font-mono text-xs font-bold text-ink">
                  <span className="chip chip-gold">
                    {t('runtime.usageRecentBooks', { count: info.recentUsage.length })}
                  </span>
                  <span>{t('usage.in', { count: formatCount(totals.inputTokens) })}</span>
                  <span>· {t('usage.out', { count: formatCount(totals.outputTokens) })}</span>
                  {totals.cachedTokens > 0 ? (
                    <span>
                      · {t('usage.cached', { count: formatCount(totals.cachedTokens) })}
                      {totalCachePct !== null ? ` (${t('runtime.usageCachedPct', { pct: totalCachePct })})` : ''}
                    </span>
                  ) : null}
                  <span>· {t('usage.images', { count: formatCount(totals.imageCount) })}</span>
                </div>
              );
            })()}

            <div className="space-y-2">
              {info.recentUsage.slice(0, 8).map((entry) => {
                const hitPct = cacheRatio(entry);
                const breakdown = resolveProviderBreakdown(entry);
                const multiProvider = breakdown.length > 1;
                return (
                  <div
                    key={`${entry.bookId}-${entry.completedAt}`}
                    className="rounded-2xl border-2 border-ink bg-surface px-4 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-ink">
                        <bdi>{entry.bookTitle}</bdi>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {breakdown.map(({ provider }) => (
                          <span key={provider} className={`chip ${provider === 'gemini' ? 'chip-gold' : ''}`}>
                            {provider === 'gemini'
                              ? t('runtime.usageProviderGemini')
                              : t('runtime.usageProviderAlibaba')}
                          </span>
                        ))}
                        <span className="text-[11px] font-semibold text-ink-muted">{formatDate(entry.completedAt)}</span>
                      </div>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] font-semibold text-ink-muted">
                      <span>{t('usage.in', { count: formatCount(entry.inputTokens) })}</span>
                      <span>{t('usage.out', { count: formatCount(entry.outputTokens) })}</span>
                      {entry.cachedTokens > 0 ? (
                        <span className="text-[#166534]">
                          {t('usage.cached', { count: formatCount(entry.cachedTokens) })}
                          {hitPct !== null ? ` (${t('runtime.usageCachedPct', { pct: hitPct })})` : ''}
                        </span>
                      ) : null}
                      {entry.thinkingTokens ? (
                        <span>{t('usage.thinking', { count: formatCount(entry.thinkingTokens) })}</span>
                      ) : null}
                      <span>{t('usage.images', { count: formatCount(entry.imageCount) })}</span>
                    </div>
                    {multiProvider ? (
                      <div className="mt-2 space-y-1 border-t border-ink/10 pt-2">
                        {breakdown.map(({ provider, usage }) => {
                          const pHitPct = cacheRatio(usage);
                          const hasTokens = usage.inputTokens > 0 || usage.outputTokens > 0 || usage.cachedTokens > 0 || Boolean(usage.thinkingTokens);
                          return (
                            <div
                              key={provider}
                              className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] font-semibold text-ink-muted"
                            >
                              <span className="w-16 shrink-0 font-sans font-bold text-ink">
                                {provider === 'gemini'
                                  ? t('runtime.usageProviderGemini')
                                  : t('runtime.usageProviderAlibaba')}
                              </span>
                              {hasTokens ? (
                                <>
                                  <span>{t('usage.in', { count: formatCount(usage.inputTokens) })}</span>
                                  <span>{t('usage.out', { count: formatCount(usage.outputTokens) })}</span>
                                  {usage.cachedTokens > 0 ? (
                                    <span className="text-[#166534]">
                                      {t('usage.cached', { count: formatCount(usage.cachedTokens) })}
                                      {pHitPct !== null ? ` (${t('runtime.usageCachedPct', { pct: pHitPct })})` : ''}
                                    </span>
                                  ) : null}
                                  {usage.thinkingTokens ? (
                                    <span>{t('usage.thinking', { count: formatCount(usage.thinkingTokens) })}</span>
                                  ) : null}
                                </>
                              ) : null}
                              {usage.imageCount > 0 ? (
                                <span>{t('usage.images', { count: formatCount(usage.imageCount) })}</span>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">
          {t('runtime.modelsHeading')}
        </h3>
        <div className="space-y-3">
          {KINDS.map((kind) => {
            const models = info.catalog.filter((model) => model.kind === kind);
            if (models.length === 0) return null;
            return (
              <div key={kind} className="rounded-2xl border-2 border-ink bg-subtle px-4 py-3">
                <p className="mb-2 text-xs font-extrabold uppercase tracking-wider text-ink">
                  {t(`runtime.kind.${kind}` as TranslationKey)}
                </p>
                <div className="flex flex-wrap gap-1.5" dir="ltr">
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
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">
          {t('runtime.skillsHeading')}
        </h3>
        <div className="space-y-2">
          {info.skills.length === 0 ? (
            <p className="text-sm font-semibold text-ink-muted">{t('runtime.noSkills')}</p>
          ) : (
            info.skills.map((skill) => (
              <div key={skill.id} className="flex items-start gap-3 rounded-2xl border-2 border-ink bg-surface px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-ink">{skill.name}</p>
                  <p className="mt-0.5 text-xs font-semibold text-ink-muted">{skill.description}</p>
                </div>
                <span className={`chip ${skill.enabled ? 'chip-gold' : ''}`}>
                  {skill.enabled ? t('common.active') : t('common.off')}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">
          {t('runtime.mcpHeading')}
        </h3>
        <div className="space-y-2">
          {info.mcpServers.map((server) => (
            <div key={server.id} className="flex items-start gap-3 rounded-2xl border-2 border-ink bg-surface px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-ink">{server.name}</p>
                <p className="mt-0.5 break-all font-mono text-xs text-ink-muted" dir="ltr">
                  {server.url}
                </p>
              </div>
              <span className={`chip ${server.enabled ? 'chip-gold' : ''}`}>
                {server.enabled ? t('common.active') : t('common.off')}
              </span>
            </div>
          ))}
        </div>
      </section>

      <p className="text-xs font-semibold text-ink-muted">{t('runtime.footerNote')}</p>
    </div>
  );
}
