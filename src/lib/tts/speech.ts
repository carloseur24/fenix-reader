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
 *    while a passage is being spoken, without importing this module.
 *
 * No browser API runs at module scope: the class is only constructed inside an
 * effect, and every browser access is guarded.
 */
import type { MessageKey } from '../../i18n';
import { toSpeechParts } from './sentences';
import { speechLanguage, speechSupported } from './voices';

export type SpeechStatus = 'idle' | 'playing' | 'paused' | 'ended';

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
  onUpdate?: (snapshot: SpeechSnapshot) => void;
}

export const MIN_SPEECH_RATE = 0.8;
export const MAX_SPEECH_RATE = 1.5;
export const TTS_STATE_EVENT = 'rr:tts-state';

function clampRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1;
  return Math.min(MAX_SPEECH_RATE, Math.max(MIN_SPEECH_RATE, rate));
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
  private readonly language: string;
  private onUpdate?: (snapshot: SpeechSnapshot) => void;
  private readonly supported: boolean;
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

  constructor(options: SpeechReaderOptions = {}) {
    this.language = options.language || speechLanguage();
    this.onUpdate = options.onUpdate;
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
    const next = clampRate(rate);
    if (next === this.rate) return;
    this.rate = next;
    if (this.status === 'playing') this.restartPart();
  }

  setVoice(voice: SpeechSynthesisVoice | null): void {
    if (voice === this.voice) return;
    this.voice = voice;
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
    this.onUpdate = undefined;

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
    if (typeof window === 'undefined') return;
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

    const text = this.parts[this.cursor];
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = this.rate;

    if (this.voice) {
      utterance.voice = this.voice;
      utterance.lang = this.voice.lang;
    } else if (this.language) {
      utterance.lang = this.language;
    }

    const run = ++this.run;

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

    this.setActivity(true);

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      this.status = 'paused';
      this.error = 'errors.speechStartFailed';
      this.setActivity(false);
      this.emit();
    }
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
