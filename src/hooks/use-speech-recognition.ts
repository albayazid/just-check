import { useCallback, useEffect, useRef } from 'react';
import { createSpeechProvider } from '@/lib/input-speech-recognition/factory';
import type { SpeechRecognitionProvider } from '@/lib/input-speech-recognition/types';

type ResultHandler = SpeechRecognitionProvider['onResult'];

interface Recording {
  provider: SpeechRecognitionProvider;
  track: MediaStreamTrack;
  onResult: ResultHandler;
}

export function useSpeechRecognition(providerName: string, onEnd: (error?: Error) => void) {
  const active = useRef<Recording | null>(null);

  const stop = useCallback(() => {
    // Invalidate first: abort can trigger events immediately or after a restart.
    const recording = active.current;
    active.current = null;
    recording?.provider.stop();
  }, []);

  const start = useCallback((track: MediaStreamTrack, onResult: ResultHandler) => {
    if (active.current) return;
    try {
      const provider = createSpeechProvider(providerName);
      active.current = { provider, track, onResult };
      provider.onResult = update => {
        if (active.current?.provider === provider) onResult(update);
      };
      provider.onEnd = () => {
        if (active.current?.provider !== provider) return;
        active.current = null;
        onEnd();
      };
      provider.onError = error => {
        if (active.current?.provider !== provider) return;
        stop();
        onEnd(error);
      };
      provider.start(track);
    } catch (error) {
      stop();
      onEnd(error instanceof Error ? error : new Error('Could not start speech recognition.'));
    }
  }, [providerName, onEnd, stop]);

  const restart = useCallback(() => {
    const recording = active.current;
    if (!recording) return;
    stop();
    start(recording.track, recording.onResult);
  }, [start, stop]);

  useEffect(() => stop, [providerName, stop]);
  return { start, restart, stop };
}
