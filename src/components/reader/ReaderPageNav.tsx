/**
 * Page navigation shared by every reader format.
 *
 * One behaviour for both: the input only owns its text while focused, digits
 * are the only accepted characters, Enter and blur commit, and the buttons
 * disable at the boundaries. The format supplies the class names so each
 * reader keeps its own skin; the logic and accessibility labels do not drift.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '../../i18n';

export interface PageNavClasses {
  button: string;
  form: string;
  input: string;
  total: string;
  percent: string;
}

interface Props {
  /** 1-based current page, or null until the document is ready. */
  current: number | null;
  /** Total pages, or null until known. */
  total: number | null;
  /** 0..1 reading progress; null hides the readout. */
  percent: number | null;
  canPrev: boolean;
  canNext: boolean;
  showButtons?: boolean;
  /** The whole control is unavailable (document still opening). */
  disabled?: boolean;
  /** Stable id for the input, so an existing test can keep targeting it. */
  inputId?: string;
  onPrev: () => void;
  onNext: () => void;
  onJump: (page: number) => void;
  classes: PageNavClasses;
}

const DIGITS = /\D/g;

export default function ReaderPageNav({
  current,
  total,
  percent,
  canPrev,
  canNext,
  showButtons = true,
  disabled = false,
  inputId,
  onPrev,
  onNext,
  onJump,
  classes,
}: Props) {
  const { t } = useT();
  const generatedId = useId();
  const id = inputId ?? `reader-page-${generatedId}`;
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const focusedRef = useRef(false);

  useEffect(() => {
    focusedRef.current = focused;
  }, [focused]);

  // A page turn while the field is idle updates its text; a turn while the
  // reader is typing never steals the digits they are entering.
  useEffect(() => {
    if (!focusedRef.current) setDraft('');
  }, [current]);

  const unavailable = disabled || current === null;
  const max = typeof total === 'number' && total > 0 ? total : null;
  const value = focused ? draft : current === null ? '' : String(current);

  const commit = (raw: string): void => {
    setFocused(false);
    setDraft('');
    const digits = raw.replace(DIGITS, '');
    if (!digits) return;
    const page = Number.parseInt(digits, 10);
    if (!Number.isFinite(page)) return;
    onJump(max ? Math.min(max, Math.max(1, page)) : Math.max(1, page));
  };

  const percentLabel =
    typeof percent === 'number' && Number.isFinite(percent)
      ? `${Math.round(Math.min(1, Math.max(0, percent)) * 100)}%`
      : null;

  return (
    <>
      {showButtons ? (
        <button
          type="button"
          className={classes.button}
          aria-label={t('reader.previousPage')}
          disabled={unavailable || !canPrev}
          onClick={onPrev}
        >
          ‹
        </button>
      ) : null}

      <form
        className={classes.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          commit(value);
        }}
      >
        <label className="visually-hidden" htmlFor={id}>
          {t('reader.goToPage')}
        </label>
        <input
          id={id}
          className={classes.input}
          value={value}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          spellCheck={false}
          disabled={unavailable}
          onFocus={(event) => {
            if (current === null) return;
            setDraft(String(current));
            setFocused(true);
            event.currentTarget.select();
          }}
          onChange={(event) => {
            setDraft(event.currentTarget.value.replace(DIGITS, '').slice(0, 7));
          }}
          onBlur={(event) => commit(event.currentTarget.value)}
          aria-label={
            max !== null ? t('reader.pageNumberRange', { total: max }) : t('reader.pageNumber')
          }
        />
        <span className={classes.total}>/ {max ?? '—'}</span>
      </form>

      {percentLabel !== null ? (
        <span className={classes.percent} aria-hidden="true">
          {percentLabel}
        </span>
      ) : null}

      {showButtons ? (
        <button
          type="button"
          className={classes.button}
          aria-label={t('reader.nextPage')}
          disabled={unavailable || !canNext}
          onClick={onNext}
        >
          ›
        </button>
      ) : null}
    </>
  );
}
