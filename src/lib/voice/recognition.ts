/**
 * The Web Speech API, typed just enough for dictation.
 *
 * TypeScript ships `SpeechRecognitionResult` and `SpeechRecognitionResultList`
 * in lib.dom, but **not** the `SpeechRecognition` constructor, its event object
 * or its error event (the API never left vendor-prefix purgatory). Declaring a
 * second global interface would collide the day lib.dom adds one, so the shapes
 * below are local, structural and prefixed with `Dictation…`. The browser's
 * objects satisfy them; nothing here is a second runtime implementation.
 *
 * Everything is function-scoped: importing this module during `astro build`
 * must not touch `window`.
 */

/** Dispatched on `window` when the microphone opens; Phase 12 stops TTS on it. */
export const DICTATION_START_EVENT = 'rr:dictation-start';

export interface DictationRecognitionAlternative {
  readonly transcript: string;
  readonly confidence?: number;
}

export interface DictationRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: DictationRecognitionAlternative | undefined;
}

export interface DictationRecognitionResultList {
  readonly length: number;
  readonly [index: number]: DictationRecognitionResult | undefined;
}

export interface DictationRecognitionEvent {
  readonly resultIndex: number;
  readonly results: DictationRecognitionResultList;
}

export interface DictationRecognitionErrorEvent {
  readonly error: string;
  readonly message?: string;
}

/**
 * The writable surface of a `SpeechRecognition` instance. Chrome, Edge and
 * Android Chrome implement it; Safari exposes a partial `webkitSpeechRecognition`
 * on some versions.
 */
export interface DictationRecognition {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: DictationRecognitionEvent) => void) | null;
  onerror: ((event: DictationRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface DictationRecognitionConstructor {
  new (): DictationRecognition;
}

/** `window` plus the two vendor spellings, without augmenting the global type. */
type RecognitionHost = Window & {
  SpeechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
};

function isConstructor(value: unknown): value is DictationRecognitionConstructor {
  return typeof value === 'function';
}

/**
 * The recognizer constructor, or null. Feature detection happens here and only
 * here; a browser without either spelling simply has no dictation control.
 */
export function getRecognitionConstructor(): DictationRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const host = window as RecognitionHost;
  if (isConstructor(host.SpeechRecognition)) return host.SpeechRecognition;
  if (isConstructor(host.webkitSpeechRecognition)) return host.webkitSpeechRecognition;
  return null;
}

export function dictationSupported(): boolean {
  return getRecognitionConstructor() !== null;
}

/**
 * Browsers only expose the microphone in a secure context. `localhost` counts
 * as secure; a LAN address served over plain HTTP does not, which is exactly the
 * case this check exists to explain instead of failing with a generic error.
 */
export function secureDictationContext(): boolean {
  if (typeof window === 'undefined') return true;
  if (typeof window.isSecureContext === 'boolean') return window.isSecureContext;
  return window.location?.protocol === 'https:';
}

/** `start()` on an already-started recognizer throws this; it is not an error. */
export function isInvalidStateError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'InvalidStateError'
  );
}

/**
 * Split one result event into the live preview and the text to commit.
 *
 * Only results from `resultIndex` onward are new; Chrome repeats the earlier
 * ones. Alternatives beyond the first are never requested (`maxAlternatives: 1`)
 * and are ignored if a browser sends them anyway.
 */
export function readRecognitionResults(event: DictationRecognitionEvent): {
  interim: string;
  final: string;
} {
  let interim = '';
  let final = '';
  for (let index = event.resultIndex; index < event.results.length; index += 1) {
    const result = event.results[index];
    if (!result) continue;
    const transcript = result[0]?.transcript ?? '';
    if (!transcript) continue;
    if (result.isFinal) final += transcript;
    else interim += transcript;
  }
  return { interim, final };
}

/**
 * Build one configured recognizer. Handlers are attached by the hook; the
 * session rules live in `use-dictation.ts`, not here.
 */
export function createRecognition(
  Constructor: DictationRecognitionConstructor,
  lang: string,
): DictationRecognition {
  const recognition = new Constructor();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.lang = lang;
  return recognition;
}
