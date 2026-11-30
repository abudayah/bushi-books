import { useCallback, useEffect, useRef, useState } from 'react';
import { Settings, Sparkles, TriangleAlert } from 'lucide-react';
import type { AppWorkspaceMode, GenerationProgress, UpdateStatus } from '../shared/types';
import { PinSetupModal } from './components/PinSetupModal';
import { ProfileSwitcher } from './components/ProfileSwitcher';
import { Toasts } from './components/Toasts';
import { useI18n } from './i18n';
import { api, errorMessage } from './lib/api';
import { ActivationScreen } from './screens/ActivationScreen';
import { DadSettings } from './screens/DadSettings';
import { LibraryScreen } from './screens/LibraryScreen';
import { ModeSelectScreen } from './screens/ModeSelectScreen';
import { ProgressScreen } from './screens/ProgressScreen';
import { ReaderScreen } from './screens/ReaderScreen';
import { TeacherHomeScreen } from './screens/TeacherHomeScreen';
import { WelcomeScreen } from './screens/WelcomeScreen';
import { WizardScreen } from './screens/WizardScreen';
import { useApp } from './state/AppContext';

type View = 'library' | 'wizard' | 'progress' | 'reader' | 'settings' | 'teacher-home' | 'activation';

export function App() {
  const {
    ready,
    profiles,
    config,
    info,
    cloudStatus,
    workspaceMode,
    modeChosen,
    setWorkspaceMode,
    localDevBypass,
    setLocalDevBypass,
    setLibraryClassroomOnly,
    refreshConfig,
    notify,
  } = useApp();
  const { t } = useI18n();
  const [view, setView] = useState<View>('library');
  const [bookId, setBookId] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const initializedViewRef = useRef(false);

  useEffect(() => api.onProgress(setProgress), []);
  useEffect(() => {
    void api.invoke('updates:status').then(setUpdate);
    return api.onUpdate(setUpdate);
  }, []);

  useEffect(() => {
    if (!ready || initializedViewRef.current) return;
    initializedViewRef.current = true;
    if (workspaceMode === 'teacher') {
      setView('teacher-home');
    }
  }, [ready, workspaceMode]);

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
      try {
        const started = await api.invoke('generate:retry', { bookId: id });
        setJobId(started.jobId);
        setProgress(null);
        setView('progress');
      } catch (error) {
        notify(errorMessage(error), 'bad');
      }
    },
    [notify],
  );

  const cancelJob = useCallback(async () => {
    if (!jobId) return;
    try {
      await api.invoke('generate:cancel', { jobId });
    } catch (error) {
      notify(errorMessage(error), 'bad');
    }
  }, [jobId, notify]);

  if (!ready) {
    return (
      <div className="app-bg flex h-full items-center justify-center">
        <img src="./icon.png" alt="Bushi Books" className="bounce-soft h-28 w-28 rounded-3xl border-2 border-ink" />
      </div>
    );
  }

  const hasLocalApiKey = Boolean(
    config?.api.hasApiKey || config?.api.hasGeminiApiKey || config?.api.hasImageApiKey,
  );
  // Teacher Mode requires an activation (or a local dev key); Family Mode enters directly.
  const showActivation = Boolean(
    cloudStatus?.revoked ||
      view === 'activation' ||
      (workspaceMode === 'teacher' && !cloudStatus?.activated && !hasLocalApiKey && !localDevBypass),
  );
  const showModePicker = !modeChosen && !cloudStatus?.activated && !cloudStatus?.revoked;
  const homeView: View = workspaceMode === 'teacher' ? 'teacher-home' : 'library';

  const switchMode = (mode: AppWorkspaceMode) => {
    setWorkspaceMode(mode);
    if (mode === 'teacher') {
      setView('teacher-home');
    } else {
      setLibraryClassroomOnly(false);
      setView('library');
    }
  };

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
        <button
          className="flex items-center gap-2.5"
          onClick={() => {
            if (!showActivation && !showModePicker) setView(homeView);
          }}
        >
          <img src="./icon.png" alt="" className="h-[38px] w-[38px] rounded-xl border-2 border-ink" />
          <span className="text-lg font-extrabold tracking-tight text-ink">
            {t('app.brandFirst')} <span className="text-purple">{t('app.brandSecond')}</span>
          </span>
        </button>

        <div className="flex-1" />
        {activeProgress && view !== 'progress' && !showActivation ? (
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
        {!info?.packaged && config?.debugMode ? (
          <button
            className="cursor-pointer rounded border border-slate-300 bg-slate-100 px-2.5 py-1 font-mono text-xs font-medium text-slate-700 hover:bg-slate-200"
            onClick={() => setView('settings')}
            title={t('app.debugTooltip')}
            aria-label={t('app.debugTooltip')}
          >
            {t('app.debugBadge')}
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
        <div className="flex shrink-0 items-center gap-3 border-b-2 border-ink bg-gold px-5 py-2 text-sm font-bold text-ink">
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

      <main className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        {showModePicker ? (
          <ModeSelectScreen onSelect={switchMode} />
        ) : showActivation ? (
          <ActivationScreen
            onActivated={(status) => {
              setLocalDevBypass(false);
              setView(status.mode === 'teacher' ? 'teacher-home' : 'library');
            }}
            onLocalDevBypass={() => {
              setLocalDevBypass(true);
              setView('library');
            }}
            onSwitchToFamily={() => switchMode('family')}
          />
        ) : profiles.length === 0 ? (
          <WelcomeScreen />
        ) : view === 'progress' && activeProgress ? (
          <ProgressScreen
            progress={activeProgress}
            onCancel={() => void cancelJob()}
            onOpen={openBook}
            onBack={() => setView(homeView)}
            onDismiss={() => {
              setJobId(null);
              setProgress(null);
              setView(homeView);
            }}
            onRetry={(id) => void retryBook(id)}
          />
        ) : view === 'teacher-home' ? (
          <TeacherHomeScreen
            onCreateStory={() => setView('wizard')}
            onOpenClassroomBooks={() => setView('library')}
            onSwitchToKids={() => setView('library')}
          />
        ) : view === 'library' ? (
          <LibraryScreen onOpen={openBook} onCreate={() => setView('wizard')} onRetry={(id) => void retryBook(id)} />
        ) : view === 'wizard' ? (
          <WizardScreen
            onStarted={(id) => {
              setJobId(id);
              setProgress(null);
              setView('progress');
            }}
            onCancel={() => setView(homeView)}
          />
        ) : view === 'reader' && bookId ? (
          <ReaderScreen bookId={bookId} onBack={() => setView(homeView)} />
        ) : view === 'settings' ? (
          <DadSettings
            onBack={() => setView(homeView)}
            onOpenActivation={() => setView('activation')}
            onSwitchMode={switchMode}
          />
        ) : (
          <LibraryScreen onOpen={openBook} onCreate={() => setView('wizard')} onRetry={(id) => void retryBook(id)} />
        )}
      </main>

      {config && !config.hasPin && !showActivation && !showModePicker ? (
        <PinSetupModal
          onComplete={async () => {
            await refreshConfig();
            notify(t('pinSetup.savedToast'), 'good');
          }}
        />
      ) : null}

      <Toasts />
    </div>
  );
}
