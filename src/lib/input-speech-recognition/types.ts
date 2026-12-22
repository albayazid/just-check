/** One browser update: commit the new final text, then replace the live preview. */
export interface RecognitionResult {
  finalized: string;
  interim: string;
}

export interface SpeechRecognitionProvider {
  start(track: MediaStreamTrack): void;
  stop(): void;

  onEnd: () => void;
  onResult: (result: RecognitionResult) => void;
  onError: (error: Error) => void;
}
