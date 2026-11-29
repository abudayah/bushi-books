import { useEffect, useState } from 'react';
import type { ModelKind, RuntimeInfo } from '../../../shared/types';
import { useI18n, type TranslationKey } from '../../i18n';
import { api, errorMessage } from '../../lib/api';
import { useApp } from '../../state/AppContext';

const KINDS: ModelKind[] = ['text', 'image', 'audio', 'video'];

export function RuntimeTab({ token }: { token: string }) {
  const { config, refreshConfig, notify } = useApp();
  const { t } = useI18n();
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
      notify(debugOn ? t('settings.debugOffToast') : t('settings.debugOnToast'), 'good');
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

      <section>
        <h3 className="mb-3 text-sm font-extrabold uppercase tracking-wider text-ink-muted">
          {t('runtime.routingHeading')}
        </h3>
        <div className="space-y-2">
          {info.routing.map((route) => (
            <div key={route.task} className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-ink bg-surface px-4 py-3">
              <span className="w-36 shrink-0 text-sm font-bold text-ink">
                {t(`runtime.task.${route.task}` as TranslationKey)}
              </span>
              <span className="flex flex-wrap items-center gap-1.5" dir="ltr">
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
