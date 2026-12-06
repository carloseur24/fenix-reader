/**
 * Background music for the reader.
 *
 * One `<audio>` element, one looping playlist, no autoplay:
 *  - `public/music/tracks.json` is the only source of tracks. An empty array,
 *    a missing file or a malformed array are all valid states with a readable
 *    message — never a made-up track that 404s.
 *  - The track index, position and volume live in `settings.player` and are
 *    restored paused (browsers require a gesture before sound).
 *  - A track whose file is missing is skipped, not retried forever. When every
 *    track is broken the player says so once.
 *  - `rr:composer-focus` / `rr:composer-blur` and `rr:tts-state` duck the music
 *    to 25%; the original volume comes back on blur/finish.
 *  - `navigator.mediaSession` receives metadata and transport handlers so the
 *    phone lock screen can play, pause and skip.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { get, put, type SettingRecord } from '../../lib/db';
import { useT } from '../../i18n';

export interface MusicTrack {
  title: string;
  src: string;
  license?: string;
}

export interface MusicSettings {
  trackIndex: number;
  currentTime: number;
  volume: number;
}

export type MusicStatus = 'loading' | 'ready' | 'empty' | 'error';
export type EmptyReason = 'none' | 'missing' | 'invalid';

/** Fraction of the chosen volume kept while the composer or TTS is active. */
export const DUCK_LEVEL = 0.25;

const SETTINGS_KEY = 'player';
const DEFAULT_VOLUME = 0.5;
const SAVE_INTERVAL_MS = 5000;

function normalizeSrc(value: string): string | null {
  if (value.startsWith('/')) return value;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  // A bare filename is resolved against the music folder, where tracks.json
  // lives, so "piano.mp3" cannot accidentally become "/read/piano.mp3".
  const cleaned = value.replace(/^\.?\//, '').replace(/^music\//, '');
  return `/music/${cleaned}`;
}

function parseManifest(entries: unknown[]): MusicTrack[] {
  const tracks: MusicTrack[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const title = typeof record.title === 'string' ? record.title.trim() : '';
    const rawSrc = typeof record.src === 'string' ? record.src.trim() : '';
    const src = rawSrc ? normalizeSrc(rawSrc) : null;
    if (!title || !src) continue;

    const license =
      typeof record.license === 'string' && record.license.trim()
        ? record.license.trim()
        : undefined;

    tracks.push({ title, src, license });
  }

  return tracks;
}

function parseSettings(value: unknown): Partial<MusicSettings> {
  if (!value || typeof value !== 'object') return {};
  const record = value as Record<string, unknown>;
  const out: Partial<MusicSettings> = {};

  if (typeof record.trackIndex === 'number' && Number.isFinite(record.trackIndex)) {
    out.trackIndex = Math.max(0, Math.floor(record.trackIndex));
  }
  if (typeof record.currentTime === 'number' && Number.isFinite(record.currentTime)) {
    out.currentTime = Math.max(0, record.currentTime);
  }
  if (typeof record.volume === 'number' && Number.isFinite(record.volume)) {
    out.volume = Math.min(1, Math.max(0, record.volume));
  }

  return out;
}

export interface MusicPlayer {
  tracks: MusicTrack[];
  track: MusicTrack | null;
  index: number;
  status: MusicStatus;
  emptyReason: EmptyReason;
  playing: boolean;
  ducked: boolean;
  volume: number;
  /** iOS ignores `audio.volume`; the slider is disabled rather than lying. */
  volumeLocked: boolean;
  notice: string | null;
  error: string | null;
  blocked: boolean;
  toggle(): void;
  next(): void;
  previous(): void;
  retry(): void;
  setVolume(value: number): void;
  dismissNotice(): void;
}

export function useMusic(
  audioRef: RefObject<HTMLAudioElement | null>,
): MusicPlayer {
  const { t } = useT();
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [status, setStatus] = useState<MusicStatus>('loading');
  const [emptyReason, setEmptyReason] = useState<EmptyReason>('none');
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolumeState] = useState(DEFAULT_VOLUME);
  const [ducked, setDucked] = useState(false);
  const [volumeLocked, setVolumeLocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [settingsReady, setSettingsReady] = useState(false);

  const tracksRef = useRef<MusicTrack[]>([]);
  const indexRef = useRef(0);
  const playingRef = useRef(false);
  const volumeRef = useRef(DEFAULT_VOLUME);
  const brokenRef = useRef<Set<number>>(new Set());
  const expectedSrcRef = useRef<string | null>(null);
  const resumeAtRef = useRef(0);
  const restoredRef = useRef(false);
  const lastSaveRef = useRef(0);
  const volumeTimerRef = useRef(0);
  const pendingIndexRef = useRef(0);
  const pendingTimeRef = useRef(0);
  const composerFocusedRef = useRef(false);
  const ttsSpeakingRef = useRef(false);

  const markPlaying = useCallback((value: boolean) => {
    playingRef.current = value;
    setPlaying(value);
  }, []);

  const writeSettings = useCallback((value: MusicSettings) => {
    if (tracksRef.current.length === 0) return;
    lastSaveRef.current = Date.now();
    const row: SettingRecord<MusicSettings> = {
      key: SETTINGS_KEY,
      value,
      updatedAt: Date.now(),
    };
    void put('settings', row).catch(() => {
      // Storage full or blocked: playback still works for this session.
    });
  }, []);

  const saveState = useCallback(
    (position?: number) => {
      if (tracksRef.current.length === 0) return;
      const audio = audioRef.current;
      const current = position ?? audio?.currentTime ?? 0;
      writeSettings({
        trackIndex: indexRef.current,
        currentTime: Number.isFinite(current) ? Math.max(0, current) : 0,
        volume: volumeRef.current,
      });
    },
    [audioRef, writeSettings],
  );

  /**
   * Persist on pagehide/pause. Skip while a restored position is still waiting
   * for `loadedmetadata`, otherwise an unmount before metadata would overwrite
   * the saved position with 0.
   */
  const flush = useCallback(() => {
    if (resumeAtRef.current > 0) return;
    saveState();
  }, [saveState]);

  const handlePlayRejection = useCallback(
    (reason: unknown) => {
      const name = reason instanceof DOMException ? reason.name : '';
      if (name === 'NotAllowedError') {
        setBlocked(true);
        markPlaying(false);
        return;
      }
      // AbortError means the element changed source mid-play; not a failure.
      if (name === 'AbortError') return;
      setNotice(t('listen.playbackFailed'));
      markPlaying(false);
    },
    [markPlaying],
  );

  const playAudio = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audio.getAttribute('src')) return;
    setBlocked(false);
    try {
      const promise = audio.play();
      if (promise) void promise.catch(handlePlayRejection);
    } catch (reason) {
      handlePlayRejection(reason);
    }
  }, [audioRef, handlePlayRejection]);

  const loadTrack = useCallback(
    (
      nextIndex: number,
      options: { position?: number; autoplay?: boolean; persist?: boolean } = {},
    ) => {
      const audio = audioRef.current;
      const list = tracksRef.current;
      if (!audio || list.length === 0) return;

      const normalized =
        ((nextIndex % list.length) + list.length) % list.length;
      const track = list[normalized];

      indexRef.current = normalized;
      setIndex(normalized);
      resumeAtRef.current = Math.max(0, options.position ?? 0);
      expectedSrcRef.current = track.src;
      setError(null);

      try {
        audio.src = track.src;
        audio.load();
      } catch {
        markPlaying(false);
        setStatus('error');
        setError(
          t('listen.trackLoadFailed'),
        );
        return;
      }

      if (options.persist !== false) {
        writeSettings({
          trackIndex: normalized,
          currentTime: Math.max(0, options.position ?? 0),
          volume: volumeRef.current,
        });
      }

      if (options.autoplay) playAudio();
    },
    [audioRef, markPlaying, playAudio, writeSettings],
  );

  const findPlayable = useCallback(
    (start: number, direction: 1 | -1): number | null => {
      const list = tracksRef.current;
      if (list.length === 0) return null;

      for (let step = 1; step <= list.length; step += 1) {
        const candidate =
          (((start + direction * step) % list.length) + list.length) %
          list.length;
        if (!brokenRef.current.has(candidate)) return candidate;
      }

      return null;
    },
    [],
  );

  const handleAudioError = useCallback(() => {
    const audio = audioRef.current;
    const list = tracksRef.current;
    if (!audio || list.length === 0) return;

    // An error event can arrive after a newer source was loaded; ignore it.
    const attribute = audio.getAttribute('src');
    if (
      expectedSrcRef.current &&
      attribute &&
      attribute !== expectedSrcRef.current
    ) {
      return;
    }
    // A real media error leaves `audio.error` set; a stale event from the
    // previous source usually finds it cleared by the new load.
    if (!audio.error) return;

    const failed = indexRef.current;
    if (brokenRef.current.has(failed)) return;

    brokenRef.current.add(failed);
    const title = list[failed]?.title ?? t('listen.thisTrack');
    setNotice(t('listen.skippedTrack', { title }));

    const wasPlaying = playingRef.current;
    const candidate = findPlayable(failed, 1);

    if (candidate === null) {
      markPlaying(false);
      setStatus('error');
      setError(
        t('listen.noPlayableTracks'),
      );
      try {
        audio.pause();
      } catch {
        // Already stopped.
      }
      return;
    }

    loadTrack(candidate, { autoplay: wasPlaying, position: 0 });
  }, [audioRef, findPlayable, loadTrack, markPlaying]);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (audio.paused) {
      if (!audio.getAttribute('src')) {
        loadTrack(indexRef.current, { autoplay: true, position: 0 });
        return;
      }
      playAudio();
    } else {
      audio.pause();
    }
  }, [audioRef, loadTrack, playAudio]);

  const next = useCallback(() => {
    if (tracksRef.current.length === 0) return;
    const candidate = findPlayable(indexRef.current, 1);
    if (candidate === null) {
      setError(t('listen.noPlayableTracksLeft'));
      return;
    }
    loadTrack(candidate, { autoplay: playingRef.current, position: 0 });
  }, [findPlayable, loadTrack]);

  const previous = useCallback(() => {
    const audio = audioRef.current;
    if (tracksRef.current.length === 0) return;

    // Standard media behaviour: restart the track first, then go back.
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      saveState(0);
      return;
    }

    const candidate = findPlayable(indexRef.current, -1);
    if (candidate === null) return;
    loadTrack(candidate, { autoplay: playingRef.current, position: 0 });
  }, [audioRef, findPlayable, loadTrack, saveState]);

  const retry = useCallback(() => {
    brokenRef.current.clear();
    setError(null);
    setNotice(null);

    if (tracksRef.current.length === 0) {
      setStatus('empty');
      return;
    }

    setStatus('ready');
    loadTrack(0, { position: 0, autoplay: false, persist: true });
  }, [loadTrack]);

  const setVolume = useCallback(
    (value: number) => {
      const nextValue = Math.min(
        1,
        Math.max(0, Number.isFinite(value) ? value : 0),
      );
      volumeRef.current = nextValue;
      setVolumeState(nextValue);

      if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current);
      volumeTimerRef.current = window.setTimeout(() => {
        volumeTimerRef.current = 0;
        saveState();
      }, 400);
    },
    [saveState],
  );

  const dismissNotice = useCallback(() => setNotice(null), []);

  /* ---------------------------------------------------------------- */
  /* Manifest                                                          */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const response = await fetch('/music/tracks.json', { cache: 'no-store' });
        if (cancelled) return;

        if (!response.ok) {
          setStatus('empty');
          setEmptyReason('missing');
          return;
        }

        const text = await response.text();
        if (cancelled) return;

        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          setStatus('empty');
          setEmptyReason('invalid');
          return;
        }

        if (!Array.isArray(raw)) {
          setStatus('empty');
          setEmptyReason('invalid');
          return;
        }

        const parsed = parseManifest(raw);
        if (parsed.length === 0) {
          setStatus('empty');
          setEmptyReason(raw.length > 0 ? 'invalid' : 'none');
          return;
        }

        tracksRef.current = parsed;
        setTracks(parsed);
        // `ready` is published by the restore effect once the saved index and
        // position are known, so the first visible play button cannot start
        // track 1 while the database is still opening.
      } catch {
        if (cancelled) return;
        setStatus('empty');
        setEmptyReason('missing');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  /* ---------------------------------------------------------------- */
  /* Persisted track / position / volume                               */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const row = await get('settings', SETTINGS_KEY);
        const saved = parseSettings(row?.value);
        if (cancelled) return;

        if (typeof saved.volume === 'number') {
          volumeRef.current = saved.volume;
          setVolumeState(saved.volume);
        }
        if (typeof saved.trackIndex === 'number') {
          pendingIndexRef.current = saved.trackIndex;
        }
        if (typeof saved.currentTime === 'number') {
          pendingTimeRef.current = saved.currentTime;
        }
      } catch {
        // Defaults are fine when IndexedDB is unavailable.
      } finally {
        if (!cancelled) setSettingsReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  /* ---------------------------------------------------------------- */
  /* Audio element events                                              */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onPlay = () => {
      markPlaying(true);
      setBlocked(false);
      setError(null);
    };

    const onPause = () => {
      markPlaying(false);
      flush();
    };

    const onEnded = () => {
      const candidate = findPlayable(indexRef.current, 1);
      if (candidate === null) {
        markPlaying(false);
        return;
      }
      // The playlist loops. Continuing needs no new gesture: the reader
      // already started playback with one.
      loadTrack(candidate, { autoplay: true, position: 0 });
    };

    const onTimeUpdate = () => {
      if (Date.now() - lastSaveRef.current < SAVE_INTERVAL_MS) return;
      saveState();
    };

    const onLoadedMetadata = () => {
      const pending = resumeAtRef.current;
      if (pending <= 0) return;

      const duration = Number.isFinite(audio.duration) ? audio.duration : null;
      const target = duration
        ? Math.min(pending, Math.max(0, duration - 0.25))
        : pending;

      try {
        audio.currentTime = target;
        // Only drop the pending flag after a successful seek; if the element
        // refuses (rare), the next metadata event retries instead of losing it.
        resumeAtRef.current = 0;
      } catch {
        // Not seekable yet; the next load will try again from the saved time.
      }
    };

    const onError = () => handleAudioError();

    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('error', onError);

    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('error', onError);
    };
  }, [
    audioRef,
    findPlayable,
    flush,
    handleAudioError,
    loadTrack,
    markPlaying,
    saveState,
  ]);

  // Restore once, after both the manifest and the saved settings are known.
  useEffect(() => {
    if (restoredRef.current) return;
    if (!settingsReady || tracks.length === 0) return;

    restoredRef.current = true;

    // The reader already pressed play while storage was still opening: that
    // gesture wins over the saved position.
    if (playingRef.current) {
      setStatus('ready');
      return;
    }

    const target = Math.min(
      Math.max(pendingIndexRef.current, 0),
      tracks.length - 1,
    );
    setStatus('ready');
    loadTrack(target, {
      position: pendingTimeRef.current,
      autoplay: false,
      persist: false,
    });
  }, [loadTrack, settingsReady, tracks]);

  /* ---------------------------------------------------------------- */
  /* Ducking, volume, persistence on exit                              */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const effective = Math.min(
      1,
      Math.max(0, volume * (ducked ? DUCK_LEVEL : 1)),
    );

    try {
      audio.volume = effective;
    } catch {
      setVolumeLocked(true);
      return;
    }

    // iOS ignores the volume property (hardware buttons only). Report it once
    // so the slider is not a control that does nothing.
    const observed = Math.abs(audio.volume - effective) > 0.01;
    setVolumeLocked((current) => (current === observed ? current : observed));
  }, [audioRef, ducked, volume]);

  useEffect(() => {
    const sync = () => {
      const nextDucked = composerFocusedRef.current || ttsSpeakingRef.current;
      setDucked(nextDucked);
    };

    const onComposerFocus = () => {
      composerFocusedRef.current = true;
      sync();
    };

    const onComposerBlur = () => {
      composerFocusedRef.current = false;
      sync();
    };

    const onTtsState = (event: Event) => {
      const detail = (event as CustomEvent<{ speaking?: boolean }>).detail;
      ttsSpeakingRef.current = Boolean(detail?.speaking);
      sync();
    };

    window.addEventListener('rr:composer-focus', onComposerFocus);
    window.addEventListener('rr:composer-blur', onComposerBlur);
    window.addEventListener('rr:tts-state', onTtsState);

    return () => {
      window.removeEventListener('rr:composer-focus', onComposerFocus);
      window.removeEventListener('rr:composer-blur', onComposerBlur);
      window.removeEventListener('rr:tts-state', onTtsState);
    };
  }, []);

  useEffect(() => {
    const onPageHide = () => flush();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };

    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      if (volumeTimerRef.current) window.clearTimeout(volumeTimerRef.current);
      flush();
    };
  }, [flush]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  /* ---------------------------------------------------------------- */
  /* Media Session (lock screen / hardware keys)                       */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }

    const track = status === 'ready' ? tracks[index] : null;
    if (!track || typeof MediaMetadata === 'undefined') return;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.license
          ? `fenixReader · ${track.license}`
          : 'fenixReader',
        album: t('listen.backgroundMusic'),
      });
    } catch {
      // Metadata is a nicety; transport controls still work.
    }
  }, [index, status, tracks, t]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    try {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    } catch {
      // Some embedded browsers expose the session but not the setter.
    }
  }, [playing]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }

    const session = navigator.mediaSession;
    if (typeof session.setActionHandler !== 'function') return;

    const seekBy = (delta: number) => {
      const audio = audioRef.current;
      if (!audio) return;
      const max = Number.isFinite(audio.duration) ? audio.duration : Infinity;
      audio.currentTime = Math.min(Math.max(0, audio.currentTime + delta), max);
    };

    const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
      ['play', () => playAudio()],
      ['pause', () => audioRef.current?.pause()],
      ['nexttrack', () => next()],
      ['previoustrack', () => previous()],
      ['seekbackward', (details) => seekBy(-(details.seekOffset ?? 10))],
      ['seekforward', (details) => seekBy(details.seekOffset ?? 10)],
      [
        'seekto',
        (details) => {
          const audio = audioRef.current;
          if (!audio || typeof details.seekTime !== 'number') return;
          audio.currentTime = details.seekTime;
        },
      ],
      [
        'stop',
        () => {
          const audio = audioRef.current;
          if (!audio) return;
          audio.pause();
          audio.currentTime = 0;
        },
      ],
    ];

    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // The browser does not support that action; skip it.
      }
    }

    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // Already unregistered.
        }
      }
    };
  }, [audioRef, next, playAudio, previous]);

  return {
    tracks,
    track: tracks[index] ?? null,
    index,
    status,
    emptyReason,
    playing,
    ducked,
    volume,
    volumeLocked,
    notice,
    error,
    blocked,
    toggle,
    next,
    previous,
    retry,
    setVolume,
    dismissNotice,
  };
}
