/**
 * The karaoke caption band over the reading stage.
 *
 * It is mounted once by `/read/[id]` and stays hidden until the shared speech
 * controller starts. It deliberately does *not* import the controller: Astro
 * `client:only` islands may receive separate module copies, and a second
 * controller copy would own no reader. The band therefore listens to the
 * controller's window events and sends its two transport buttons back through
 * `rr:tts-command`. The Listen pane remains the full transport (voice, rate,
 * progress); this is only the reading surface's small control.
 *
 * The sentence is the guaranteed layer. Word timing is progressive
 * enhancement: `word === ''` (sentence fallback or an engine without
 * `onboundary`) renders the sentence with no `<mark>` at all.
 */
import { useCallback, useEffect, useState } from 'react';
import { useT } from '../../i18n';
import {
  TTS_CAPTION_BOUNDARY_EVENT,
  TTS_CAPTION_COMMAND_EVENT,
  TTS_CAPTION_STATE_EVENT,
  isCaptionVisible,
  splitCaptionBoundary,
  type TtsCaptionBoundaryDetail,
  type TtsCaptionCommandDetail,
  type TtsCaptionStateDetail,
  type TtsCaptionStatus,
  type TtsCommand,
} from '../../lib/tts/caption';
import './player.css';

function statusFromDetail(detail: TtsCaptionStateDetail | undefined): TtsCaptionStatus {
  if (detail) {
    if (
      detail.status === 'idle' ||
      detail.status === 'playing' ||
      detail.status === 'paused' ||
      detail.status === 'ended'
    ) {
      return detail.status;
    }
    // Older `{ speaking }` payloads keep working.
    if (detail.speaking === true) return 'playing';
  }
  return 'idle';
}

function normalizeBoundary(
  detail: TtsCaptionBoundaryDetail | undefined,
): TtsCaptionBoundaryDetail | null {
  if (!detail || typeof detail.sentence !== 'string' || !detail.sentence) return null;

  const partIndex = Number.isFinite(Number(detail.partIndex))
    ? Math.max(0, Math.floor(Number(detail.partIndex)))
    : 0;
  const charIndex = Number.isFinite(Number(detail.charIndex))
    ? Math.max(0, Math.floor(Number(detail.charIndex)))
    : 0;
  const charLength = Number.isFinite(Number(detail.charLength))
    ? Math.max(0, Math.floor(Number(detail.charLength)))
    : 0;

  return {
    partIndex,
    charIndex,
    charLength,
    word: typeof detail.word === 'string' ? detail.word : '',
    sentence: detail.sentence,
  };
}

function PauseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="6" y="5" width="4" height="14" fill="currentColor" />
      <rect x="14" y="5" width="4" height="14" fill="currentColor" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="6" y="6" width="12" height="12" fill="currentColor" />
    </svg>
  );
}

export default function SpeechCaption() {
  const { t } = useT();
  const [status, setStatus] = useState<TtsCaptionStatus>('idle');
  const [boundary, setBoundary] = useState<TtsCaptionBoundaryDetail | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onState = (event: Event): void => {
      const detail = (event as CustomEvent<TtsCaptionStateDetail | undefined>).detail;
      const next = statusFromDetail(detail);
      setStatus(next);
      if (!isCaptionVisible(next)) setBoundary(null);
    };

    const onBoundary = (event: Event): void => {
      const detail = (event as CustomEvent<TtsCaptionBoundaryDetail | undefined>).detail;
      const next = normalizeBoundary(detail);
      if (next) setBoundary(next);
    };

    window.addEventListener(TTS_CAPTION_STATE_EVENT, onState);
    window.addEventListener(TTS_CAPTION_BOUNDARY_EVENT, onBoundary);

    return () => {
      window.removeEventListener(TTS_CAPTION_STATE_EVENT, onState);
      window.removeEventListener(TTS_CAPTION_BOUNDARY_EVENT, onBoundary);
    };
  }, []);

  const send = useCallback((command: TtsCommand) => {
    try {
      window.dispatchEvent(
        new CustomEvent<TtsCaptionCommandDetail>(TTS_CAPTION_COMMAND_EVENT, {
          detail: { command },
        }),
      );
    } catch {
      // A missing CustomEvent only means the band cannot reach the queue.
    }
  }, []);

  const visible = isCaptionVisible(status);
  const slice = visible && boundary ? splitCaptionBoundary(boundary) : null;
  const sentence = visible && boundary ? boundary.sentence : '';

  return (
    <>
      {/*
        The only live region: its text changes when the sentence changes, not
        on every word boundary. The visible line is decorative duplication and
        is hidden from the accessibility tree.
      */}
      <p className="visually-hidden" aria-live="polite" aria-atomic="true">
        {sentence ? t('listen.captionAria', { sentence }) : ''}
      </p>

      {slice ? (
        <div
          className="speech-caption"
          data-status={status}
          role="group"
          aria-label={t('listen.captionLabel')}
        >
          <p className="speech-caption__line" aria-hidden="true">
            {slice.before}
            {slice.word ? <mark className="speech-caption__word">{slice.word}</mark> : null}
            {slice.after}
          </p>

          <div className="speech-caption__actions">
            <button
              type="button"
              className="speech-caption__button"
              aria-label={
                status === 'playing' ? t('listen.captionPause') : t('listen.captionResume')
              }
              onClick={() => send(status === 'playing' ? 'pause' : 'resume')}
            >
              {status === 'playing' ? <PauseIcon /> : <PlayIcon />}
            </button>
            <button
              type="button"
              className="speech-caption__button"
              aria-label={t('listen.captionStop')}
              onClick={() => send('stop')}
            >
              <StopIcon />
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
