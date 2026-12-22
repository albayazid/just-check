import type { RecognitionResult, SpeechRecognitionProvider } from '../types';

// TypeScript's DOM library includes the result list but not the recognizer.
interface SpeechRecognition {
  continuous: boolean;
  interimResults: boolean;

  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult: ((event: { results: SpeechRecognitionResultList }) => void) | null;

  start(track: MediaStreamTrack): void;
  abort(): void;
}

function browserRecognition() {
  if (typeof window === 'undefined') return;
  const browser = window as Window & {
    SpeechRecognition?: new () => SpeechRecognition;
    webkitSpeechRecognition?: new () => SpeechRecognition;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function isWebSpeechRecognitionSupported(): boolean {
  return !!browserRecognition();
}

export class WebSpeechApiProvider implements SpeechRecognitionProvider {
  private readonly recognition: SpeechRecognition;

  onEnd: () => void = () => {};
  onResult: (result: RecognitionResult) => void = () => {};
  onError: (error: Error) => void = () => {};

  constructor() {
    const BrowserSpeechRecognition = browserRecognition();
    if (!BrowserSpeechRecognition) throw new Error('Speech recognition is not supported.');
    this.recognition = new BrowserSpeechRecognition();
    this.recognition.continuous = true; // Keep listening even after a pause.
    this.recognition.interimResults = true; // Get real-time, non-final results.

    this.recognition.onend = () => this.onEnd();

    this.recognition.onerror = ({ error }) => {
      if (error === 'no-speech' || error === 'aborted') return;
      this.onError(new Error(error));
    };

    // Results are cumulative. Only the final prefix is immutable; resultIndex
    // can skip unchanged interim words, or point past a retracted preview.
    let finalCount = 0;
    this.recognition.onresult = ({ results }) => {
      let finalized = '';
      let interim = '';
      for (let i = finalCount; i < results.length; i++) {
        const result = results[i];
        if (result.isFinal) {
          finalized += result[0].transcript;
          finalCount++;
        } else {
          interim += result[0].transcript;
        }
      }
      this.onResult({ finalized, interim });
    };
  }

  public start(track: MediaStreamTrack): void {
    // Browsers with the track overload can reuse the waveform's live input.
    // Older Web Speech bindings ignore extra arguments and use the default mic.
    this.recognition.start(track);
  }

  public stop(): void {
    this.recognition.abort();
  }
}
