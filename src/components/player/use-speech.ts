/**
 * React binding for the shared speech controller.
 *
 * The controller is a module singleton, so this hook never constructs an
 * engine: it subscribes to the controller's snapshot, forwards the transport
 * actions, and keeps the voice list for the picker. Unmounting the Listen pane
 * stops the shared queue; the controller itself survives for the next view.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import * as speech from '../../lib/tts/controller';
import {
  MAX_SPEECH_RATE,
  MIN_SPEECH_RATE,
  type SpeechSnapshot,
} from '../../lib/tts/speech';
import {
  dedupeVoices,
  pickDefaultVoice,
  speechLanguage,
} from '../../lib/tts/voices';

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
  const [supported] = useState<boolean>(speech.isSupported);
  const snapshot = useSyncExternalStore(
    speech.subscribe,
    speech.getSnapshot,
    speech.getServerSnapshot,
  );
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  // Restore the controller's saved settings when the pane remounts.
  const [rate, setRateState] = useState(() => speech.getRate());
  const [voiceURI, setVoiceURIState] = useState<string | null>(
    () => speech.getVoice()?.voiceURI ?? null,
  );

  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const autoVoiceRef = useRef(false);

  // Leaving the view stops the shared queue; never read in the background.
  useEffect(() => {
    if (!supported) return;
    return () => {
      speech.stop();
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

  // Pick a sensible voice once the list arrives, unless the controller already
  // holds a choice (a remount keeps the reader's selection).
  useEffect(() => {
    if (autoVoiceRef.current || voices.length === 0) return;
    autoVoiceRef.current = true;

    const existing = speech.getVoice();
    if (existing) {
      setVoiceURIState(existing.voiceURI);
      return;
    }

    const voice = pickDefaultVoice(voices, speechLanguage());
    if (!voice) return;
    speech.setVoice(voice);
    setVoiceURIState(voice.voiceURI);
  }, [voices]);

  const setText = useCallback((text: string) => {
    speech.setText(text);
  }, []);

  const play = useCallback(() => {
    speech.play();
  }, []);

  const pause = useCallback(() => {
    speech.pause();
  }, []);

  const stop = useCallback(() => {
    speech.stop();
  }, []);

  const setRate = useCallback((value: number) => {
    const next = Math.min(
      MAX_SPEECH_RATE,
      Math.max(MIN_SPEECH_RATE, Math.round(value * 10) / 10),
    );
    setRateState(next);
    speech.setRate(next);
  }, []);

  const setVoice = useCallback((uri: string | null) => {
    setVoiceURIState(uri);
    const voice = uri
      ? (voicesRef.current.find((item) => item.voiceURI === uri) ?? null)
      : null;
    speech.setVoice(voice);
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
