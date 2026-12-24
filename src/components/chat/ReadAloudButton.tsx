/**
 * Read one chat answer aloud through the shared speech controller.
 *
 * The button is deliberately dumb about the queue: it arms plain text, then
 * mirrors the controller snapshot. A module-level owner id makes exactly one
 * answer the "speaking" one; starting another answer replaces the owner and the
 * controller stops the previous queue. Pausing keeps ownership so the same
 * button can resume, while Stop (or a long press) releases it.
 *
 * Text comes from the same Markdown source the bubble renders, stripped to
 * visible prose and capped at 8,000 characters. Voice/rate are the controller's
 * saved Listen settings; when no voice was chosen, the UI language chooses the
 * browser default. The tooltip always names the language that will speak, so a
 * mismatched voice is visible instead of silent.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { getLocale, useT } from '../../i18n';
import * as speech from '../../lib/tts/controller';
import { languageLabel } from '../../lib/tts/voices';
import './chat-speech.css';

/** Hard cap on one answer's spoken text. */
export const READ_ALOUD_MAX_CHARS = 8000;

/**
 * The visible prose of the chat's small Markdown dialect.
 *
 * It mirrors `Markdown.tsx`: headings, quotes, lists, fenced code, emphasis,
 * inline code and links all contribute their readable text; formatting
 * punctuation does not. Raw HTML is already visible text in that renderer, so
 * it is left alone rather than interpreted here.
 */
export function markdownToPlainText(source: string): string {
  if (typeof source !== 'string' || !source) return '';

  // Formatting markers are cheap to strip, but a hostile or oversized answer
  // should not make the click do seconds of regex work. The spoken result is
  // capped below regardless.
  const bounded =
    source.length > READ_ALOUD_MAX_CHARS * 4
      ? source.slice(0, READ_ALOUD_MAX_CHARS * 4)
      : source;
  const lines = bounded.replace(/\r\n?/g, '\n').split('\n');
  const visible: string[] = [];
  let fenced = false;

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    if (fenced) {
      if (/^```\s*$/.test(line)) {
        fenced = false;
        continue;
      }
      visible.push(line);
      continue;
    }
    if (/^```([\w+-]*)\s*$/.test(line)) {
      fenced = true;
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue;

    visible.push(
      line
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s?/, '')
        .replace(/^(?:[-*+]|\d+[.)])\s+/, ''),
    );
  }

  const plain = visible
    .join('\n')
    // Image syntax is inert in the renderer; its alt text is the visible copy.
    // The inner lengths are bounded so a hostile run of brackets cannot make
    // the click do quadratic regex work.
    .replace(/!\[([^\]\n]{0,500})\]\([^)\n]{0,2000}\)/g, '$1')
    .replace(/\[([^\]\n]{1,500})\]\([^)\n]{0,2000}\)/g, '$1')
    .replace(/`([^`\n]{1,2000})`/g, '$1')
    .replace(/\*\*([^*\n]{1,2000})\*\*/g, '$1')
    .replace(/(^|[^*])\*([^*\n]{1,2000})\*(?!\*)/g, '$1$2')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return plain.slice(0, READ_ALOUD_MAX_CHARS).trim();
}

/* -------------------------------------------------------------------------- */
/* One owner for the whole chat surface                                       */
/* -------------------------------------------------------------------------- */

let activeOwner: string | null = null;
const ownerListeners = new Set<() => void>();

function getActiveOwner(): string | null {
  return activeOwner;
}

function getServerOwner(): string | null {
  return null;
}

function setActiveOwner(next: string | null): void {
  if (activeOwner === next) return;
  activeOwner = next;
  for (const listener of Array.from(ownerListeners)) {
    try {
      listener();
    } catch {
      // One broken button must not leave the rest without a state.
    }
  }
}

function subscribeActiveOwner(listener: () => void): () => void {
  ownerListeners.add(listener);
  return () => {
    ownerListeners.delete(listener);
  };
}

/* -------------------------------------------------------------------------- */
/* Status-only subscription                                                   */
/* -------------------------------------------------------------------------- */

// A chat answer does not show sentence progress, so subscribing to the whole
// snapshot would re-render every button on every sentence. The status string is
// stable between real transport changes, which lets React bail out.
function getSpeechStatus() {
  return speech.getSnapshot().status;
}

function getServerSpeechStatus() {
  return 'idle' as const;
}

/* -------------------------------------------------------------------------- */
/* Icons                                                                      */
/* -------------------------------------------------------------------------- */

function Icon({ children, size = 13 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

function SpeakerIcon() {
  return (
    <Icon>
      <path d="M11 5 6.5 9H3v6h3.5L11 19V5Z" />
      <path d="M15 9.5a3.5 3.5 0 0 1 0 5" />
      <path d="M17.5 7a7 7 0 0 1 0 10" />
    </Icon>
  );
}

function PauseIcon() {
  return (
    <Icon>
      <path d="M8 5v14M16 5v14" strokeWidth="2.4" />
    </Icon>
  );
}

function StopIcon() {
  return (
    <Icon>
      <rect x="7" y="7" width="10" height="10" rx="1" fill="currentColor" stroke="none" />
    </Icon>
  );
}

/* -------------------------------------------------------------------------- */
/* Button                                                                     */
/* -------------------------------------------------------------------------- */

interface Props {
  /** Visible Markdown source; formatting is stripped before speaking. */
  text: string;
  /** Human label for this answer, used in the accessible name. */
  label: string;
  /** Stable e2e hook distinguishing a message from a task's final answer. */
  scope?: 'message' | 'task';
  className?: string;
}

export default function ReadAloudButton({
  text,
  label,
  scope = 'message',
  className,
}: Props) {
  const { t } = useT();
  const id = useId();
  // Stable for the life of the button; the capability does not change at runtime.
  const [supported] = useState<boolean>(speech.isSupported);

  const speechStatus = useSyncExternalStore(
    speech.subscribe,
    getSpeechStatus,
    getServerSpeechStatus,
  );
  const owner = useSyncExternalStore(
    subscribeActiveOwner,
    getActiveOwner,
    getServerOwner,
  );

  const active = owner === id;
  const status = active ? speechStatus : 'idle';
  const playing = status === 'playing';
  const paused = status === 'paused';
  const visibleState = playing ? 'speaking' : paused ? 'paused' : 'idle';
  const showStop = playing || paused;

  const pressTimer = useRef<number | null>(null);
  const longPressFired = useRef(false);
  const suppressClickUntil = useRef(0);

  const cancelLongPress = useCallback(() => {
    if (pressTimer.current === null) return;
    window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  }, []);

  // A natural finish releases the owner; an external stop leaves the owner
  // stale, which is harmless because the snapshot already reads idle. Read the
  // live status: a click in the paint/effect window may already have restarted
  // this button, and the old "ended" closure must not clear that new run.
  useEffect(() => {
    if (!active) return;
    if (speech.getSnapshot().status !== 'ended') return;
    setActiveOwner(null);
  }, [active, speechStatus]);

  // Leaving the view or switching answers must not leave the previous answer
  // talking. Only the owner may stop the queue; a sibling's unmount cannot.
  useEffect(
    () => () => {
      cancelLongPress();
      if (getActiveOwner() === id) {
        setActiveOwner(null);
        speech.stop();
      }
    },
    [cancelLongPress, id],
  );

  const start = useCallback(() => {
    const plain = markdownToPlainText(text);
    if (!plain || !/[\p{L}\p{N}]/u.test(plain)) return;

    const voice = speech.getVoice();
    const language = voice?.lang || getLocale();
    setActiveOwner(id);
    speech.speak(plain, {
      language,
      rate: speech.getRate(),
      voice,
    });
  }, [id, text]);

  const stop = useCallback(() => {
    cancelLongPress();
    // A stale long-press timer from another answer must never stop the queue
    // that a newer answer now owns.
    if (getActiveOwner() !== id) return;
    setActiveOwner(null);
    speech.stop();
  }, [cancelLongPress, id]);

  const toggle = useCallback(() => {
    // Read the live transport, not the last render: a fast second click must
    // resume a pause that React has not painted yet.
    const live = getActiveOwner() === id ? speech.getSnapshot().status : 'idle';
    if (live === 'playing') {
      speech.pause();
      return;
    }
    if (live === 'paused') {
      speech.resume();
      return;
    }
    start();
  }, [id, start]);

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    // A new press always starts clean, even if a previous long press left its
    // suppression behind without a synthetic click.
    longPressFired.current = false;
    suppressClickUntil.current = 0;
    if (!showStop) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    cancelLongPress();
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      longPressFired.current = true;
      stop();
    }, 550);
  };

  const onPointerUp = () => {
    cancelLongPress();
    if (!longPressFired.current) return;
    longPressFired.current = false;
    // The release synthesizes a click; swallow that one, not a later action.
    suppressClickUntil.current = Date.now() + 800;
  };

  const onClick = () => {
    if (longPressFired.current) {
      longPressFired.current = false;
      suppressClickUntil.current = 0;
      return;
    }
    if (Date.now() < suppressClickUntil.current) {
      suppressClickUntil.current = 0;
      return;
    }
    toggle();
  };

  if (!supported) return null;

  const voiceLanguage = languageLabel(speech.getVoice()?.lang || getLocale());
  const voiceText = t('chat.voiceLanguage', { language: voiceLanguage });
  const actionText = playing ? t('chat.readAloudPause') : t('chat.readAloud');
  const toggleAria = playing
    ? t('chat.readAloudPauseAria', { label })
    : t('chat.readAloudAria', { label });

  return (
    <div
      className={className ? `chat-speech ${className}` : 'chat-speech'}
      data-chat-speech="true"
      data-read-aloud-scope={scope}
      data-read-aloud-label={label}
    >
      <button
        type="button"
        className="chat-action chat-speech__toggle"
        data-read-aloud="toggle"
        data-read-aloud-toggle="true"
        data-read-aloud-state={visibleState}
        data-read-aloud-voice={voiceLanguage}
        aria-label={`${toggleAria}. ${voiceText}`}
        aria-pressed={showStop}
        title={`${actionText} · ${voiceText}`}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(event) => {
          if (showStop) event.preventDefault();
        }}
      >
        <span className="chat-speech__icon">
          {playing ? <PauseIcon /> : <SpeakerIcon />}
        </span>
        <span>{actionText}</span>
      </button>

      {showStop ? (
        <button
          type="button"
          className="chat-action chat-speech__stop"
          data-read-aloud="stop"
          data-read-aloud-stop="true"
          aria-label={t('chat.readAloudStopAria', { label })}
          title={t('chat.readAloudStop')}
          onClick={stop}
        >
          <span className="chat-speech__icon">
            <StopIcon />
          </span>
          <span>{t('chat.readAloudStop')}</span>
        </button>
      ) : null}
    </div>
  );
}
