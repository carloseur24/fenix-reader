/**
 * One speech queue for the whole app.
 *
 * `speechSynthesis` is a global browser singleton; two `SpeechReader` instances
 * would talk over each other. This module owns the only reader and exposes the
 * small surface every consumer (Listen now, chat read-aloud later) uses:
 * arm text, play/pause/resume/stop, choose rate/voice, read a snapshot and
 * subscribe to it.
 *
 * It also bridges the reader to the window:
 *  - `rr:tts-state` keeps its existing `{ speaking }` contract and adds the
 *    snapshot fields, so the music player and dictation keep working unchanged;
 *  - `rr:tts-boundary` carries `{ partIndex, charIndex, charLength, word,
 *    sentence }` for the caption band and the in-page word highlight;
 *  - `rr:tts-command` lets the caption island pause/resume/stop this queue
 *    without importing this module (islands may receive separate copies).
 *
 * Starting speech always replaces the previous queue (`speak` stops first).
 * No browser API runs at module scope; the reader is created on first use.
 */
import type { MessageKey } from '../../i18n';
import { DICTATION_START_EVENT } from '../voice/recognition';
import {
  TTS_CAPTION_BOUNDARY_EVENT,
  TTS_CAPTION_COMMAND_EVENT,
  type TtsCaptionCommandDetail,
} from './caption';
import {
  SpeechReader,
  TTS_STATE_EVENT,
  clampSpeechRate,
  type SpeechBoundary,
  type SpeechSnapshot,
  type SpeechStatus,
} from './speech';
import { speechLanguage, speechSupported } from './voices';

/** Word/sentence timing for the caption band and EPUB highlight. */
export { TTS_CAPTION_BOUNDARY_EVENT as TTS_BOUNDARY_EVENT };

export { MAX_SPEECH_PARTS, MAX_SPEECH_RATE, MIN_SPEECH_RATE } from './speech';
export type {
  SpeechBoundary,
  SpeechSnapshot,
  SpeechStatus,
  SpeechReaderOptions,
} from './speech';

/** Options for a one-shot `speak`; omitted fields keep the saved settings. */
export interface SpeakOptions {
  /** BCP-47 tag used for sentence segmentation and the default voice. */
  language?: string;
  rate?: number;
  voice?: SpeechSynthesisVoice | null;
}

/** Detail of `rr:tts-state`; `speaking` is the part older listeners use. */
export interface TtsStateDetail {
  speaking: boolean;
  status: SpeechStatus;
  sentence: number;
  sentenceCount: number;
  error: MessageKey | null;
}

export type SpeechListener = (snapshot: SpeechSnapshot) => void;

const IDLE_SNAPSHOT: SpeechSnapshot = {
  status: 'idle',
  sentence: 0,
  sentenceCount: 0,
  error: null,
};

let reader: SpeechReader | null = null;
let snapshot: SpeechSnapshot = IDLE_SNAPSHOT;
let rate = 1;
let voice: SpeechSynthesisVoice | null = null;
let language: string | undefined;
let dictationBound = false;
let commandBound = false;
const listeners = new Set<SpeechListener>();

function dispatchState(next: SpeechSnapshot): void {
  if (typeof window === 'undefined') return;

  const detail: TtsStateDetail = {
    speaking: next.status === 'playing',
    status: next.status,
    sentence: next.sentence,
    sentenceCount: next.sentenceCount,
    error: next.error,
  };

  try {
    window.dispatchEvent(
      new CustomEvent<TtsStateDetail>(TTS_STATE_EVENT, { detail }),
    );
  } catch {
    // A missing CustomEvent is not a reason to stop the voice.
  }
}

function publish(next: SpeechSnapshot): void {
  snapshot = next;
  dispatchState(next);

  // Copy first: a subscriber may unsubscribe (or subscribe) while notifying.
  for (const listener of Array.from(listeners)) {
    try {
      listener(next);
    } catch {
      // One broken subscriber must not break the queue for everyone else.
    }
  }
}

function publishBoundary(boundary: SpeechBoundary): void {
  if (typeof window === 'undefined') return;

  try {
    window.dispatchEvent(
      new CustomEvent<SpeechBoundary>(TTS_CAPTION_BOUNDARY_EVENT, {
        detail: boundary,
      }),
    );
  } catch {
    // Timing is progressive enhancement; dropping one event is harmless.
  }
}

function handleDictationStart(): void {
  stop();
}

/**
 * The caption island cannot import this module safely, so its transport
 * buttons arrive as a window event. Unknown commands and malformed details are
 * ignored: the band is an enhancement, never a way to break the queue.
 */
function handleCommand(event: Event): void {
  const detail = (event as CustomEvent<Partial<TtsCaptionCommandDetail>>).detail;
  const command = detail?.command;

  if (command === 'pause') pause();
  else if (command === 'resume') resume();
  else if (command === 'stop') stop();
}

function ensureReader(): SpeechReader {
  if (reader) return reader;

  const instance = new SpeechReader({
    language: language ?? speechLanguage(),
    rate,
    voice,
    announceState: false,
    onUpdate: publish,
    onBoundary: publishBoundary,
  });
  reader = instance;
  snapshot = instance.getSnapshot();

  if (typeof window !== 'undefined' && !dictationBound) {
    window.addEventListener(DICTATION_START_EVENT, handleDictationStart);
    dictationBound = true;
  }

  if (typeof window !== 'undefined' && !commandBound) {
    window.addEventListener(TTS_CAPTION_COMMAND_EVENT, handleCommand);
    commandBound = true;
  }

  return instance;
}

export function isSupported(): boolean {
  return speechSupported();
}

/**
 * Arm a chapter without speaking it. Listen uses this so the sentence count
 * and progress bar are ready before the reader presses Play.
 */
export function setText(text: string, languageOverride?: string): void {
  if (languageOverride) language = languageOverride;
  const engine = ensureReader();
  if (languageOverride) engine.setLanguage(languageOverride);
  engine.setText(text);
}

/** Speak `text` from the beginning; this always replaces the current queue. */
export function speak(text: string, options: SpeakOptions = {}): void {
  if (options.language) language = options.language;
  if (typeof options.rate === 'number') rate = clampSpeechRate(options.rate);
  if (options.voice !== undefined) voice = options.voice;

  const engine = ensureReader();
  if (language) engine.setLanguage(language);
  engine.setRate(rate);
  engine.setVoice(voice);

  engine.stop();
  engine.setText(text);
  engine.play();
}

export function play(): void {
  ensureReader().play();
}

export function pause(): void {
  reader?.pause();
}

/** Resume a paused queue; a fresh call is `play()`/`speak()`, not this. */
export function resume(): void {
  if (!reader || snapshot.status !== 'paused') return;
  reader.play();
}

export function stop(): void {
  reader?.stop();
}

export function setRate(value: number): void {
  rate = clampSpeechRate(value);
  reader?.setRate(rate);
}

export function setVoice(next: SpeechSynthesisVoice | null): void {
  voice = next;
  reader?.setVoice(next);
}

export function getRate(): number {
  return rate;
}

export function getVoice(): SpeechSynthesisVoice | null {
  return voice;
}

export function getSnapshot(): SpeechSnapshot {
  return snapshot;
}

/** Stable value for server rendering and the first client render. */
export function getServerSnapshot(): SpeechSnapshot {
  return IDLE_SNAPSHOT;
}

export function subscribe(listener: SpeechListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Tear the shared queue down (tests, HMR, a full page teardown). Listeners are
 * removed, the reader cancels the browser queue and the dictation/caption
 * window hooks are unbound; a later `speak` lazily creates a fresh reader.
 */
export function dispose(): void {
  if (typeof window !== 'undefined' && dictationBound) {
    window.removeEventListener(DICTATION_START_EVENT, handleDictationStart);
  }
  dictationBound = false;

  if (typeof window !== 'undefined' && commandBound) {
    window.removeEventListener(TTS_CAPTION_COMMAND_EVENT, handleCommand);
  }
  commandBound = false;

  if (reader) {
    reader.dispose();
    reader = null;
    publish(IDLE_SNAPSHOT);
  } else {
    snapshot = IDLE_SNAPSHOT;
  }

  listeners.clear();
  rate = 1;
  voice = null;
  language = undefined;
}
