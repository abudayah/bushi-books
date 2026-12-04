import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../../../shared/types';
import { useI18n } from '../../i18n';
import { api, errorMessage } from '../../lib/api';
import { useApp } from '../../state/AppContext';

export function UpdatesTab() {
  const { info, notify } = useApp();
  const { t } = useI18n();
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.invoke('updates:status').then(setStatus);
    return api.onUpdate(setStatus);
  }, []);

  const check = async () => {
    setBusy(true);
    try {
      setStatus(await api.invoke('updates:check'));
    } catch (error) {
      notify(errorMessage(error), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    try {
      const result = await api.invoke('updates:install');
      notify(result.message, result.ok ? 'good' : 'bad');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  };

  const openRelease = async () => {
    try {
      await api.invoke('updates:openRelease');
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  };

  const tone =
    status?.state === 'ready' || status?.state === 'current'
      ? 'text-[var(--good-text)]'
      : status?.state === 'error'
        ? 'text-[var(--warn-text)]'
        : 'text-ink-muted';

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border-2 border-ink bg-subtle p-4">
        <div className="flex items-center gap-2">
          <p className="text-sm font-extrabold text-ink">
            Bushi Books {status?.currentVersion ?? info?.version ?? '1.0.0'}
          </p>
          <span
            className="rounded-full border-2 border-ink bg-gold px-2 py-0.5 text-[10px] font-black tracking-wider text-[var(--on-accent)] uppercase"
            title={t('app.betaTooltip')}
          >
            {t('app.betaBadge')}
          </span>
        </div>
        <p className={`mt-1 text-sm font-semibold ${tone}`}>{status?.message ?? t('updates.checking')}</p>
        {status?.newVersion ? (
          <p className="mt-1 text-xs font-semibold text-ink-muted">
            {t('updates.newVersion', { version: status.newVersion })}
          </p>
        ) : null}
        {status?.state === 'downloading' ? (
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full border-2 border-ink bg-surface">
            <div className="h-full rounded-full bg-purple" style={{ width: `${status.percent}%` }} />
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          className="btn btn-primary"
          disabled={busy || status?.state === 'checking'}
          onClick={() => void check()}
        >
          {busy || status?.state === 'checking' ? t('updates.checking') : t('updates.checkButton')}
        </button>
        {status?.state === 'ready' ? (
          <button className="btn btn-gold" onClick={() => void install()}>
            {t('app.updateRestart')}
          </button>
        ) : status?.state === 'available' && api.platform === 'darwin' ? (
          <button className="btn btn-gold" onClick={() => void openRelease()}>
            {t('app.updateDownload', {
              version: status.newVersion ? `v${status.newVersion}` : t('app.updateFallback'),
            })}
          </button>
        ) : null}
        <button className="btn btn-ghost" onClick={() => void openRelease()}>
          {t('updates.openReleases')}
        </button>
      </div>

      <p className="text-xs font-semibold text-ink-muted">{t('updates.hint')}</p>

      <section className="space-y-1.5 rounded-xl border-2 border-ink/15 bg-subtle p-4">
        <h3 className="text-sm font-extrabold text-ink">{t('about.privacyHeading')}</h3>
        <p className="text-xs font-semibold text-ink-muted">{t('about.privacyBody')}</p>
      </section>
    </div>
  );
}
