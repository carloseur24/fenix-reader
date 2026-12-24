/**
 * The speech queue behind Listen.
 *
 * `speechSynthesis` is a global singleton with a queue that is easy to get
 * wrong. This class owns that queue:
 *
 *  - one utterance per sentence-sized part, spoken strictly in order;
 *  - pause = cancel the current utterance and remember its index; resume =
 *    speak that part again (same sentence, no lost place);
 *  - a run counter invalidates callbacks from utterances cancelled by pause,
 *    seek or teardown (Chrome still fires `end`/`error` for those);
 *  - on `visibilitychange` back to visible, a playing session resumes — Chrome
 *    pauses synthesis in a background tab after roughly 15 seconds;
 *  - `rr:tts-state` is dispatched on the window so the music player can duck
 *    while a passage is being spoken, without importing this module;
 *  - `onboundary` word timing is optional (engines disagree), so every part
 *    first reports itself as one sentence-sized boundary. A word event only
 *    refines that fallback; a browser with no timing still shows the sentence.
 *
 * No browser API runs at module scope: the class is only constructed by the
 * shared controller (or a test), and every browser access is guarded.
 */
import type { MessageKey } from '../../i18n';
import { toSpeechParts } from './sentences';
import { speechLanguage, speechSupported } from './voices';

export { MAX_SPEECH_PARTS } from './sentences';

export type SpeechStatus = 'idle' | 'playing' | 'paused' | 'ended';

/**
 * A word (or whole sentence) inside one spoken part.
 *
 * `partIndex` is 0-based so callers can index the same array the queue speaks.
 * `charIndex` and `charLength` are offsets into that part's `sentence` text.
 * The fallback boundary has `word: ''` and covers the whole sentence.
 */
export interface SpeechBoundary {
  partIndex: number;
  charIndex: number;
  charLength: number;
  word: string;
  sentence: string;
}

export interface SpeechSnapshot {
  status: SpeechStatus;
  /** 1-based part currently spoken; 0 before the first press. */
  sentence: number;
  sentenceCount: number;
  /** One actionable sentence key, or null when healthy. */
  error: MessageKey | null;
}

export interface SpeechReaderOptions {
  /** BCP-47 tag used when no explicit voice is picked. */
  language?: string;
  /** Initial rate; the controller restores the saved setting. */
  rate?: number;
  /** Initial voice; the controller restores the saved setting. */
  voice?: SpeechSynthesisVoice | null;
  /**
   * Dispatch `rr:tts-state` from the reader (default true). The controller
   * turns this off because it publishes a richer snapshot itself.
   */
  announceState?: boolean;
  onUpdate?: (snapshot: SpeechSnapshot) => void;
  onBoundary?: (boundary: SpeechBoundary) => void;
}

export const MIN_SPEECH_RATE = 0.8;
export const MAX_SPEECH_RATE = 1.5;
/** Word-timing events above this rate are decorative and dropped. */
export const MAX_BOUNDARY_EVENTS_PER_SECOND = 500;
export const TTS_STATE_EVENT = 'rr:tts-state';

export function clampSpeechRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(MAX_SPEECH_RATE, Math.max(MIN_SPEECH_RATE, rate));
}

/** The word under (or immediately after) `index`; null when there is none. */
function wordBoundsAt(
  text: string,
  index: number,
): { start: number; length: number } | null {
  if (text.length === 0) return null;

  let at = Math.min(Math.max(index, 0), text.length - 1);
  while (at < text.length && !/[\p{L}\p{N}\p{M}]/u.test(text[at])) at += 1;
  if (at >= text.length) return null;

  let start = at;
  while (start > 0 && /[\p{L}\p{N}\p{M}'’-]/u.test(text[start - 1])) start -= 1;

  let end = at + 1;
  while (end < text.length && /[\p{L}\p{N}\p{M}'’-]/u.test(text[end])) end += 1;

  return { start, length: end - start };
}

function describeSpeechError(code: string): MessageKey {
  switch (code) {
    case 'not-allowed':
      return 'errors.speechBlocked';
    case 'audio-busy':
      return 'errors.speechAudioBusy';
    case 'audio-hardware':
      return 'errors.speechAudioHardware';
    case 'network':
      return 'errors.speechNetwork';
    case 'voice-unavailable':
      return 'errors.speechVoiceUnavailable';
    case 'language-unavailable':
      return 'errors.speechLanguageUnavailable';
    case 'synthesis-unavailable':
      return 'errors.speechSynthesisUnavailable';
    case 'synthesis-failed':
      return 'errors.speechSynthesisFailed';
    case 'text-too-long':
      return 'errors.speechTextTooLong';
    default:
      return 'errors.speechUnknown';
  }
}

export class SpeechReader {
  private language: string;
  private onUpdate?: (snapshot: SpeechSnapshot) => void;
  private onBoundary?: (boundary: SpeechBoundary) => void;
  private readonly supported: boolean;
  private readonly announceState: boolean;
  private readonly onVisibility = () => this.handleVisibility();

  private parts: string[] = [];
  private cursor = 0;
  private status: SpeechStatus = 'idle';
  private error: MessageKey | null = null;
  private rate = 1;
  private voice: SpeechSynthesisVoice | null = null;
  private run = 0;
  private userPaused = false;
  private activity = false;
  private disposed = false;
  private restartTimer = 0;
  /** Last word offset emitted for the current part; -1 before the first word. */
  private lastWordIndex = -1;
  private boundaryWindowStart = 0;
  private boundaryCount = 0;

  constructor(options: SpeechReaderOptions = {}) {
    this.language = options.language || speechLanguage();
    this.onUpdate = options.onUpdate;
    this.onBoundary = options.onBoundary;
    this.rate = clampSpeechRate(options.rate ?? 1);
    this.voice = options.voice ?? null;
    this.announceState = options.announceState ?? true;
    this.supported = speechSupported();

    if (this.supported && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
    }
  }

  /** Replace the chapter. Identical text keeps the current position. */
  setText(text: string): void {
    const next = toSpeechParts(text, this.language);
    const changed =
      next.length !== this.parts.length ||
      next.some((part, index) => part !== this.parts[index]);

    if (!changed) {
      if (this.status === 'idle') this.emit();
      return;
    }

    this.halt();
    this.parts = next;
    this.cursor = 0;
    this.status = 'idle';
    this.userPaused = false;
    this.error = null;
    this.setActivity(false);
    this.emit();
  }

  setRate(rate: number): void {
    const next = clampSpeechRate(rate);
    if (next === this.rate) return;
    this.rate = next;
    if (this.status === 'playing') this.restartPart();
  }

  getRate(): number {
    return this.rate;
  }

  setVoice(voice: SpeechSynthesisVoice | null): void {
    if (voice === this.voice) return;
    this.voice = voice;
    if (this.status === 'playing') this.restartPart();
  }

  getVoice(): SpeechSynthesisVoice | null {
    return this.voice;
  }

  /** Change the segmentation locale; the next `setText` rebuilds the queue. */
  setLanguage(language: string): void {
    if (typeof language !== 'string' || !language.trim()) return;
    const next = language.trim();
    if (next === this.language) return;
    this.language = next;
    if (this.status === 'playing') this.restartPart();
  }

  play(): void {
    if (this.disposed) return;

    if (!this.supported) {
      this.error = 'errors.speechNoSynthesis';
      this.emit();
      return;
    }

    if (this.parts.length === 0) {
      this.error = 'errors.speechNoText';
      this.emit();
      return;
    }

    if (this.status === 'playing') return;

    // Replaying a finished chapter starts from the top; resuming a pause keeps
    // `cursor` exactly where it was.
    if (this.status === 'ended') this.cursor = 0;

    this.error = null;
    this.userPaused = false;
    this.status = 'playing';
    this.emit();
    this.speakCurrent();
  }

  pause(): void {
    if (this.status !== 'playing') return;

    this.userPaused = true;
    this.status = 'paused';
    this.halt();
    this.setActivity(false);
    this.emit();
  }

  stop(): void {
    if (this.disposed) return;

    this.halt();
    this.cursor = 0;
    this.status = 'idle';
    this.userPaused = false;
    this.error = null;
    this.setActivity(false);
    this.emit();
  }

  getSnapshot(): SpeechSnapshot {
    return this.snapshot();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.halt();
    this.setActivity(false);
    this.parts = [];
    this.cursor = 0;
    this.status = 'idle';
    this.error = null;
    this.userPaused = false;
    this.lastWordIndex = -1;
    this.onUpdate = undefined;
    this.onBoundary = undefined;

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility);
    }
  }

  private snapshot(): SpeechSnapshot {
    const total = this.parts.length;
    let sentence = 0;

    if (this.status === 'ended') {
      sentence = total;
    } else if (this.status !== 'idle') {
      sentence = Math.min(this.cursor + 1, total);
    }

    return {
      status: this.status,
      sentence,
      sentenceCount: total,
      error: this.error,
    };
  }

  private emit(): void {
    this.onUpdate?.(this.snapshot());
  }

  private setActivity(active: boolean): void {
    if (this.activity === active) return;
    this.activity = active;
    if (!this.announceState || typeof window === 'undefined') return;
    window.dispatchEvent(
      new CustomEvent(TTS_STATE_EVENT, { detail: { speaking: active } }),
    );
  }

  /** Invalidate callbacks and clear the browser queue, keeping the cursor. */
  private halt(): void {
    this.run += 1;
    if (this.restartTimer) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = 0;
    }
    if (this.supported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Some engines throw when there is no queue; nothing to clear.
      }
    }
  }

  private restartPart(): void {
    if (!this.supported || this.disposed) return;
    this.halt();

    // Chrome and Safari can drop a speak() issued in the same task as cancel().
    this.restartTimer = window.setTimeout(() => {
      this.restartTimer = 0;
      if (this.disposed || this.status !== 'playing') return;
      this.speakCurrent();
    }, 0);
  }

  private speakCurrent(): void {
    if (this.disposed || !this.supported) return;

    if (this.cursor >= this.parts.length) {
      this.finish();
      return;
    }

    const partIndex = this.cursor;
    const text = this.parts[partIndex];
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = this.rate;

    if (this.voice) {
      utterance.voice = this.voice;
      utterance.lang = this.voice.lang;
    } else if (this.language) {
      utterance.lang = this.language;
    }

    const run = ++this.run;
    this.lastWordIndex = -1;
    this.setActivity(true);

    // The sentence is the guaranteed layer: it is current before the engine
    // has said anything, and stays current when no word events arrive.
    this.emitSentenceBoundary(partIndex, text);
    if (run !== this.run || this.disposed) return;

    utterance.onend = () => {
      if (run !== this.run || this.disposed) return;
      if (this.status !== 'playing') return;

      this.cursor += 1;
      if (this.cursor >= this.parts.length) {
        this.finish();
        return;
      }

      this.emit();
      this.speakCurrent();
    };

    utterance.onerror = (event) => {
      if (run !== this.run || this.disposed) return;

      const code = String(
        (event as SpeechSynthesisErrorEvent).error ?? 'unknown',
      );
      // Cancel is how pause/stop/restart work; it is not a failure.
      if (code === 'interrupted' || code === 'canceled') return;

      this.status = 'paused';
      this.error = describeSpeechError(code);
      this.setActivity(false);
      this.emit();
    };

    utterance.onboundary = (event) => {
      if (run !== this.run || this.disposed) return;
      if (this.status !== 'playing') return;

      // Timing events are decorative: a throwing listener or a hostile engine
      // must never break playback.
      try {
        const boundary = this.describeBoundary(partIndex, text, event);
        if (!boundary) return;
        if (boundary.charIndex <= this.lastWordIndex) return;
        if (!this.allowBoundaryEvent()) return;
        this.lastWordIndex = boundary.charIndex;
        this.onBoundary?.(boundary);
      } catch {
        // Ignore malformed timing; the sentence fallback remains visible.
      }
    };

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      this.status = 'paused';
      this.error = 'errors.speechStartFailed';
      this.setActivity(false);
      this.emit();
    }
  }

  /** The fallback that makes the caption work without `onboundary` support. */
  private emitSentenceBoundary(partIndex: number, sentence: string): void {
    if (!this.onBoundary) return;
    try {
      this.onBoundary({
        partIndex,
        charIndex: 0,
        charLength: sentence.length,
        word: '',
        sentence,
      });
    } catch {
      // A broken caption must not break the voice.
    }
  }

  private allowBoundaryEvent(): boolean {
    const now = Date.now();
    if (now < this.boundaryWindowStart || now - this.boundaryWindowStart >= 1000) {
      this.boundaryWindowStart = now;
      this.boundaryCount = 0;
    }
    if (this.boundaryCount >= MAX_BOUNDARY_EVENTS_PER_SECOND) return false;
    this.boundaryCount += 1;
    return true;
  }

  /**
   * Turn one browser timing event into a clamped boundary inside `text`.
   * Engines emit `sentence` events and zero-length words; only word timing is
   * used, because the sentence fallback already covers the rest.
   */
  private describeBoundary(
    partIndex: number,
    text: string,
    event: SpeechSynthesisEvent,
  ): SpeechBoundary | null {
    if (text.length === 0) return null;
    if (event.name && event.name !== 'word') return null;

    const rawIndex = Number(event.charIndex);
    if (!Number.isFinite(rawIndex)) return null;

    let charIndex = Math.floor(rawIndex);
    if (charIndex < 0) charIndex = 0;
    if (charIndex > text.length) charIndex = text.length;

    const rawLength = Number(event.charLength);
    let charLength = Number.isFinite(rawLength) ? Math.floor(rawLength) : 0;

    if (charLength <= 0) {
      const bounds = wordBoundsAt(text, charIndex);
      if (!bounds) return null;
      charIndex = bounds.start;
      charLength = bounds.length;
    } else if (charIndex + charLength > text.length) {
      charLength = text.length - charIndex;
    }

    if (charLength <= 0) return null;
    const word = text.slice(charIndex, charIndex + charLength);
    if (!word.trim()) return null;

    return { partIndex, charIndex, charLength, word, sentence: text };
  }

  private finish(): void {
    this.cursor = this.parts.length;
    this.status = 'ended';
    this.userPaused = false;
    this.setActivity(false);
    this.emit();
  }

  /**
   * Chrome pauses synthesis in a hidden tab and does not always tell us. When
   * the tab is visible again and the reader did not press Pause, pick the
   * current part back up.
   */
  private handleVisibility(): void {
    if (this.disposed || !this.supported) return;
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') {
      return;
    }
    if (this.status !== 'playing' || this.userPaused) return;
    if (this.restartTimer) return;

    try {
      const synth = window.speechSynthesis;
      if (synth.paused) {
        synth.resume();
        return;
      }
      if (!synth.speaking && !synth.pending) {
        this.speakCurrent();
      }
    } catch {
      // If the engine is gone there is nothing to resume.
    }
  }
}
