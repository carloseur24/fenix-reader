/**
 * React binding for `SpeechReader`.
 *
 * Owns the single reader instance for the mounted ListenPane, subscribes to the
 * browser's asynchronous voice list, and stops speech the moment dictation
 * starts (`rr:dictation-start`) so the app never transcribes its own reading.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_SPEECH_RATE,
  MIN_SPEECH_RATE,
  SpeechReader,
  type SpeechSnapshot,
} from '../../lib/tts/speech';
import {
  dedupeVoices,
  pickDefaultVoice,
  speechLanguage,
  speechSupported,
} from '../../lib/tts/voices';

const EMPTY_SNAPSHOT: SpeechSnapshot = {
  status: 'idle',
  sentence: 0,
  sentenceCount: 0,
  error: null,
};

export interface UseSpeechResult {
  supported: boolean;
  snapshot: SpeechSnapshot;
  voices: SpeechSynthesisVoice[];
  rate: number;
  voiceURI: string | null;
  setText(text: string): void;
  play(): void;
  pause(): void;
  stop(): void;
  setRate(rate: number): void;
  setVoice(uri: string | null): void;
}

export function useSpeech(): UseSpeechResult {
  // Stable for the life of the pane; the capability does not change at runtime.
  const [supported] = useState<boolean>(speechSupported);
  const [snapshot, setSnapshot] = useState<SpeechSnapshot>(EMPTY_SNAPSHOT);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [rate, setRateState] = useState(1);
  const [voiceURI, setVoiceURIState] = useState<string | null>(null);

  const engineRef = useRef<SpeechReader | null>(null);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const textRef = useRef('');
  const autoVoiceRef = useRef(false);

  useEffect(() => {
    if (!supported) return;

    const engine = new SpeechReader({
      language: speechLanguage(),
      onUpdate: setSnapshot,
    });
    engineRef.current = engine;

    // Re-apply text captured before the engine existed (effect order on mount).
    if (textRef.current) engine.setText(textRef.current);

    const onDictationStart = () => engine.stop();
    window.addEventListener('rr:dictation-start', onDictationStart);

    return () => {
      window.removeEventListener('rr:dictation-start', onDictationStart);
      engine.dispose();
      engineRef.current = null;
    };
  }, [supported]);

  useEffect(() => {
    if (!supported) return;

    let cancelled = false;
    const synth = window.speechSynthesis;

    const sync = () => {
      if (cancelled) return;
      let list: SpeechSynthesisVoice[] = [];
      try {
        list = synth.getVoices();
      } catch {
        // Some embedded browsers expose speechSynthesis but not the voices.
      }
      const next = dedupeVoices(list);
      voicesRef.current = next;
      setVoices(next);
    };

    sync();
    const canListen = typeof synth.addEventListener === 'function';
    if (canListen) synth.addEventListener('voiceschanged', sync);
    else synth.onvoiceschanged = sync;

    // Chromium populates the list asynchronously; `voiceschanged` is not fired
    // on every platform, so probe a few times and then leave it alone.
    const timers = [300, 1200, 3000].map((delay) =>
      window.setTimeout(sync, delay),
    );

    return () => {
      cancelled = true;
      if (canListen) synth.removeEventListener('voiceschanged', sync);
      else synth.onvoiceschanged = null;
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [supported]);

  // Pick a sensible voice once the list arrives, unless the reader has chosen.
  useEffect(() => {
    if (autoVoiceRef.current || voiceURI || voices.length === 0) return;
    autoVoiceRef.current = true;
    const voice = pickDefaultVoice(voices, speechLanguage());
    if (!voice) return;
    setVoiceURIState(voice.voiceURI);
    engineRef.current?.setVoice(voice);
  }, [voices, voiceURI]);

  const setText = useCallback((text: string) => {
    textRef.current = text;
    engineRef.current?.setText(text);
  }, []);

  const play = useCallback(() => {
    engineRef.current?.play();
  }, []);

  const pause = useCallback(() => {
    engineRef.current?.pause();
  }, []);

  const stop = useCallback(() => {
    engineRef.current?.stop();
  }, []);

  const setRate = useCallback((value: number) => {
    const next = Math.min(
      MAX_SPEECH_RATE,
      Math.max(MIN_SPEECH_RATE, Math.round(value * 10) / 10),
    );
    setRateState(next);
    engineRef.current?.setRate(next);
  }, []);

  const setVoice = useCallback((uri: string | null) => {
    setVoiceURIState(uri);
    const voice = uri
      ? (voicesRef.current.find((item) => item.voiceURI === uri) ?? null)
      : null;
    engineRef.current?.setVoice(voice);
  }, []);

  return {
    supported,
    snapshot,
    voices,
    rate,
    voiceURI,
    setText,
    play,
    pause,
    stop,
    setRate,
    setVoice,
  };
}
