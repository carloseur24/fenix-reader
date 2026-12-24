/**
 * The caption band's window protocol and pure parsing helpers.
 *
 * `SpeechCaption` is its own `client:only` island. Astro can hand separate
 * islands separate copies of a module, so the band must never import the
 * controller singleton: calling `pause()` there would address a second
 * controller that owns no reader. Everything therefore crosses the window:
 *
 *  - `rr:tts-state` (visibility + status), dispatched by the controller;
 *  - `rr:tts-boundary` (sentence + word timing), dispatched by the controller;
 *  - `rr:tts-command` (pause/resume/stop), dispatched by the band and handled
 *    by the controller copy that actually owns the speech queue.
 *
 * This module is deliberately dependency-free so both sides can import it
 * without pulling the speech engine into the caption bundle.
 */

export const TTS_CAPTION_STATE_EVENT = 'rr:tts-state';
export const TTS_CAPTION_BOUNDARY_EVENT = 'rr:tts-boundary';
export const TTS_CAPTION_COMMAND_EVENT = 'rr:tts-command';

export type TtsCaptionStatus = 'idle' | 'playing' | 'paused' | 'ended';

/** Transport commands the band may send to the controller that owns the queue. */
export type TtsCommand = 'pause' | 'resume' | 'stop';

/** Detail of `rr:tts-state`; older listeners only use `speaking`. */
export interface TtsCaptionStateDetail {
  speaking?: boolean;
  status?: TtsCaptionStatus;
  sentence?: number;
  sentenceCount?: number;
}

/** Detail of `rr:tts-boundary`; offsets are relative to `sentence`. */
export interface TtsCaptionBoundaryDetail {
  partIndex: number;
  charIndex: number;
  charLength: number;
  /** Empty string for the sentence fallback (no word timing yet). */
  word: string;
  sentence: string;
}

export interface TtsCaptionCommandDetail {
  command: TtsCommand;
}

/** A sentence split into the text before, inside and after the spoken word. */
export interface TtsCaptionSlice {
  before: string;
  /** Empty when the semantic has no word (the sentence fallback). */
  word: string;
  after: string;
}

/** The band is visible exactly while the queue is playing or paused. */
export function isCaptionVisible(status: TtsCaptionStatus | null | undefined): boolean {
  return status === 'playing' || status === 'paused';
}

function clampOffset(value: unknown, max: number): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(Math.floor(number), Math.max(0, max));
}

/**
 * Split the spoken sentence around the word range.
 *
 * `charIndex`/`charLength` are UTF-16 offsets into `sentence`, exactly as the
 * speech reader reports them. The word field only says *whether* there is a
 * word to mark; the rendered text always comes from the sentence slice, so a
 * malformed event can never inject text the reader did not see. An empty word
 * (the sentence fallback) returns the whole sentence and no mark.
 */
export function splitCaptionBoundary(
  boundary:
    | Pick<TtsCaptionBoundaryDetail, 'sentence' | 'charIndex' | 'charLength' | 'word'>
    | null
    | undefined,
): TtsCaptionSlice {
  if (!boundary || typeof boundary.sentence !== 'string' || !boundary.sentence) {
    return { before: '', word: '', after: '' };
  }

  const sentence = boundary.sentence;
  if (typeof boundary.word !== 'string' || boundary.word === '') {
    return { before: sentence, word: '', after: '' };
  }

  const start = clampOffset(boundary.charIndex, sentence.length);
  const end = start + clampOffset(boundary.charLength, sentence.length - start);
  const word = sentence.slice(start, end);
  if (!word || !word.trim()) {
    return { before: sentence, word: '', after: '' };
  }

  return {
    before: sentence.slice(0, start),
    word,
    after: sentence.slice(end),
  };
}
