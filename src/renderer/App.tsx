import { useCallback, useEffect, useState } from 'react';
import type { GenerationProgress, UpdateStatus } from '../shared/types';
import { api, errorMessage } from './lib/api';
import { useApp } from './state/AppContext';
import { ProfileSwitcher } from './components/ProfileSwitcher';
import { Toasts } from './components/Toasts';
import { LibraryScreen } from './screens/LibraryScreen';
import { WizardScreen } from './screens/WizardScreen';
import { ProgressScreen } from './screens/ProgressScreen';
import { ReaderScreen } from './screens/ReaderScreen';
import { DadSettings } from './screens/DadSettings';
import { WelcomeScreen } from './screens/WelcomeScreen';

type View = 'library' | 'wizard' | 'progress' | 'reader' | 'settings';

export function App() {
  const { ready, profiles, config, notify } = useApp();
  const [view, setView] = useState<View>('library');
  const [bookId, setBookId] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  const [update, setUpdate] = useState<UpdateStatus | null>(null);

  useEffect(() => api.onProgress(setProgress), []);
  useEffect(() => {
    void api.invoke('updates:status').then(setUpdate);
    return api.onUpdate(setUpdate);
  }, []);

  const openBook = useCallback((id: string) => {
    setBookId(id);
    if (progress && (progress.phase === 'done' || progress.phase === 'cancelled' || progress.phase === 'error')) {
      setJobId(null);
      setProgress(null);
    }
    setView('reader');
  }, [progress]);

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

  const showBanner = update && (update.state === 'available' || update.state === 'downloading' || update.state === 'ready');
  const activeProgress: GenerationProgress | null = jobId
    ? (progress ?? {
        jobId,
        bookId: '',
        phase: 'queued',
        message: 'Warming up the magic ink…',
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
      <header
        className={`drag-bar flex h-16 shrink-0 items-center gap-3 border-b-2 border-ink bg-surface px-5 ${api.platform === 'darwin' ? 'pl-24' : ''}`}
      >
        <button
          className="flex items-center gap-2.5"
          onClick={() => setView('library')}
        >
          <img src="./icon.png" alt="" className="h-[38px] w-[38px] rounded-xl border-2 border-ink" />
          <span className="text-lg font-extrabold tracking-tight text-ink">
            Bushi <span className="text-purple">Books</span>
          </span>
        </button>

        <div className="flex-1" />
        {activeProgress && view !== 'progress' ? (
          <button
            className="btn btn-gold px-3 py-1.5 text-xs"
            onClick={() => setView('progress')}
            title="Return to book generation progress"
          >
            {activeProgress.phase === 'done'
              ? '✨ Book ready!'
              : activeProgress.phase === 'error'
                ? '⚠ Generation issue'
                : activeProgress.phase === 'cancelled'
                  ? 'Stopped'
                  : `✨ Writing… ${activeProgress.percent}%`}
          </button>
        ) : null}
        <ProfileSwitcher />
        {config?.debugMode ? (
          <button
            className="cursor-pointer rounded border border-slate-300 bg-slate-100 px-2.5 py-1 font-mono text-xs font-medium text-slate-700 hover:bg-slate-200"
            onClick={() => setView('settings')}
            title="Debug Mode is on — open Dad's settings"
            aria-label="Debug Mode is on — open Dad's settings"
          >
            Debug
          </button>
        ) : null}
        <button
          className="btn btn-ghost px-3 py-1.5 text-lg"
          onClick={() => setView('settings')}
          title="Dad's settings"
          aria-label="Dad's settings"
        >
          ⚙
        </button>
      </header>

      {showBanner ? (
        <div className="flex shrink-0 items-center gap-3 border-b-2 border-ink bg-gold px-5 py-2 text-sm font-bold text-ink">
          <span>✨ {update.message}</span>
          <div className="flex-1" />
          {update.state === 'ready' ? (
            <button className="btn btn-primary px-3 py-1 text-xs" onClick={() => void api.invoke('updates:install')}>
              Restart &amp; install
            </button>
          ) : update.state === 'available' && api.platform === 'darwin' ? (
            <button className="btn btn-primary px-3 py-1 text-xs" onClick={() => void api.invoke('updates:openRelease')}>
              Download {update.newVersion ? `v${update.newVersion}` : 'update'}
            </button>
          ) : null}
          <button className="btn btn-ghost px-3 py-1 text-xs" onClick={() => setView('settings')}>
            Details
          </button>
        </div>
      ) : null}

      <main className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        {profiles.length === 0 ? (
          <WelcomeScreen />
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
          />
        ) : view === 'library' ? (
          <LibraryScreen onOpen={openBook} onCreate={() => setView('wizard')} />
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
          <DadSettings onBack={() => setView('library')} />
        ) : (
          <LibraryScreen onOpen={openBook} onCreate={() => setView('wizard')} />
        )}
      </main>

      <Toasts />
    </div>
  );
}