import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { formatErrorForUser } from '../../shared/errors';
import type { BookLanguage } from '../../shared/types';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import { track, telemetryEvents } from '../lib/telemetry';
import { useApp } from '../state/AppContext';

interface Props {
  language: BookLanguage;
  onTranscript: (text: string) => void;
  disabled?: boolean;
  compact?: boolean;
}

type VoiceStatus = 'idle' | 'recording' | 'transcribing';

const MAX_RECORDING_MS = 45_000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MIC_NOTICE_KEY = 'bushi-books:mic-notice-seen';

function hasSeenMicNotice(): boolean {
  try {
    return window.localStorage.getItem(MIC_NOTICE_KEY) === '1';
  } catch {
    return false;
  }
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the recording.'));
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Could not read the recording.'));
        return;
      }
      resolve(reader.result);
    };
    reader.readAsDataURL(blob);
  });
}

export function VoiceInput({ language, onTranscript, disabled = false, compact = false }: Props) {
  const { t } = useI18n();
  const { capabilities, requestAi, reportAiError } = useApp();
  const isMac = api.platform === 'darwin';
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [message, setMessage] = useState('');
  const [micBlocked, setMicBlocked] = useState(false);
  const [showNotice, setShowNotice] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timeoutRef = useRef<ReturnType<typeof window.setTimeout> | null>(null);
  const disposedRef = useRef(false);

  const cleanUp = useCallback(() => {
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
  }, []);

  const transcribe = async (blob: Blob) => {
    if (disposedRef.current) return;
    if (blob.size === 0) {
      setStatus('idle');
      setMessage(t('voice.emptyRecording'));
      return;
    }
    if (blob.size > MAX_AUDIO_BYTES) {
      setStatus('idle');
      setMessage(t('voice.tooLarge'));
      return;
    }

    setStatus('transcribing');
    setMessage(t('voice.listeningWords'));
    const startedAt = Date.now();
    try {
      const audioData = await toDataUrl(blob);
      if (disposedRef.current) return;
      const result = await api.invoke('voice:transcribe', { audioData, language });
      if (disposedRef.current) return;
      if (!result.text.trim()) throw new Error(t('voice.noWords'));
      onTranscript(result.text.trim());
      track(telemetryEvents.sttUsed({ bookLanguage: language, durationMs: Date.now() - startedAt }));
      setMessage(t('voice.ready'));
    } catch (error) {
      track(telemetryEvents.sttError({ bookLanguage: language, errorCode: 'transcription_failed' }));
      if (!disposedRef.current && !reportAiError('transcribeVoice', error)) {
        setMessage(formatErrorForUser(error, { developerMode: capabilities.developerModeEnabled, translate: t }));
      }
    } finally {
      if (!disposedRef.current) setStatus('idle');
    }
  };

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  };

  const startRecording = async () => {
    setMessage('');
    setMicBlocked(false);
    if (disabled) return;
    // Prompt before opening the microphone: a read-only user should never record a child's voice.
    if (!requestAi('transcribeVoice')) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMessage(t('voice.unavailable'));
      return;
    }

    try {
      const permission = await api.invoke('voice:permission');
      if (disposedRef.current) return;
      if (!permission.granted) {
        setMicBlocked(true);
        throw new Error(isMac ? t('voice.micSettingsHint') : t('voice.permissionOff'));
      }

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (disposedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ].find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        recorder.onstop = null;
        chunksRef.current = [];
        cleanUp();
        if (disposedRef.current) return;
        setStatus('idle');
        setMessage(t('voice.micProblem'));
      };
      recorder.onstop = () => {
        if (disposedRef.current) return;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' });
        chunksRef.current = [];
        cleanUp();
        void transcribe(blob);
      };

      recorder.start();
      setStatus('recording');
      setMessage(t('voice.listeningNow'));
      timeoutRef.current = window.setTimeout(stopRecording, MAX_RECORDING_MS);
    } catch (error) {
      cleanUp();
      if (disposedRef.current) return;
      setStatus('idle');
      const blocked = error instanceof Error && error.name === 'NotAllowedError';
      if (blocked) {
        setMicBlocked(true);
        setMessage(isMac ? t('voice.micSettingsHint') : t('voice.permissionBlocked'));
      } else {
        setMessage(formatErrorForUser(error, { developerMode: capabilities.developerModeEnabled, translate: t }));
      }
    }
  };

  const openMicSettings = async () => {
    try {
      await api.invoke('voice:openMicSettings');
    } catch (error) {
      setMessage(formatErrorForUser(error, { developerMode: capabilities.developerModeEnabled, translate: t }));
    }
  };

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.stop();
      }
      cleanUp();
    };
  }, [cleanUp]);

  const handleMicClick = () => {
    if (status === 'recording') {
      stopRecording();
      return;
    }
    if (!hasSeenMicNotice()) {
      setShowNotice(true);
      return;
    }
    void startRecording();
  };

  const acceptNoticeAndStart = () => {
    try {
      window.localStorage.setItem(MIC_NOTICE_KEY, '1');
    } catch {
      // Ignore storage errors in restricted environments.
    }
    setShowNotice(false);
    void startRecording();
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`btn ${status === 'recording' ? 'btn-primary' : 'btn-ghost'} ${compact ? 'px-3 py-1.5 text-xs' : ''} gap-2`}
          onClick={handleMicClick}
          disabled={disabled || status === 'transcribing'}
          aria-pressed={status === 'recording'}
        >
          {status === 'recording' ? (
            <Square className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Mic className="h-4 w-4" aria-hidden="true" />
          )}
          {status === 'recording'
            ? t('voice.stopRecording')
            : status === 'transcribing'
              ? t('voice.transcribing')
              : t('voice.tellBushi')}
        </button>
        {disabled ? (
          <p className="text-xs font-semibold text-ink-muted">{t('voice.needConnection')}</p>
        ) : message ? (
          <p role="status" aria-live="polite" className="text-xs font-semibold text-ink-muted">
            {message}
          </p>
        ) : (
          <span className="text-xs text-ink-muted">{t('voice.upTo45')}</span>
        )}
        {micBlocked && isMac ? (
          <button
            type="button"
            className="btn btn-ghost px-3 py-1.5 text-xs"
            onClick={() => void openMicSettings()}
          >
            {t('voice.openMicSettings')}
          </button>
        ) : null}
      </div>

      {showNotice ? (
        <div
          role="dialog"
          aria-label={t('voice.noticeTitle')}
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-ink bg-subtle px-4 py-3 text-xs"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-extrabold text-ink">{t('voice.noticeTitle')}</p>
            <p className="font-semibold text-ink-muted">{t('voice.noticeBody')}</p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-ghost px-3 py-1 text-xs" onClick={() => setShowNotice(false)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-gold px-3 py-1 text-xs" onClick={acceptNoticeAndStart}>
              {t('voice.noticeContinue')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
