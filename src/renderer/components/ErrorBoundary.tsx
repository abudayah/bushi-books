import { Component, type ErrorInfo, type ReactNode } from 'react';
import { translate } from '../i18n/core';
import { telemetryEvents } from '../../shared/telemetry';
import { api } from '../lib/api';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

/** Last-resort renderer crash screen: reports the crash and offers a reload. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    const summary = (error.stack ?? error.message ?? '').split('\n').slice(0, 3).join(' | ');
    void api
      .invoke(
        'cloud:enqueueEvent',
        telemetryEvents.crash({ process: 'renderer', errorName: error.name || 'Error', errorSummary: summary, screen: 'renderer' }),
      )
      .catch(() => undefined);
  }

  override render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    const lang = typeof document !== 'undefined' && document.documentElement.lang === 'ar' ? 'ar' : 'en';
    return (
      <div className="app-bg flex h-full items-center justify-center p-8">
        <div className="card max-w-md space-y-4 p-8 text-center">
          <img src="./icon.png" alt="" className="mx-auto h-20 w-20 rounded-2xl border-2 border-ink" />
          <h1 className="text-xl font-extrabold text-ink">{translate(lang, 'errorBoundary.title')}</h1>
          <p className="text-sm font-semibold text-ink-muted">{translate(lang, 'errorBoundary.body')}</p>
          <button type="button" className="btn btn-gold px-4 py-2" onClick={() => window.location.reload()}>
            {translate(lang, 'errorBoundary.reload')}
          </button>
        </div>
      </div>
    );
  }
}
