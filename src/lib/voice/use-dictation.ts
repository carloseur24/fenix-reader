/**
 * `useDictation` — browser dictation with no audio pipeline.
 *
 * One `SpeechRecognition` session at a time, restarting on the `end` Chrome
 * fires after a pause so `continuous: true` behaves continuously. The session
 * survives pauses and backoff, but **never** survives `not-allowed` or
 * `service-not-allowed`: retrying those is the infinite permission-prompt loop.
 *
 * What this hook does not do, on purpose: record audio, open an AudioContext,
 * upload anything, call a transcription endpoint or write a note. `final` is a
 * session buffer; `NoteComposer` inserts only its delta at the textarea cursor
 * and the reader saves by hand. Interim text is display-only.
 *
 * State transitions (the frozen `DictationState`):
 *   start()          → listening:true, interim:'', error:null   (final kept)
 *   onstart          → listening:true, interim:'', error:null
 *   interim result   → interim:'…', final unchanged
 *   final result     → final: appendTranscript(final, chunk), interim:''
 *   end, still on    → interim:'', listening stays true, restart scheduled
 *   no-speech        → error:null, session continues
 *   aborted by us    → silent
 *   terminal error   → listening:false, interim:'', error:'one sentence'
 *   stop()           → listening:false, interim:''              (final kept)
 *   tab hidden or
 *   route change     → stop, with a notice for a hidden tab
 *
 * No browser API at module scope.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageKey } from '../../i18n';
import type { DictationState } from '../contracts';
import {
  dictationErrorMessage,
  dictationStartErrorMessage,
  DICTATION_INSECURE_MESSAGE,
  isTerminalDictationError,
} from './errors';
import {
  createRecognition,
  DICTATION_START_EVENT,
  dictationSupported,
  getRecognitionConstructor,
  isInvalidStateError,
  readRecognitionResults,
  secureDictationContext,
  type DictationRecognition,
} from './recognition';
import { browserDictationLang, loadDictationLang, normalizeDictationLang, saveDictationLang } from './settings';
import { appendTranscript } from './transcript';

export interface UseDictationResult extends DictationState {
  /** i18n key for the last terminal failure; the component translates it. */
  error: MessageKey | null;
  /** False on plain HTTP; the mic is rendered disabled with the HTTPS reason. */
  secure: boolean;
  /** Whole seconds since this session started; 0 when idle. */
  elapsed: number;
  /** The BCP-47 tag handed to the recognizer. */
  lang: string;
  /** A non-error stop explanation key ("tab hidden", "Listen started"). */
  notice: MessageKey | null;
  start(): void;
  stop(): void;
  toggle(): void;
  setLang(lang: string): void;
  dismissError(): void;
}

type StopReason = 'user' | 'hidden' | 'tts' | 'route' | 'unmount';

const RESTART_BASE_MS = 250;
const RESTART_MAX_MS = 2000;
/** Longest interim preview kept in state; the note body never sees it. */
const INTERIM_PREVIEW_LIMIT = 500;

function initialDictationState(supported: boolean): DictationState {
  return { supported, listening: false, interim: '', final: '', error: null };
}

export function useDictation(): UseDictationResult {
  const [supported] = useState<boolean>(() => dictationSupported());
  const [secure] = useState<boolean>(() => secureDictationContext());
  const [state, setState] = useState<DictationState>(() => initialDictationState(supported));
  const [elapsed, setElapsed] = useState(0);
  const [lang, setLangState] = useState<string>(() => browserDictationLang());
  const [notice, setNotice] = useState<MessageKey | null>(null);

  const mountedRef = useRef(true);
  const supportedRef = useRef(supported);
  const secureRef = useRef(secure);
  const langRef = useRef(lang);
  /** True once the reader has picked a language; the async load must not win. */
  const langTouchedRef = useRef(false);

  /** The reader asked for a session and has not stopped it. */
  const activeRef = useRef(false);
  /** A terminal error happened; do not auto-restart until the next tap. */
  const blockedRef = useRef(false);
  const recognitionRef = useRef<DictationRecognition | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const restartDelayRef = useRef(RESTART_BASE_MS);
  const startedAtRef = useRef<number | null>(null);

  function patch(next: Partial<DictationState>): void {
    if (!mountedRef.current) return;
    setState((previous) => ({ ...previous, ...next }));
  }

  function showNotice(message: MessageKey | null): void {
    if (mountedRef.current) setNotice(message);
  }

  function clearRestartTimer(): void {
    if (typeof window === 'undefined') return;
    if (restartTimerRef.current === null) return;
    window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
  }

  /** Detach first, then abort: a detached instance cannot schedule a restart. */
  function detach(recognition: DictationRecognition | null): void {
    if (!recognition) return;
    recognition.onstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    try {
      recognition.abort();
    } catch {
      // Already stopped, or a browser that throws on abort; nothing to clean.
    }
  }

  function failSession(message: MessageKey): void {
    clearRestartTimer();
    activeRef.current = false;
    blockedRef.current = true;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    detach(recognition);
    startedAtRef.current = null;
    if (mountedRef.current) setElapsed(0);
    showNotice(null);
    patch({ listening: false, interim: '', error: message });
  }

  /**
   * Create one recognizer and attach the handlers. A new instance per attempt
   * (initial start, pause restart, language switch) keeps Chrome's state machine
   * from carrying a dead session into the next one.
   */
  function spawnRecognition(): void {
    if (typeof window === 'undefined') return;
    if (!supportedRef.current) {
      failSession(dictationStartErrorMessage(null, secureRef.current));
      return;
    }

    const Constructor = getRecognitionConstructor();
    if (!Constructor) {
      failSession('errors.dictationUnsupported');
      return;
    }

    detach(recognitionRef.current);

    const recognition = createRecognition(Constructor, langRef.current);
    /** When this instance began; used to tell a pause from a failing restart. */
    let instanceStartedAt = 0;
    recognition.onstart = () => {
      if (recognitionRef.current !== recognition) return;
      instanceStartedAt = Date.now();
      if (startedAtRef.current === null) startedAtRef.current = Date.now();
      patch({ listening: true, interim: '', error: null });
      // Phase 12 stops TTS on this event, so the app never transcribes itself.
      window.dispatchEvent(new Event(DICTATION_START_EVENT));
    };
    recognition.onresult = (event) => {
      if (recognitionRef.current !== recognition || !mountedRef.current) return;
      const { interim: interimText, final: finalText } = readRecognitionResults(event);

      setState((previous) => {
        const nextFinal = finalText
          ? appendTranscript(previous.final, finalText)
          : previous.final;
        const preview = interimText.replace(/\s+/g, ' ').trim();
        const nextInterim = preview
          ? preview.slice(-INTERIM_PREVIEW_LIMIT)
          : '';
        if (nextFinal === previous.final && nextInterim === previous.interim) {
          return previous;
        }
        return { ...previous, final: nextFinal, interim: nextInterim };
      });
    };
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return;
      const code = typeof event.error === 'string' && event.error ? event.error : 'unknown';
      if (!isTerminalDictationError(code)) {
        if (code === 'no-speech') patch({ error: null });
        else patch({ interim: '' });
        return;
      }
      failSession(
        dictationErrorMessage(code, secureRef.current) ??
          'errors.dictationStopped',
      );
    };
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      patch({ interim: '' });
      if (!activeRef.current || blockedRef.current) {
        patch({ listening: false });
        return;
      }
      // A session that ran for a while ended on a pause: restart at once.
      // One that dies straight after starting grows the backoff instead, so a
      // failing recognizer cannot be spun at four attempts a second.
      if (instanceStartedAt > 0 && Date.now() - instanceStartedAt >= 3000) {
        restartDelayRef.current = RESTART_BASE_MS;
      }
      queueRestart();
    };

    recognitionRef.current = recognition;

    try {
      recognition.start();
    } catch (error) {
      if (isInvalidStateError(error)) return; // Already starting; its events follow.
      recognitionRef.current = null;
      detach(recognition);
      activeRef.current = false;
      blockedRef.current = true;
      clearRestartTimer();
      startedAtRef.current = null;
      if (mountedRef.current) setElapsed(0);
      patch({
        listening: false,
        interim: '',
        error: dictationStartErrorMessage(error, secureRef.current),
      });
    }
  }

  /**
   * One restart per `end`, with a 250 ms → 2 s backoff. The timer re-checks the
   * session flags: a stop or a terminal error that happened while it was queued
   * wins, so a queued restart cannot resurrect a dead microphone.
   */
  function queueRestart(): void {
    if (typeof window === 'undefined') return;
    if (restartTimerRef.current !== null) return;
    if (!activeRef.current || blockedRef.current) return;

    const delay = restartDelayRef.current;
    restartDelayRef.current = Math.min(RESTART_MAX_MS, Math.round(delay * 1.6));

    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      if (!activeRef.current || blockedRef.current) return;
      if (!secureRef.current) {
        failSession(DICTATION_INSECURE_MESSAGE);
        return;
      }
      spawnRecognition();
    }, delay);
  }

  function beginSession(): void {
    if (typeof window === 'undefined' || !supportedRef.current) return;
    if (!secureRef.current) {
      patch({ error: DICTATION_INSECURE_MESSAGE });
      return;
    }
    if (activeRef.current) return;
    // A tap must not open the mic in a tab the reader has already left.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

    activeRef.current = true;
    blockedRef.current = false;
    restartDelayRef.current = RESTART_BASE_MS;
    startedAtRef.current = Date.now();
    if (mountedRef.current) setElapsed(0);
    showNotice(null);
    patch({ listening: true, interim: '', error: null });
    spawnRecognition();
  }

  function stopInternal(reason: StopReason): void {
    // Whichever effect cleanup runs first, an unmount must never set state.
    if (reason === 'unmount') mountedRef.current = false;
    clearRestartTimer();
    const wasActive = activeRef.current;
    activeRef.current = false;
    // A user stop clears the block: the next tap is allowed to ask again, which
    // is how a permission granted in browser settings is picked up.
    blockedRef.current = false;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    detach(recognition);
    startedAtRef.current = null;
    if (!wasActive) return;

    if (mountedRef.current) setElapsed(0);
    patch({ listening: false, interim: '' });

    if (reason === 'hidden') {
      showNotice('errors.dictationHidden');
    } else if (reason === 'tts') {
      showNotice('errors.dictationTts');
    } else {
      showNotice(null);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Lifecycle                                                         */
  /* ---------------------------------------------------------------- */

  // Registered before the listener effect so its cleanup runs first on unmount:
  // no state updates after the component is gone.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;

    // The read starts at mount, long before a human can reach the mic, and the
    // start itself stays inside the click's gesture (Safari requires that).
    // If a session somehow began first, its recognizer already has a language;
    // do not relabel the picker out from under it.
    void loadDictationLang().then((stored) => {
      if (cancelled || langTouchedRef.current || activeRef.current) return;
      const normalized = normalizeDictationLang(stored);
      if (!normalized || normalized === langRef.current) return;
      langRef.current = normalized;
      setLangState(normalized);
    });

    const onVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState !== 'hidden') return;
      if (!activeRef.current) return;
      stopInternal('hidden');
    };

    // A full navigation ends the document on `pagehide`; a client-side Astro
    // swap can leave this island alive into the next route. Either way the
    // microphone must not follow the reader.
    const onRouteChange = () => {
      if (!activeRef.current) return;
      stopInternal('route');
    };

    const onTtsState = (event: Event) => {
      const detail = (event as CustomEvent<{ speaking?: boolean }>).detail;
      if (!detail?.speaking) return;
      if (!activeRef.current) return;
      stopInternal('tts');
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onRouteChange);
    window.addEventListener('astro:before-swap', onRouteChange);
    window.addEventListener('rr:tts-state', onTtsState);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onRouteChange);
      window.removeEventListener('astro:before-swap', onRouteChange);
      window.removeEventListener('rr:tts-state', onTtsState);
      stopInternal('unmount');
    };
    // `supported` and the stop helper are stable for the hook's lifetime.
  }, [supported]);

  useEffect(() => {
    if (!state.listening || typeof window === 'undefined') return;
    const tick = () => {
      const startedAt = startedAtRef.current;
      if (startedAt === null) return;
      setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [state.listening]);

  /* ---------------------------------------------------------------- */
  /* Public API                                                        */
  /* ---------------------------------------------------------------- */

  const start = useCallback(() => {
    beginSession();
  }, []);

  const stop = useCallback(() => {
    stopInternal('user');
  }, []);

  const toggle = useCallback(() => {
    if (activeRef.current) stopInternal('user');
    else beginSession();
  }, []);

  const setLang = useCallback((next: string) => {
    const normalized = normalizeDictationLang(next);
    if (!normalized || normalized === langRef.current) return;
    langTouchedRef.current = true;
    langRef.current = normalized;
    setLangState(normalized);
    void saveDictationLang(normalized).catch((error: unknown) => {
      console.warn('[reading-room] Could not save settings[dictationLang].', error);
    });

    // A live session restarts on the new language without losing its clock, its
    // final text or the reader's intent to keep dictating.
    if (activeRef.current) {
      clearRestartTimer();
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      detach(recognition);
      spawnRecognition();
    }
  }, []);

  const dismissError = useCallback(() => {
    patch({ error: null });
  }, []);

  return {
    ...state,
    error: state.error as MessageKey | null,
    secure,
    elapsed,
    lang,
    notice,
    start,
    stop,
    toggle,
    setLang,
    dismissError,
  };
}


