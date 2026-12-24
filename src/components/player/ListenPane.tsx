/**
 * LISTEN — read the open chapter with the browser's own speech synthesis.
 *
 * This is a study view, not part of the music player. It talks to
 * `useSpeech()` and the frozen `ReaderHandle` and nothing else:
 *
 *   <ListenPane bookId={bookId} />
 *
 * Text comes from `ReaderHandle.getChapterText()`, never from a second EPUB
 * parse. The chapter label comes from the study outline, which is the only
 * place that knows a TOC title; when there is no outline the pane says
 * "Current chapter" instead of inventing a name.
 *
 * "Read from here" re-reads the chapter at the reader's current position and
 * starts playback. The frozen handle exposes the chapter's text, not a
 * character offset, so playback starts at the beginning of that chapter; the
 * action exists to pick up the reader's *current* chapter instead of resuming
 * a queue armed before the reader moved on.
 *
 * Speech is one utterance per sentence (long sentences are cut at ~180 chars),
 * queued one at a time. That is what lets Pause resume on the same sentence and
 * keeps Chrome's ~15 s utterance limit out of the picture. The queue itself is
 * the shared controller (`src/lib/tts/controller.ts`), so Listen and any other
 * read-aloud surface can never speak over each other.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useReaderHandle } from '../epub/reader-context';
import { voiceLabel } from '../../lib/tts/voices';
import {
  MAX_SPEECH_RATE,
  MIN_SPEECH_RATE,
} from '../../lib/tts/speech';
import {
  currentChapter,
  loadOutline,
  type StudyOutline,
} from '../../lib/study/outline';
import type { ReaderHandle, ReaderLocation } from '../../lib/contracts';
import { useSpeech } from './use-speech';
import { useT } from '../../i18n';
import './player.css';

interface Props {
  bookId: string;
}

/** A chapter as both the outline and the reader location understand it. */
interface ChapterPoint {
  number: number;
  label: string;
  /** EPUB spine section holding the chapter; null when the outline omits it. */
  spine: number | null;
}

function chapterFor(
  outline: StudyOutline | null,
  location: ReaderLocation | null,
): ChapterPoint | null {
  const entry = currentChapter(outline, location);
  if (!entry) return null;
  return {
    number: entry.number,
    label: entry.label,
    spine: typeof entry.spineIndex === 'number' ? entry.spineIndex : null,
  };
}

function chapterAt(
  handle: ReaderHandle,
  outline: StudyOutline | null,
): ChapterPoint | null {
  let location: ReaderLocation | null = null;
  try {
    location = handle.getLocation();
  } catch {
    return null;
  }
  return chapterFor(outline, location);
}

/** Two locations inside one spine section read the same chapter text. */
function sameChapter(a: ChapterPoint, b: ChapterPoint): boolean {
  if (a.spine !== null && b.spine !== null) return a.spine === b.spine;
  return a.number === b.number;
}

export default function ListenPane({ bookId }: Props) {
  const { t } = useT();
  const handle = useReaderHandle();
  const speech = useSpeech();
  const [chapterText, setChapterText] = useState('');
  const [chapter, setChapter] = useState<ChapterPoint | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const requestRef = useRef(0);
  const handleRef = useRef(handle);
  const outlineRef = useRef<StudyOutline | null>(null);
  const loadedLocationRef = useRef<ReaderLocation | null>(null);
  handleRef.current = handle;
  const hasHandle = Boolean(handle);

  const { setText, play, pause, stop, setVoice } = speech;

  const loadChapter = useCallback(async (): Promise<string | null> => {
    const current = handleRef.current;
    if (!current) {
      requestRef.current += 1;
      setChapterText('');
      setChapter(null);
      setLoadError(false);
      setLoading(false);
      setLoaded(false);
      stop();
      setText('');
      return null;
    }

    const request = ++requestRef.current;
    setLoading(true);
    setLoadError(false);
    // Drop the old chapter's queue immediately; a failed load must not leave
    // the old chapter's text armed for Play. This is a direct engine call, not
    // a state effect, so a fast successful load cannot race an empty-text
    // effect that would halt the new playback.
    stop();
    setText('');

    // Capture the location before the read so the label cannot drift while a
    // slow chapter read finishes.
    let startLocation: ReaderLocation | null = null;
    try {
      startLocation = current.getLocation();
    } catch {
      // No location yet; the outline fallback still works.
    }
    loadedLocationRef.current = startLocation;

    try {
      const text = await current.getChapterText();
      if (request !== requestRef.current) return null;
      const value = typeof text === 'string' ? text : '';
      setChapterText(value);
      // Arm the engine before `loading` turns false, so Play cannot be pressed
      // in the frame between "ready" and the state effect that sets the text.
      setText(value);
      setChapter(chapterFor(outlineRef.current, startLocation));
      return value;
    } catch {
      if (request !== requestRef.current) return null;
      setChapterText('');
      setChapter(null);
      setLoadError(true);
      return null;
    } finally {
      if (request === requestRef.current) {
        setLoading(false);
        setLoaded(true);
      }
    }
  }, [setText, stop]);

  // The TOC outline names the chapter. Read it on its own so a slow storage
  // read can never hold up the audio; when it arrives, refresh the label for
  // the location the current chapter text was loaded from.
  useEffect(() => {
    let cancelled = false;
    outlineRef.current = null;
    loadedLocationRef.current = null;

    void loadOutline(bookId)
      .then((outline) => {
        if (cancelled) return;
        outlineRef.current = outline;
        const location = loadedLocationRef.current;
        if (location) setChapter(chapterFor(outline, location));
      })
      .catch(() => {
        // The fallback label is honest enough.
      });

    return () => {
      cancelled = true;
    };
  }, [bookId]);

  useEffect(() => {
    void loadChapter();
    return () => {
      // Invalidate an in-flight chapter read when the pane unmounts or the
      // book/handle changes, so a late promise cannot overwrite the new state.
      requestRef.current += 1;
    };
  }, [loadChapter, bookId, hasHandle]);

  // Every text change (first load, reload, book change) rebuilds the queue.
  useEffect(() => {
    setText(chapterText);
  }, [chapterText, setText]);

  // A voice list can change while the pane is open (voiceschanged, a headset
  // disconnecting). Never leave the select pointing at a voice it cannot show.
  // Wait for the asynchronous list before clearing a restored selection.
  useEffect(() => {
    if (!speech.voiceURI) return;
    if (speech.voices.length === 0) return;
    if (speech.voices.some((voice) => voice.voiceURI === speech.voiceURI)) return;
    setVoice(null);
  }, [speech.voiceURI, speech.voices, setVoice]);

  // Leaving the view or switching books stops speech; never reads in the
  // background after the reader has moved on.
  useEffect(() => {
    return () => stop();
  }, [bookId, stop]);

  const resolveHere = useCallback((): ChapterPoint | null => {
    const current = handleRef.current;
    if (!current) return null;
    return chapterAt(current, outlineRef.current);
  }, []);

  const readFromHere = useCallback(() => {
    void (async () => {
      const text = await loadChapter();
      if (!text || !text.trim()) return;
      setText(text);
      play();
    })();
  }, [loadChapter, play, setText]);

  const { status, sentence, sentenceCount, error } = speech.snapshot;

  const toggle = useCallback(() => {
    if (status === 'playing') {
      pause();
      return;
    }

    // The rail stays mounted while the reader moves. If the visible chapter is
    // no longer the queued one, re-arm before speaking instead of reading the
    // previous chapter from memory.
    const here = resolveHere();
    if (here && (!chapter || !sameChapter(here, chapter))) {
      readFromHere();
      return;
    }

    play();
  }, [chapter, pause, play, readFromHere, resolveHere, status]);

  const canConfigure = speech.supported && hasHandle;
  const emptyChapter =
    hasHandle &&
    loaded &&
    !loading &&
    !loadError &&
    chapterText.trim().length === 0;
  const canPlay =
    canConfigure &&
    !loading &&
    !loadError &&
    !emptyChapter &&
    chapterText.trim().length > 0;

  let statusLine = '';
  let statusAlert = false;

  if (!speech.supported) {
    statusLine = t('listen.noSpeechSupport');
  } else if (!hasHandle) {
    statusLine = t('listen.openEpub');
  } else if (loadError) {
    statusLine = t('listen.loadError');
    statusAlert = true;
  } else if (loading || !loaded) {
    statusLine = t('listen.readingChapter');
  } else if (emptyChapter) {
    statusLine = t('listen.emptyChapter');
  } else if (error) {
    statusLine = t(error);
    statusAlert = true;
  } else if (status === 'playing') {
    statusLine = t('listen.readingAloud');
  } else if (status === 'paused') {
    statusLine = t('listen.paused');
  } else if (status === 'ended') {
    statusLine = t('listen.finished');
  } else if (speech.voices.length === 0) {
    statusLine = t('listen.noVoices');
  } else {
    statusLine = t('listen.ready');
  }

  const positionLabel =
    status === 'idle'
      ? sentenceCount > 0
        ? t(
            sentenceCount === 1 ? 'listen.sentencesReadyOne' : 'listen.sentencesReady',
            {
              count: sentenceCount,
              sentences: t(
                sentenceCount === 1
                  ? 'listen.sentenceSingular'
                  : 'listen.sentencePlural',
              ),
            },
          )
        : t('listen.nothingQueued')
      : status === 'ended'
        ? t(
            sentenceCount === 1
              ? 'listen.finishedSentencesOne'
              : 'listen.finishedSentences',
            {
              count: sentenceCount,
              sentences: t(
                sentenceCount === 1
                  ? 'listen.sentenceSingular'
                  : 'listen.sentencePlural',
              ),
            },
          )
        : t('listen.sentenceOf', { sentence, count: sentenceCount });

  const playLabel =
    status === 'playing'
      ? t('listen.pause')
      : status === 'paused'
        ? t('listen.resume')
        : status === 'ended'
          ? t('listen.readAgain')
          : t('listen.play');

  return (
    <section
      className="listen"
      aria-label={t('listen.sectionLabel')}
      data-view="listen"
      data-book-id={bookId}
      data-listen-status={status}
    >
      <header className="listen__head">
        <h3 className="listen__title">{t('listen.title')}</h3>
        {hasHandle ? (
          <p
            className="listen__chapter"
            title={chapter?.label ?? t('listen.chapterFallback')}
          >
            {chapter?.label ?? t('listen.chapterFallback')}
          </p>
        ) : null}
      </header>

      <p
        className={
          statusAlert
            ? 'listen__status listen__status--alert'
            : 'listen__status'
        }
        role={statusAlert ? 'alert' : 'status'}
      >
        {statusLine}
      </p>

      {canConfigure ? (
        <>
          <div className="listen__controls">
            <button
              type="button"
              className="listen__play"
              onClick={toggle}
              disabled={!canPlay}
              aria-label={t('listen.playChapterAria', { action: playLabel })}
            >
              {status === 'playing' ? (
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  focusable="false"
                >
                  <rect x="6" y="5" width="4" height="14" fill="currentColor" />
                  <rect x="14" y="5" width="4" height="14" fill="currentColor" />
                </svg>
              ) : (
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
                </svg>
              )}
              {playLabel}
            </button>

            <button
              type="button"
              className="listen__read"
              onClick={readFromHere}
            >
              {t('listen.readFromHere')}
            </button>
          </div>

          <p className="listen__position">
            <span>{positionLabel}</span>
            <span>{speech.rate.toFixed(1)}×</span>
          </p>

          <progress
            className="listen__progress"
            max={Math.max(1, sentenceCount)}
            value={status === 'idle' ? 0 : sentence}
            aria-label={t('listen.progressAria')}
          />

          {speech.voices.length > 0 ? (
            <div className="listen__field">
              <label className="listen__label" htmlFor="listen-voice">
                {t('listen.voice')}
              </label>
              <select
                id="listen-voice"
                className="listen__select"
                value={speech.voiceURI ?? ''}
                onChange={(event) => setVoice(event.target.value || null)}
              >
                <option value="">{t('listen.browserDefault')}</option>
                {speech.voices.map((voice) => (
                  <option
                    key={`${voice.voiceURI || voice.name}-${voice.lang}`}
                    value={voice.voiceURI}
                  >
                    {voiceLabel(voice)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="listen__field">
            <label className="listen__label" htmlFor="listen-rate">
              {t('listen.speed')}
            </label>
            <div className="listen__rate">
              <input
                id="listen-rate"
                type="range"
                min={MIN_SPEECH_RATE}
                max={MAX_SPEECH_RATE}
                step="0.1"
                value={speech.rate}
                onChange={(event) => speech.setRate(Number(event.target.value))}
              />
              <output htmlFor="listen-rate">{speech.rate.toFixed(1)}×</output>
            </div>
          </div>

          <p className="listen__hint">{t('listen.hint')}</p>
        </>
      ) : null}
    </section>
  );
}
