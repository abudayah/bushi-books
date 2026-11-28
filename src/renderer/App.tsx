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

type View = 'library' | 'wizard' | 'reader' | 'settings';

export function App() {
  const { ready, profiles, notify } = useApp();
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
    setJobId(null);
    setProgress(null);
    setView('reader');
  }, []);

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
        <img src="./icon.png" alt="Bushi Books" className="pulse-glow h-28 w-28 rounded-3xl" />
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
      })
    : null;

  return (
    <div className="app-bg flex h-full flex-col">
      <header
        className={`drag-bar flex shrink-0 items-center gap-3 border-b border-lav/15 px-5 py-3 ${api.platform === 'darwin' ? 'pl-24' : ''}`}
      >
        <button
          className="flex items-center gap-2.5"
          onClick={() => {
            setView('library');
            setJobId(null);
          }}
        >
          <img src="./icon.png" alt="" className="h-9 w-9 rounded-xl" />
          <span className="text-lg font-bold tracking-tight text-cream">
            Bushi <span className="text-gold">Books</span>
          </span>
        </button>

        <nav className="ml-4 flex gap-1">
          {(
            [
              { id: 'library', label: 'Bookshelf' },
              { id: 'wizard', label: 'Create' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setView(item.id);
                if (item.id === 'library') setJobId(null);
              }}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                view === item.id ? 'bg-lav/25 text-cream' : 'text-lav-soft/75 hover:text-cream'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex-1" />
        <ProfileSwitcher />
        <button
          className={`btn ${view === 'settings' ? 'btn-primary' : 'btn-ghost'}`}
          onClick={() => setView('settings')}
          title="Dad's settings (PIN)"
        >
          ⚙ Dad
        </button>
      </header>

      {showBanner ? (
        <div className="flex shrink-0 items-center gap-3 border-b border-gold/30 bg-gold/10 px-5 py-2 text-sm text-gold">
          <span>✨ {update.message}</span>
          <div className="flex-1" />
          {update.state === 'ready' ? (
            <button className="btn btn-gold px-3 py-1 text-xs" onClick={() => void api.invoke('updates:install')}>
              Restart &amp; install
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
        ) : activeProgress ? (
          <ProgressScreen
            progress={activeProgress}
            onCancel={() => void cancelJob()}
            onOpen={openBook}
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
            onStarted={(id) => setJobId(id)}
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