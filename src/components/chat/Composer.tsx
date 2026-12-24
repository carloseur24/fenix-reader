/**
 * The one composer in Ask: a textarea, Send, Stop, dictation, Cmd/Ctrl+Enter
 * and one hint line. It never blocks while a task runs: Send queues the next
 * goal and the hint shows how many goals are waiting.
 *
 * Dictation reuses the Notes recognizer (`useDictation`) instead of opening a
 * second one. Only committed (`isFinal`) words become part of the draft; the
 * live line is a preview the composer never sends. The reader edits and
 * sends by hand — silence, a final result or the mic itself never sends. The
 * session stops on send, unmount, a hidden tab, a route change or a terminal
 * recognizer error.
 *
 * The focus/blur events are the Phase 12 contract: the music player ducks while
 * the composer owns the caret and always comes back on blur or unmount.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '../../i18n';
import {
  DICTATION_INSECURE_MESSAGE,
  DICTATION_UNSUPPORTED_HINT,
  dictationLangOptions,
  useDictation,
} from '../../lib/voice';
import { SendIcon, StopIcon } from './icons';
import './dictation.css';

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
  /** A short extra hint (e.g. the `@group` mention hint), joined to the base. */
  hintSuffix?: string;
  /** Increment to move focus into the textarea (context prefill, focus jump). */
  focusToken?: number;
}

function MicGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="6" y="1.5" width="4" height="7.5" rx="2" />
      <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2.5M5.5 14.5h5" />
    </svg>
  );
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
  hintSuffix,
  focusToken = 0,
}: Props) {
  const { t } = useT();
  const inputId = useId();
  const langId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [sending, setSending] = useState(false);
  const dictation = useDictation();

  /** The latest controlled value, for effects that append a dictated delta. */
  const valueRef = useRef(value);
  /** How much of the session's final buffer already reached the draft. */
  const committedRef = useRef(0);

  const resize = () => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(node.scrollHeight, 168)}px`;
  };

  useEffect(resize, [value]);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  // Append only new final words, at the end of the draft, with one separating
  // space. The guard counter means an edit, a re-render or StrictMode's double
  // effect can never insert the same chunk twice. Text that lands while a send
  // is in flight is dropped, not written into the cleared composer.
  useEffect(() => {
    const final = dictation.final;
    if (final.length <= committedRef.current) {
      committedRef.current = final.length;
      return;
    }

    const addition = final.slice(committedRef.current).replace(/^\s+/, '');
    committedRef.current = final.length;
    if (!addition || sending) return;

    const current = valueRef.current;
    const separator = current.length > 0 && !/\s$/.test(current) ? ' ' : '';
    const next = `${current}${separator}${addition}`;
    // Hold the pending text immediately: a second final chunk can land before
    // the parent has rendered this append, and it must not overwrite the first.
    valueRef.current = next;
    onChange(next);
  }, [dictation.final, onChange, sending]);

  useEffect(() => {
    if (focusToken > 0) textareaRef.current?.focus();
  }, [focusToken]);

  // A composer that cannot accept text must not keep the microphone open.
  useEffect(() => {
    if (disabled) dictation.stop();
  }, [disabled, dictation.stop]);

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

  const dictationReason = !dictation.secure
    ? DICTATION_INSECURE_MESSAGE
    : !dictation.supported
      ? DICTATION_UNSUPPORTED_HINT
      : null;
  const micLabel = dictation.listening
    ? t('chat.dictationStop')
    : t('chat.dictationStart');
  const langOptions = dictationLangOptions(dictation.lang);

  const submit = () => {
    if (disabled || sending) return;
    const text = value.trim();
    if (!text) return;
    // Sending ends dictation before the request starts, so a provider failure
    // can never leave a live microphone behind.
    dictation.stop();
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
  const fullHint = !disabled && hintSuffix ? `${hint} · ${hintSuffix}` : hint;

  return (
    <div
      className="ask-composer"
      data-chat-dictation="true"
      data-dictation-state={
        dictation.error ? 'error' : dictation.listening ? 'listening' : 'idle'
      }
      data-dictation-supported={dictation.supported ? 'true' : 'false'}
    >
      <label className="visually-hidden" htmlFor={inputId}>
        {t('ask.inputLabel')}
      </label>
      <textarea
        id={inputId}
        ref={textareaRef}
        className="ask-composer__input"
        data-chat-composer-input="true"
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

      {dictation.listening ? (
        // Preview only: this line is never read on send and never becomes the
        // draft. Screen readers hear the committed words in the textarea and
        // the mic's pressed state; they are not fed every interim revision.
        <p className="ask-dictation__live" data-dictation-live="true" aria-hidden="true">
          <span className="ask-dictation__pulse" />
          {dictation.interim ? (
            <span className="ask-dictation__interim" data-dictation-interim="true">
              {dictation.interim}
            </span>
          ) : (
            <span className="ask-dictation__status">
              {t('chat.dictationListening')}
            </span>
          )}
        </p>
      ) : null}

      <div className="ask-composer__row">
        <p className="ask-composer__hint">{fullHint}</p>
        <div className="ask-composer__actions">
          {dictationReason === null ? (
            <>
              <label className="visually-hidden" htmlFor={langId}>
                {t('artifacts.dictationLanguage')}
              </label>
              <select
                id={langId}
                className="ask-dictation__lang"
                data-dictation-lang="true"
                value={dictation.lang}
                title={t('artifacts.dictationLanguage')}
                disabled={disabled || sending}
                onChange={(event) => dictation.setLang(event.target.value)}
              >
                {langOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.labelKey ? t(option.labelKey, option.labelVars) : option.label}
                  </option>
                ))}
              </select>
            </>
          ) : null}
          {dictationReason === null ? (
            <button
              type="button"
              className="ask-dictation__mic"
              data-dictation-mic="true"
              aria-pressed={dictation.listening}
              aria-label={micLabel}
              title={micLabel}
              // Keep the textarea's caret and the phone keyboard where they
              // are; the click itself still fires. Keyboard focus is untouched.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => dictation.toggle()}
              disabled={disabled || sending}
            >
              <MicGlyph />
            </button>
          ) : null}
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

      {dictation.error ? (
        <p className="ask-dictation__error" role="alert" data-dictation-error="true">
          <span>{t(dictation.error)}</span>
          <button
            type="button"
            className="ask-dictation__dismiss"
            onClick={dictation.dismissError}
          >
            {t('common.dismiss')}
          </button>
        </p>
      ) : dictation.notice ? (
        <p className="ask-dictation__notice" role="status" data-dictation-notice="true">
          {t(dictation.notice)}
        </p>
      ) : dictationReason ? (
        <p className="ask-dictation__note" data-dictation-unavailable="true">
          {t(dictationReason)}
        </p>
      ) : null}
    </div>
  );
}
