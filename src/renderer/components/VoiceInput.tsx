import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookLanguage } from '../../shared/types';
import { api, errorMessage } from '../lib/api';

interface Props {
  language: BookLanguage;
  onTranscript: (text: string) => void;
  disabled?: boolean;
}

type VoiceStatus = 'idle' | 'recording' | 'transcribing';

const MAX_RECORDING_MS = 45_000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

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

export function VoiceInput({ language, onTranscript, disabled = false }: Props) {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [message, setMessage] = useState('');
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
      setMessage('I didn’t hear anything. Try again or type your idea.');
      return;
    }
    if (blob.size > MAX_AUDIO_BYTES) {
      setStatus('idle');
      setMessage('That recording is a little too large. Please try a shorter one.');
      return;
    }

    setStatus('transcribing');
    setMessage('Bushi is listening to your words…');
    try {
      const audioData = await toDataUrl(blob);
      if (disposedRef.current) return;
      const result = await api.invoke('voice:transcribe', { audioData, language });
      if (disposedRef.current) return;
      if (!result.text.trim()) throw new Error('I couldn’t hear any words. Try again or type your idea.');
      onTranscript(result.text.trim());
      setMessage('Your words are ready! You can change them below.');
    } catch (error) {
      if (!disposedRef.current) setMessage(errorMessage(error));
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
    if (disabled) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMessage('Voice recording isn’t available on this device. You can type your idea instead.');
      return;
    }

    try {
      const permission = await api.invoke('voice:permission');
      if (disposedRef.current) return;
      if (!permission.granted) {
        throw new Error('Microphone access is off. Ask a grown-up to allow it in device settings.');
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
        setMessage('The microphone had a problem. Please try again.');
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
      setMessage('Listening… tell Bushi your story idea, then tap Stop.');
      timeoutRef.current = window.setTimeout(stopRecording, MAX_RECORDING_MS);
    } catch (error) {
      cleanUp();
      if (disposedRef.current) return;
      setStatus('idle');
      const messageText = error instanceof Error && error.name === 'NotAllowedError'
        ? 'Microphone access was blocked. Ask a grown-up to allow it in device settings.'
        : errorMessage(error);
      setMessage(messageText);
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

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={`btn ${status === 'recording' ? 'btn-primary' : 'btn-ghost'} gap-2`}
        onClick={() => status === 'recording' ? stopRecording() : void startRecording()}
        disabled={disabled || status === 'transcribing'}
        aria-pressed={status === 'recording'}
      >
        <span aria-hidden="true">{status === 'recording' ? '⏹️' : '🎙️'}</span>
        {status === 'recording' ? 'Stop recording' : status === 'transcribing' ? 'Transcribing…' : 'Tell Bushi'}
      </button>
      {disabled ? (
        <p className="text-xs font-semibold text-ink-muted">Ask a grown-up to connect Bushi before using the microphone.</p>
      ) : message ? (
        <p role="status" aria-live="polite" className="text-xs font-semibold text-ink-muted">{message}</p>
      ) : <span className="text-xs text-ink-muted">Up to 45 seconds</span>}
    </div>
  );
}
