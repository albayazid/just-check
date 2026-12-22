import type { RecognitionResult } from './types';

interface Selection {
  start: number;
  end: number;
}

/** Only this range is still editable by the recognizer. */
export interface InterimRange extends Selection {
  replaced: string;
}

const unspacedScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

function separator(left: string, right: string) {
  if (!left || !right || /[\s([{/—-]$/.test(left) || /^[\s.,!?;:)\]}/—'’。，！？-]/.test(right)) return '';
  if (unspacedScript.test(left.slice(-1)) || unspacedScript.test(right[0])) return '';
  return ' ';
}

/** Only separate a word typed directly after dictation; leave all other edits verbatim. */
export function needsSpaceAfterDictation(before: string, typed: string) {
  return /^\p{L}/u.test(typed) && separator(before, typed) !== '';
}

export function insertDictation(
  value: string,
  selection: Selection,
  previous: InterimRange | null,
  update: RecognitionResult,
) {
  const { start, end } = previous ?? selection;
  const before = value.slice(0, start);
  let after = value.slice(end);
  const replaced = previous?.replaced ?? value.slice(start, end);
  const final = update.finalized.trim();
  const interim = update.interim.trim();

  // An empty update retracts the preview, including any spaces it introduced.
  if (!final && !interim) {
    return { value: before + replaced + after, start, end: start + replaced.length, range: null };
  }

  const committed = before + separator(before, final) + final;
  // Keep the final's right-hand space outside the preview. Retracting it
  // should leave a collapsed caret after the final, before that space.
  if (final) after = separator(committed, after) + after;
  const spoken = committed + separator(committed, interim) + interim;
  const insertion = spoken + separator(spoken, after);
  const range: InterimRange | null = interim ? {
    start: committed.length,
    end: insertion.length,
    replaced: final ? '' : replaced,
  } : null;

  return { value: insertion + after, start: spoken.length, end: spoken.length, range };
}
