import { useCallback, useEffect, useRef, type ChangeEvent, type RefObject } from 'react';
import { insertDictation, needsSpaceAfterDictation, type InterimRange } from '@/lib/input-speech-recognition/dictation';
import type { RecognitionResult } from '@/lib/input-speech-recognition/types';
import type { createChatDraft } from '@/stores/chat-draft';
import { useSpeechRecognition } from './use-speech-recognition';

interface VoiceInputOptions {
  draft: ReturnType<typeof createChatDraft>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  onEnd: (error?: Error) => void;
}

export function useVoiceInput({ draft, textareaRef, onEnd }: VoiceInputOptions) {
  const { start, restart, stop } = useSpeechRecognition('web-speech', onEnd);
  const insertion = useRef<{ caret: number; range: InterimRange | null } | null>(null);
  const composing = useRef(false);
  const deferred = useRef<RecognitionResult | null>(null);

  const interrupt = useCallback(() => {
    // Once committed, even an entire burst of typing needs no further restart.
    const previous = insertion.current;
    insertion.current = null;
    if (previous?.range) restart();
  }, [restart]);

  const handleManualInput = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    const caret = insertion.current?.caret;
    interrupt();
    const { currentTarget: input, nativeEvent } = event;
    if (caret === undefined || !(nativeEvent instanceof InputEvent) || nativeEvent.isComposing) return;
    const { data, inputType } = nativeEvent;
    if (inputType !== 'insertText' || !data || input.selectionStart !== caret + data.length) return;
    const before = draft.getState().inputValue;
    if (input.value.length === before.length + data.length && needsSpaceAfterDictation(before.slice(0, caret), data)) {
      input.setRangeText(' ', caret, caret, 'preserve');
    }
  }, [draft, interrupt]);

  const checkSelection = useCallback(() => {
    const input = textareaRef.current;
    const previous = insertion.current;
    if (!input || !previous) return false;
    if (input.selectionStart === previous.caret && input.selectionEnd === previous.caret) return false;
    interrupt();
    return !!previous.range;
  }, [textareaRef, interrupt]);

  useEffect(() => {
    const input = textareaRef.current;
    if (!input) return;
    // A native undo/redo can leave the same visible value and skip onChange.
    const handleHistory = (event: Event) => {
      if (event instanceof InputEvent && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
        interrupt();
      }
    };
    // React's onSelect can miss caret moves without a mouse or keyboard event.
    input.addEventListener('selectionchange', checkSelection);
    input.addEventListener('input', handleHistory);
    return () => {
      input.removeEventListener('selectionchange', checkSelection);
      input.removeEventListener('input', handleHistory);
    };
  }, [textareaRef, checkSelection, interrupt]);

  const apply = useCallback((update: RecognitionResult) => {
    const input = textareaRef.current;
    // Selection events can arrive after a result. Never overwrite a moved caret.
    if (!input || checkSelection()) return;
    if (composing.current) {
      // Leave the browser's composition range alone until the IME commits it.
      deferred.current = {
        finalized: (deferred.current?.finalized ?? '') + update.finalized,
        interim: update.interim,
      };
      return;
    }

    const selection = { start: input.selectionStart, end: input.selectionEnd };
    const next = insertDictation(input.value, selection, insertion.current?.range ?? null, update);
    const retracted = !next.range && !update.finalized.trim();
    insertion.current = retracted ? null : { caret: next.start, range: next.range };
    // Keep the native caret and controlled value in sync even when multiple
    // browser results arrive before React's next render.
    if (input.value !== next.value) input.value = next.value;
    if (input.selectionStart !== next.start || input.selectionEnd !== next.end) {
      input.setSelectionRange(next.start, next.end);
    }
    if (draft.getState().inputValue !== next.value) draft.setState({ inputValue: next.value });
  }, [checkSelection, draft, textareaRef]);

  const startDictation = useCallback((track: MediaStreamTrack) => start(track, apply), [start, apply]);
  const stopDictation = useCallback(() => {
    insertion.current = null;
    deferred.current = null;
    stop();
  }, [stop]);

  return {
    startDictation, stopDictation, interrupt, handleManualInput, checkSelection,
    onCompositionStart() {
      composing.current = true;
      interrupt();
    },
    onCompositionEnd() {
      composing.current = false;
      const update = deferred.current;
      deferred.current = null;
      if (update) apply(update);
    },
  };
}
