/**
 * One legacy chat message. Bubbles are only used for messages without a
 * `taskId` (or whose task is no longer loaded); agent answers live in the task
 * card. User text is rendered verbatim, assistant text goes through the safe
 * Markdown renderer.
 *
 * Citation markers are parsed out before Markdown sees them, the grounded
 * artifact ids become "Grounded in" chips, and every completed assistant
 * message carries "Save as note". A selection quote renders above the user
 * goal, and a fast define/translate answer carries a "Fast" badge.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage } from '../../lib/contracts';
import { formatDuration } from '../../lib/agent';
import { resolveBookId } from '../../lib/navigation';
import { loadOutline, type StudyOutline } from '../../lib/study';
import { artifactTagsFromAnswer } from '../../lib/study/artifacts-context';
import Markdown from './Markdown';
import ReadAloudButton from './ReadAloudButton';
import CitationChips from './study/CitationChips';
import MessageRefs from './bridge/MessageRefs';
import SaveAnswerButton from './bridge/SaveAnswerButton';
import { bookIdFromThread, splitAnswer } from './bridge/markers';
import { useT } from '../../i18n';
import './bridge/bridge.css';
import { CheckIcon, CopyIcon } from './icons';

interface Props {
  message: ChatMessage;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }

  try {
    const node = document.createElement('textarea');
    node.value = text;
    node.setAttribute('readonly', '');
    node.style.position = 'fixed';
    node.style.top = '-1000px';
    node.style.opacity = '0';
    document.body.appendChild(node);
    node.select();
    const copied = document.execCommand('copy');
    node.remove();
    return copied;
  } catch {
    return false;
  }
}

export default function MessageBubble({ message }: Props) {
  const { t } = useT();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [outline, setOutline] = useState<StudyOutline | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const assistant = message.role === 'assistant';
  const bookId = bookIdFromThread(message.threadId);
  // Stored rows are untrusted: an old or hand-edited row may carry a malformed
  // optional field. Render the quote only when it has text, and the badge only
  // for a known quick kind.
  const selection = message.selection;
  const selectionText =
    selection && typeof selection.text === 'string' ? selection.text.trim() : '';
  const quick =
    message.quick &&
    (message.quick.kind === 'define' || message.quick.kind === 'translate')
      ? message.quick
      : null;
  const quickLatency = quick ? formatDuration(quick.latencyMs) : '';
  const parts = useMemo(() => splitAnswer(message.content), [message.content]);
  // `[N1]`/`[B9]` are model claims, not verified groundings. Show them as
  // low-trust codes; only `message.refs` (reader-forced) gets the grounded UI.
  const modelTags = useMemo(
    () => (assistant ? artifactTagsFromAnswer(message.content) : []),
    [assistant, message.content],
  );

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!assistant || !bookId) {
      setOutline(null);
      return undefined;
    }
    let cancelled = false;
    loadOutline(bookId)
      .then((stored) => {
        if (!cancelled) setOutline(stored);
      })
      .catch(() => {
        // The chips become inert; the message is still readable.
      });
    return () => {
      cancelled = true;
    };
  }, [assistant, bookId]);

  const copy = async () => {
    // Copy the clean prose: a clipboard with `[ch 3 · §Title]` in it is noise.
    // A user's own words are never marker-stripped.
    const ok = await copyText(assistant ? parts.body || message.content : message.content);
    setCopyState(ok ? 'copied' : 'failed');
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopyState('idle'), 1600);
  };

  return (
    <article
      className={`chat-msg ${assistant ? 'chat-msg--assistant' : 'chat-msg--user'}`}
      data-message-id={message.id}
      data-message-role={message.role}
      data-quick={quick ? 'true' : undefined}
      data-quick-kind={quick?.kind}
    >
      <header className="chat-msg__head">
        <span className="chat-msg__label">{assistant ? t('chat.companion') : t('chat.you')}</span>
        {quick ? (
          <span
            className="ask-chip ask-chip--page chat-fast"
            title={t('ask.fastTitle')}
            data-quick-badge="true"
          >
            {t('ask.fastBadge')}
            {quickLatency ? (
              <span className="chat-fast__time">{quickLatency}</span>
            ) : null}
          </span>
        ) : null}
      </header>

      <div className="chat-msg__body">
        {selectionText ? (
          <blockquote
            className="chat-quote"
            dir="auto"
            title={selectionText}
            data-message-selection="true"
          >
            <span className="visually-hidden">{t('ask.quoteLabel')}: </span>
            {selectionText}
          </blockquote>
        ) : null}

        {assistant ? (
          message.content ? (
            <>
              <Markdown text={parts.body} />
              {Boolean(bookId) && bookId === resolveBookId('') && parts.citations.length > 0 ? (
                <CitationChips bookId={bookId} outline={outline} citations={parts.citations} />
              ) : null}
              {modelTags.length > 0 ? (
                <div
                  className="study-sources study-sources--model"
                  role="group"
                  aria-label={t('ask.modelCited')}
                >
                  <span className="study-sources__label">{t('ask.modelCited')}</span>
                  {modelTags.map((tag) => (
                    <span
                      key={tag}
                      className="study-cite study-cite--model"
                      title={t('ask.modelCitedTitle')}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
              {message.refs && message.refs.length > 0 ? (
                <MessageRefs bookId={bookId} refs={message.refs} />
              ) : null}
            </>
          ) : (
            <p className="chat-msg__wait" aria-label={t('chat.waiting')}>
              <span />
              <span />
              <span />
            </p>
          )
        ) : (
          <p className="chat-msg__plain">{message.content}</p>
        )}
      </div>

      <footer className="chat-msg__actions">
        <button
          type="button"
          className="chat-action"
          onClick={() => void copy()}
          aria-label={copyState === 'copied' ? t('chat.copied') : t('chat.copyMessage')}
        >
          {copyState === 'copied' ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
          <span>
            {copyState === 'copied'
              ? t('chat.copied')
              : copyState === 'failed'
                ? t('chat.copyFailed')
                : t('chat.copy')}
          </span>
        </button>

        {assistant && parts.body.trim() ? (
          <ReadAloudButton
            text={parts.body}
            label={t('chat.companion')}
            scope="message"
          />
        ) : null}

        {assistant && parts.body.trim() ? (
          <SaveAnswerButton bookId={bookId} message={message} />
        ) : null}
      </footer>
    </article>
  );
}
