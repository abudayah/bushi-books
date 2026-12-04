import { useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Settings, Sparkles, Sun, MonitorCog, TriangleAlert } from 'lucide-react';
import type { AiOperation } from '../shared/access';
import type { GenerationProgress, UpdateStatus } from '../shared/types';
import { AccessPrompt } from './components/AccessPrompt';
import { ProfileSetupModal } from './components/ProfileSetupModal';
import { ProfileSwitcher } from './components/ProfileSwitcher';
import { Toasts } from './components/Toasts';
import { FeedbackButton } from './components/FeedbackButton';
import { useI18n } from './i18n';
import { api, errorMessage } from './lib/api';
import { track, telemetryEvents } from './lib/telemetry';
import { ActivationScreen } from './screens/ActivationScreen';
import { DadSettings } from './screens/DadSettings';
import { LibraryScreen } from './screens/LibraryScreen';
import { ProgressScreen } from './screens/ProgressScreen';
import { ReaderScreen } from './screens/ReaderScreen';
import { WizardScreen } from './screens/WizardScreen';
import { useApp } from './state/AppContext';

type View = 'library' | 'wizard' | 'progress' | 'reader' | 'settings' | 'activation';

export function App() {
  const { ready, profiles, capabilities, colorMode, resolvedColorMode, setPreferences, aiPrompt, requestAi, reportAiError, dismissAiPrompt, notify, config, online } = useApp();
  const { t } = useI18n();
  const [view, setView] = useState<View>('library');
  const [bookId, setBookId] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const pendingOperation = useRef<AiOperation | null>(null);
  const sessionTracked = useRef(false);

  useEffect(() => api.onProgress(setProgress), []);
  useEffect(() => {
    void api.invoke('updates:status').then(setUpdate);
    return api.onUpdate(setUpdate);
  }, []);

  useEffect(() => {
    if (!ready || sessionTracked.current) return;
    sessionTracked.current = true;
    void api
      .invoke('library:list')
      .then((books) => {
        track(
          telemetryEvents.sessionStart({
            uiLanguage: config?.uiLanguage === 'ar' ? 'ar' : 'en',
            appTheme: config?.theme ?? 'system',
            colorMode: config?.colorMode ?? 'system',
            online,
            bookCount: books.length,
          }),
        );
      })
      .catch(() => undefined);
  }, [ready, config, online]);

  const openBook = useCallback(
    (id: string) => {
      setBookId(id);
      if (progress && (progress.phase === 'done' || progress.phase === 'cancelled' || progress.phase === 'error')) {
        setJobId(null);
        setProgress(null);
      }
      setView('reader');
    },
    [progress],
  );

  const retryBook = useCallback(
    async (id: string) => {
      if (!requestAi('generateStory')) return;
      try {
        const started = await api.invoke('generate:retry', { bookId: id });
        setJobId(started.jobId);
        setProgress(null);
        setView('progress');
      } catch (error) {
        if (!reportAiError('generateStory', error)) notify(errorMessage(error), 'bad');
      }
    },
    [notify, requestAi, reportAiError],
  );

  const cancelJob = useCallback(async () => {
    if (!jobId) return;
    try {
      await api.invoke('generate:cancel', { jobId });
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  }, [jobId, notify]);

  const openActivation = useCallback(
    (operation: AiOperation | null) => {
      pendingOperation.current = operation;
      dismissAiPrompt();
      setView('activation');
    },
    [dismissAiPrompt],
  );

  if (!ready) {
    return (
      <div className="app-bg flex h-full items-center justify-center">
        <img src="./icon.png" alt="Bushi Books" className="bounce-soft h-28 w-28 rounded-3xl border-2 border-ink" />
      </div>
    );
  }

  const showBanner = update && (update.state === 'available' || update.state === 'downloading' || update.state === 'ready');
  const activeProgress: GenerationProgress | null = jobId
    ? (progress ?? {
        jobId,
        bookId: '',
        phase: 'queued',
        message: t('app.warmingInk'),
        percent: 1,
        pageIndex: null,
        totalPages: 0,
        book: null,
        error: null,
        activeModel: null,
        debugLog: [],
      })
    : null;

  return (
    <div className="app-bg flex h-full flex-col">
      {/* Keep physical pl-24 on macOS so window traffic lights on the physical left never overlap header buttons in LTR or RTL. */}
      <header
        className={`drag-bar flex h-16 shrink-0 items-center gap-3 border-b-2 border-ink bg-surface px-5 ${api.platform === 'darwin' ? 'pl-24' : ''}`}
      >
        <button className="flex items-center gap-2.5" onClick={() => setView('library')}>
          <img src="./icon.png" alt="" className="h-[38px] w-[38px] rounded-xl border-2 border-ink" />
          <span className="text-lg font-extrabold tracking-tight text-ink">
            {t('app.brandFirst')} <span className="text-purple">{t('app.brandSecond')}</span>
          </span>
          <span
            className="rounded-full border-2 border-ink bg-gold px-2 py-0.5 text-[10px] font-black tracking-wider text-[var(--on-accent)] uppercase"
            title={t('app.betaTooltip')}
          >
            {t('app.betaBadge')}
          </span>
        </button>

        <div className="flex-1" />
        {activeProgress && view !== 'progress' ? (
          <button
            className="btn btn-gold flex items-center gap-1.5 px-3 py-1.5 text-xs"
            onClick={() => setView('progress')}
            title={t('app.progressTooltip')}
          >
            {activeProgress.phase === 'error' ? (
              <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {activeProgress.phase === 'done'
              ? t('app.progressReady')
              : activeProgress.phase === 'error'
                ? t('app.progressError')
                : activeProgress.phase === 'cancelled'
                  ? t('app.progressStopped')
                  : t('app.progressWriting', { percent: activeProgress.percent })}
          </button>
        ) : null}
        <ProfileSwitcher />
        <button
          className="btn btn-ghost px-3 py-1.5"
          onClick={() => {
            const next = colorMode === 'system' ? 'light' : colorMode === 'light' ? 'dark' : 'system';
            void setPreferences({ colorMode: next });
          }}
          title={t('app.colorModeTooltip', { mode: t(colorMode === 'system' ? 'app.colorModeSystem' : colorMode === 'light' ? 'app.colorModeLight' : 'app.colorModeDark') })}
          aria-label={t('app.colorModeTooltip', { mode: t(colorMode === 'system' ? 'app.colorModeSystem' : colorMode === 'light' ? 'app.colorModeLight' : 'app.colorModeDark') })}
        >
          {colorMode === 'system' ? (
            <MonitorCog className="h-5 w-5" aria-hidden="true" />
          ) : resolvedColorMode === 'dark' ? (
            <Moon className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Sun className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
        {capabilities.developerModeEnabled ? (
          <button
            className="cursor-pointer rounded border border-ink/40 bg-subtle px-2.5 py-1 font-mono text-xs font-medium text-ink-muted hover:bg-subtle/70"
            onClick={() => setView('settings')}
            title={t('app.developerTooltip')}
            aria-label={t('app.developerTooltip')}
          >
            {t('app.developerBadge')}
          </button>
        ) : null}
        <button
          className="btn btn-ghost px-3 py-1.5"
          onClick={() => setView('settings')}
          title={t('app.settingsTooltip')}
          aria-label={t('app.settingsTooltip')}
        >
          <Settings className="h-5 w-5" aria-hidden="true" />
        </button>
      </header>

      {showBanner ? (
        <div className="flex shrink-0 items-center gap-3 border-b-2 border-ink bg-gold px-5 py-2 text-sm font-bold text-[var(--on-accent)]">
          <span className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
            {update.message}
          </span>
          <div className="flex-1" />
          {update.state === 'ready' ? (
            <button className="btn btn-primary px-3 py-1 text-xs" onClick={() => void api.invoke('updates:install')}>
              {t('app.updateRestart')}
            </button>
          ) : update.state === 'available' && api.platform === 'darwin' ? (
            <button className="btn btn-primary px-3 py-1 text-xs" onClick={() => void api.invoke('updates:openRelease')}>
              {t('app.updateDownload', {
                version: update.newVersion ? `v${update.newVersion}` : t('app.updateFallback'),
              })}
            </button>
          ) : null}
          <button className="btn btn-ghost px-3 py-1 text-xs" onClick={() => setView('settings')}>
            {t('app.updateDetails')}
          </button>
        </div>
      ) : null}

      <main className={`min-h-0 flex-1 overflow-y-auto px-6 ${view === 'reader' ? 'py-3' : 'py-6'}`}>
        {view === 'activation' ? (
          <ActivationScreen
            onActivated={() => {
              const requested = pendingOperation.current;
              pendingOperation.current = null;
              setView(requested === 'generateStory' ? 'wizard' : 'library');
            }}
            onCancel={() => {
              pendingOperation.current = null;
              setView('library');
            }}
          />
        ) : view === 'progress' && activeProgress ? (
          <ProgressScreen
            progress={activeProgress}
            onCancel={() => void cancelJob()}
            onOpen={openBook}
            onBack={() => setView('library')}
            onDismiss={() => {
              setJobId(null);
              setProgress(null);
              setView('library');
            }}
            onRetry={(id) => void retryBook(id)}
          />
        ) : view === 'wizard' ? (
          <WizardScreen
            onStarted={(id) => {
              setJobId(id);
              setProgress(null);
              setView('progress');
            }}
            onCancel={() => setView('library')}
          />
        ) : view === 'reader' && bookId ? (
          <ReaderScreen bookId={bookId} onBack={() => setView('library')} />
        ) : view === 'settings' ? (
          <DadSettings onBack={() => setView('library')} onOpenActivation={() => openActivation(null)} />
        ) : (
          <LibraryScreen
            onOpen={openBook}
            onCreate={() => {
              if (requestAi('generateStory')) setView('wizard');
            }}
            onRetry={(id) => void retryBook(id)}
          />
        )}
      </main>

      <AccessPrompt
        prompt={aiPrompt}
        onActivate={() => openActivation(aiPrompt?.operation ?? null)}
        onClose={dismissAiPrompt}
      />

      <ProfileSetupModal open={profiles.length === 0} />

      <Toasts />
      <FeedbackButton
        screen={
          view === 'activation'
            ? 'activation'
            : view === 'library'
              ? 'library'
              : view === 'wizard'
                ? 'wizard'
                : view === 'progress'
                  ? 'progress'
                  : view === 'reader'
                    ? 'reader'
                    : 'settings'
        }
        bookId={bookId}
      />
    </div>
  );
}