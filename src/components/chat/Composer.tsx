/**
 * The one composer in Ask: a textarea, Send, Stop, Cmd/Ctrl+Enter and one hint
 * line. It never blocks while a task runs: Send queues the next goal and the
 * hint shows how many goals are waiting.
 *
 * The focus/blur events are the Phase 12 contract: the music player ducks while
 * the composer owns the caret and always comes back on blur or unmount.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { SendIcon, StopIcon } from './icons';

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void | Promise<void>;
  onStop: () => void;
  running: boolean;
  queuedCount: number;
  disabled?: boolean;
  disabledReason?: string;
  placeholder?: string;
  /** Increment to move focus into the textarea (context prefill, focus jump). */
  focusToken?: number;
}

export default function Composer({
  value,
  onChange,
  onSend,
  onStop,
  running,
  queuedCount,
  disabled = false,
  disabledReason,
  placeholder,
  focusToken = 0,
}: Props) {
  const { t } = useT();
  const inputId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [sending, setSending] = useState(false);

  const resize = () => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, 168)}px`;
  };

  useEffect(resize, [value]);

  useEffect(() => {
    if (focusToken > 0) textareaRef.current?.focus();
  }, [focusToken]);

  useEffect(() => {
    const onFocus = () => window.dispatchEvent(new Event('rr:composer-focus'));
    const onBlur = () => window.dispatchEvent(new Event('rr:composer-blur'));
    const node = textareaRef.current;
    node?.addEventListener('focus', onFocus);
    node?.addEventListener('blur', onBlur);

    return () => {
      node?.removeEventListener('focus', onFocus);
      node?.removeEventListener('blur', onBlur);
      window.dispatchEvent(new Event('rr:composer-blur'));
    };
  }, []);

  const submit = () => {
    if (disabled || sending) return;
    const text = value.trim();
    if (!text) return;
    setSending(true);
    void Promise.resolve(onSend(text)).finally(() => setSending(false));
  };

  const hint = disabled
    ? disabledReason ?? t('ask.noBook')
    : running && queuedCount > 0
      ? queuedCount === 1
        ? t('ask.queuedOne')
        : t('ask.queuedMany', { count: queuedCount })
      : t('ask.sendHint');

  return (
    <div className="ask-composer">
      <label className="visually-hidden" htmlFor={inputId}>
        {t('ask.inputLabel')}
      </label>
      <textarea
        id={inputId}
        ref={textareaRef}
        className="ask-composer__input"
        value={value}
        rows={1}
        placeholder={placeholder ?? t('ask.placeholder')}
        disabled={disabled}
        spellCheck
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />

      <div className="ask-composer__row">
        <p className="ask-composer__hint">{hint}</p>
        <div className="ask-composer__actions">
          {running ? (
            <button
              type="button"
              className="ask-btn ask-btn--stop"
              onClick={onStop}
              aria-label={t('ask.stop')}
            >
              <StopIcon size={14} />
              <span>{t('ask.stop')}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="ask-btn ask-btn--primary"
            onClick={submit}
            disabled={disabled || sending || !value.trim()}
            aria-label={t('ask.send')}
          >
            <SendIcon size={14} />
            <span>{t('ask.send')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
