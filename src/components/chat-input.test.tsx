import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ChatInput } from './chat-input';

vi.mock('./voice-visualizer', () => ({ default: () => null }));

// The browser can deliver late results and end events after an abort.
class BrowserRecognition {
  static instances: BrowserRecognition[] = [];
  onend?: () => void;
  onerror?: (event: { error: string }) => void;
  onresult?: (event: { resultIndex: number; results: { isFinal: boolean; 0: { transcript: string } }[] }) => void;
  abort = vi.fn();
  track?: MediaStreamTrack;
  private finals: string[] = [];

  start(track: MediaStreamTrack) {
    this.track = track;
    BrowserRecognition.instances.push(this);
  }

  speak(transcript: string, isFinal = false) {
    const resultIndex = this.finals.length;
    const results = this.finals.map(text => ({ isFinal: true, 0: { transcript: text } }));
    results.push({ isFinal, 0: { transcript } });
    if (isFinal) this.finals.push(transcript);
    this.onresult?.({ resultIndex, results });
  }
}

async function setup() {
  BrowserRecognition.instances = [];
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('SpeechRecognition', BrowserRecognition);
  const stopTrack = vi.fn();
  const track = { stop: stopTrack };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal('navigator', { userAgent: navigator.userAgent, mediaDevices: { getUserMedia } });
  const close = vi.fn();
  const connect = vi.fn();
  vi.stubGlobal('AudioContext', class {
    close = close;
    createAnalyser = () => ({ frequencyBinCount: 128, getByteTimeDomainData: vi.fn() });
    createMediaStreamSource = () => ({ connect });
  });
  const onSubmit = vi.fn();
  const composer = (isAiGenerating = false) => (
    <ChatInput selectedUIModelId="fast" onUIModelChange={vi.fn()} hasAllowance
      onSubmit={onSubmit} isAiGenerating={isAiGenerating} />
  );
  const { rerender, unmount } = render(composer());
  const user = userEvent.setup();
  const input = screen.getByRole<HTMLTextAreaElement>('textbox');
  const record = async () => {
    await user.click(screen.getByRole('button', { name: 'Start voice input' }));
    return BrowserRecognition.instances.at(-1)!;
  };
  return {
    user, input, record, onSubmit, stopTrack, close, connect, track, stream, getUserMedia, unmount,
    startReply: () => rerender(composer(true)),
  };
}

it.each(['Send', 'Enter'])('stops dictation on %s and isolates the next draft in the same composer', async method => {
  const { record, user, input, onSubmit, stopTrack, close, startReply } = await setup();
  const first = await record();
  act(() => {
    first.speak('First', true);
    first.speak('message');
  });
  expect(input).toHaveValue('First message');
  if (method === 'Enter') {
    await user.click(input);
    await user.keyboard('{Enter}');
  } else {
    await user.click(screen.getByRole('button', { name: 'Send message' }));
  }
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith('First message', undefined);
  expect(first.abort).toHaveBeenCalledTimes(1);
  expect(stopTrack).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('textbox')).toBe(input);
  expect(input).toHaveValue('');
  startReply();
  fireEvent.change(input, { target: { value: 'New draft' } });
  act(() => first.speak('Late result', true));
  expect(input).toHaveValue('New draft');

  const next = await record();
  expect(input).toHaveValue('New draft');
  act(() => first.onend?.());
  act(() => next.speak('Next message'));
  act(() => first.speak('Earlier recording'));
  expect(input).toHaveValue('New draft Next message');
  expect(next.abort).not.toHaveBeenCalled();
});

it('keeps the dictated draft when stopped manually and ignores late results', async () => {
  const { record, input, user, onSubmit, stopTrack } = await setup();
  const recognition = await record();
  act(() => recognition.speak('Keep this draft'));
  await user.click(screen.getByRole('button', { name: 'Stop recording' }));
  act(() => recognition.speak('Discard this result'));
  expect(input).toHaveValue('Keep this draft');
  expect(recognition.abort).toHaveBeenCalledTimes(1);
  expect(stopTrack).toHaveBeenCalledTimes(1);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('releases a microphone granted after send without ever starting recognition', async () => {
  const { user, input, onSubmit, getUserMedia, stream, stopTrack, connect } = await setup();
  let allow!: (value: typeof stream) => void;
  getUserMedia.mockReturnValueOnce(new Promise(resolve => { allow = resolve; }));
  fireEvent.change(input, { target: { value: 'Typed message' } });
  await user.click(screen.getByRole('button', { name: 'Start voice input' }));
  await user.click(screen.getByRole('button', { name: 'Send message' }));
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith('Typed message', undefined);
  expect(BrowserRecognition.instances).toHaveLength(0);
  allow(stream);
  await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(1));
  expect(connect).not.toHaveBeenCalled();
  expect(BrowserRecognition.instances).toHaveLength(0);
  expect(input).toHaveValue('');
});

it('commits an interim result on typing, reuses the live track and ignores the previous recognizer', async () => {
  const { input, user, record, getUserMedia, track, stopTrack, connect, close } = await setup();
  const first = await record();
  act(() => first.speak('Hello'));
  await user.keyboard('how');
  const next = BrowserRecognition.instances[1];
  expect(first.abort).toHaveBeenCalledTimes(1);
  expect(BrowserRecognition.instances).toHaveLength(2);
  expect(first.track).toBe(track);
  expect(next.track).toBe(track);
  act(() => {
    first.speak('Hello are you', true);
    first.onerror?.({ error: 'aborted' });
    first.onend?.();
    next.speak('are');
  });
  expect(input).toHaveValue('Hello how are');
  act(() => next.speak('are you', true));
  expect(input).toHaveValue('Hello how are you');
  expect(input.selectionStart).toBe(input.value.length);
  expect(getUserMedia).toHaveBeenCalledTimes(1);
  expect(connect).toHaveBeenCalledTimes(1);
  expect(stopTrack).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('adds one space before a typed word following a final, and keeps punctuation and corrections literal', async () => {
  const { input, user, record } = await setup();
  const recognition = await record();
  act(() => recognition.speak('Hello', true));
  await user.keyboard('how');
  expect(input).toHaveValue('Hello how');
  act(() => recognition.speak('are you', true));
  await user.keyboard('?');
  expect(input).toHaveValue('Hello how are you?');
  act(() => recognition.speak('Good', true));
  await user.keyboard('{Backspace}d');
  expect(input).toHaveValue('Hello how are you? Good');
  expect(BrowserRecognition.instances).toHaveLength(1);
});

it('starts fresh immediately on a native caret move even without a keyboard or mouse event', async () => {
  const { input, record } = await setup();
  const first = await record();
  act(() => first.speak('world'));
  input.setSelectionRange(0, 0);
  fireEvent(input, new Event('selectionchange'));
  expect(BrowserRecognition.instances).toHaveLength(2);
  act(() => BrowserRecognition.instances[1].speak('Hello'));
  act(() => first.speak('older words', true));
  expect(input).toHaveValue('Hello world');
  expect(input.selectionStart).toBe(5);
});

it('rejects a revision arriving before the cursor change notification', async () => {
  const { input, record } = await setup();
  const first = await record();
  act(() => first.speak('one three'));
  input.setSelectionRange(4, 4);
  act(() => first.speak('won three', true));
  expect(input).toHaveValue('one three');
  act(() => BrowserRecognition.instances[1].speak('two'));
  expect(input).toHaveValue('one two three');
});

it.each(['historyUndo', 'historyRedo'])('commits speech on %s even if the value is unchanged', async inputType => {
  const { input, record } = await setup();
  const first = await record();
  act(() => first.speak('Keep this'));
  fireEvent.input(input, { inputType });
  act(() => first.speak('Unwanted correction', true));
  expect(input).toHaveValue('Keep this');
  expect(BrowserRecognition.instances).toHaveLength(2);
});

it('follows speech at the end of long drafts without scrolling away from a moved cursor', async () => {
  const { input, record } = await setup();
  Object.defineProperty(input, 'scrollHeight', { value: 300 });
  const first = await record();
  act(() => first.speak('long draft'));
  expect(input.scrollTop).toBeGreaterThan(0);
  input.scrollTop = 0;
  input.setSelectionRange(0, 0);
  fireEvent(input, new Event('selectionchange'));
  act(() => BrowserRecognition.instances[1].speak('A'));
  expect(input).toHaveValue('A long draft');
  expect(input.scrollTop).toBe(0);
});

it('revises only the current insertion, follows cursor changes and replaces a selection', async () => {
  const { input, record, user } = await setup();
  fireEvent.change(input, { target: { value: 'Hello how are you' } });
  input.setSelectionRange(6, 6);
  const first = await record();
  act(() => first.speak('their'));
  expect(input).toHaveValue('Hello their how are you');
  expect(input.selectionStart).toBe(11);
  fireEvent.select(input);
  act(() => first.speak('there'));
  expect(input).toHaveValue('Hello there how are you');
  expect(first.abort).not.toHaveBeenCalled();

  await user.keyboard('{End}');
  expect(first.abort).toHaveBeenCalledTimes(1);
  const second = BrowserRecognition.instances[1];
  act(() => second.speak('today'));
  input.setSelectionRange(6, 11);
  fireEvent.select(input);
  const third = BrowserRecognition.instances[2];
  act(() => {
    second.speak('tomorrow');
    third.speak('friend');
  });
  expect(input).toHaveValue('Hello friend how are you today');
  act(() => third.speak('friends', true));
  expect(input).toHaveValue('Hello friends how are you today');
  expect(input.selectionStart).toBe(13);
  expect(input.selectionEnd).toBe(13);
});

it('preserves new finals, unchanged interim prefixes and retractions in a single browser session', async () => {
  const { input, user, record } = await setup();
  const recognition = await record();
  const result = (transcript: string, isFinal = false) => ({ isFinal, 0: { transcript } });
  const hello = result('Hello', true);
  act(() => recognition.onresult?.({ resultIndex: 0, results: [hello, result(' how')] }));
  expect(input).toHaveValue('Hello how');
  act(() => recognition.onresult?.({ resultIndex: 2, results: [hello, result(' how'), result(' are')] }));
  expect(input).toHaveValue('Hello how are');
  act(() => recognition.onresult?.({ resultIndex: 1, results: [hello] }));
  expect(input).toHaveValue('Hello');
  await user.keyboard(' again');
  act(() => recognition.onresult?.({ resultIndex: 1, results: [hello, result(' world', true)] }));
  expect(input).toHaveValue('Hello again world');
  expect(BrowserRecognition.instances).toHaveLength(1);
});

it('keeps deletion and paste, and avoids restarting for each key or selection notification', async () => {
  const { input, record, user } = await setup();
  const first = await record();
  act(() => first.speak('Hellox'));
  await user.keyboard('{Backspace}');
  await user.paste(' world');
  for (let i = 0; i < 100; i++) {
    fireEvent.change(input, { target: { value: input.value + 'a' } });
    fireEvent.select(input);
  }
  expect(BrowserRecognition.instances).toHaveLength(2);
  const second = BrowserRecognition.instances[1];
  act(() => second.speak('done'));
  expect(input).toHaveValue(`Hello world${'a'.repeat(100)} done`);
  await user.paste(' pasted');
  act(() => second.speak('unwanted'));
  expect(input).toHaveValue(`Hello world${'a'.repeat(100)} done pasted`);
  expect(BrowserRecognition.instances).toHaveLength(3);
});

it('does not overwrite an active IME composition or restart on its updates', async () => {
  const { input, record } = await setup();
  const first = await record();
  act(() => first.speak('Hello'));
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: 'Hello ni' } });
  const second = BrowserRecognition.instances[1];
  act(() => second.speak('there'));
  expect(input).toHaveValue('Hello ni');
  fireEvent.change(input, { target: { value: 'Hello 你' } });
  fireEvent.compositionEnd(input);
  expect(input).toHaveValue('Hello 你there');
  expect(BrowserRecognition.instances).toHaveLength(2);
});

it('releases the microphone if the replacement recognizer fails', async () => {
  const { record, user, input, stopTrack } = await setup();
  const first = await record();
  act(() => first.speak('Hello'));
  await user.keyboard(' there');
  const next = BrowserRecognition.instances[1];
  act(() => next.onerror?.({ error: 'network' }));
  expect(stopTrack).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Start voice input' })).toBeEnabled();
  expect(input).toHaveValue('Hello there');
});

it('keeps the visible words and releases the microphone when recognition ends on its own', async () => {
  const { record, input, stopTrack, close } = await setup();
  const current = await record();
  act(() => current.speak('Visible'));
  act(() => current.onend?.());
  act(() => current.speak('Out of date'));
  expect(input).toHaveValue('Visible');
  expect(stopTrack).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Start voice input' })).toBeEnabled();
});

it('keeps voice input active on a blocked submission and releases it on unmount', async () => {
  const { record, user, input, onSubmit, stopTrack, unmount } = await setup();
  const recognition = await record();
  await user.click(input);
  await user.keyboard('{Enter}');
  expect(onSubmit).not.toHaveBeenCalled();
  expect(recognition.abort).not.toHaveBeenCalled();
  expect(stopTrack).not.toHaveBeenCalled();
  act(() => recognition.speak('Still recording'));
  expect(input).toHaveValue('Still recording');
  unmount();
  expect(recognition.abort).toHaveBeenCalledTimes(1);
  expect(stopTrack).toHaveBeenCalledTimes(1);
});
