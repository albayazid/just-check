import { expect, it } from 'vitest';
import { insertDictation } from './dictation';

it('restores the original selection when a revised preview disappears', () => {
  const value = 'Pick the blue one.';
  const selection = { start: 9, end: 13 };
  const first = insertDictation(value, selection, null, { finalized: '', interim: 'green' });
  expect(first.value).toBe('Pick the green one.');
  const revised = insertDictation(first.value, first, first.range, { finalized: '', interim: 'grayer' });
  expect(revised.value).toBe('Pick the grayer one.');
  const retracted = insertDictation(revised.value, revised, revised.range, { finalized: '', interim: '' });
  expect(retracted).toEqual({ value, ...selection, range: null });
});

it('only retracts the preview when a single event commits the beginning of a phrase', () => {
  const initial = insertDictation('See tomorrow', { start: 4, end: 4 }, null, {
    finalized: 'you', interim: ' at lunch',
  });
  expect(initial.value).toBe('See you at lunch tomorrow');
  const retracted = insertDictation(initial.value, initial, initial.range, { finalized: '', interim: '' });
  expect(retracted).toEqual({ value: 'See you tomorrow', start: 7, end: 7, range: null });
});

it.each([
  ['Hello', ' there', 'Hello there'],
  ['Hello ', ' there', 'Hello there'],
  ['Hello', ', friend!', 'Hello, friend!'],
  ['It', "'s", "It's"],
  ['One\n', 'Two', 'One\nTwo'],
  ['你好', '世界', '你好世界'],
  ['🎤', 'hello', '🎤 hello'],
])('places speech after "%s" without changing existing text', (value, transcript, expected) => {
  const end = { start: value.length, end: value.length };
  const preview = insertDictation(value, end, null, { finalized: '', interim: transcript });
  const final = insertDictation(preview.value, preview, preview.range, { finalized: transcript, interim: '' });
  expect(preview.value).toBe(expected);
  expect(final).toEqual({ value: expected, start: expected.length, end: expected.length, range: null });
});
