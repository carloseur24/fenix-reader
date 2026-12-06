/**
 * Dictation controls for the note composer.
 *
 * Rendered only when the browser has a recognizer; `NoteComposer` shows
 * "type instead" otherwise. The block sits between the textarea and the
 * Save/Cancel row: the interim preview is capped in CSS, so a long dictation
 * never pushes Save off a phone screen.
 *
 * No audio element, no waveform, no AudioContext. The meter is a CSS pulse.
 */
import { useId } from 'react';
import {
  DICTATION_INSECURE_MESSAGE,
  DICTATION_PRIVACY_LINE,
  dictationLangOptions,
  formatElapsed,
  type UseDictationResult,
} from '../../../lib/voice';
import { useT } from '../../../i18n';
import './voice.css';

interface Props {
  dictation: UseDictationResult;
  /** True while this composer is saving or another artifact write is in flight. */
  disabled?: boolean;
}

function MicGlyph() {
  return (
    <svg
      className="dictation__glyph"
      viewBox="0 0 16 16"
      width="12"
      height="12"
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

export default function DictationControls({ dictation, disabled = false }: Props) {
  const { t } = useT();
  const langId = useId();
  const insecure = !dictation.secure;
  const options = dictationLangOptions(dictation.lang);
  const controlsDisabled = disabled;
  const micDisabled = disabled || insecure;
  const micTitle = insecure
    ? t(DICTATION_INSECURE_MESSAGE)
    : dictation.listening
      ? t('artifacts.stopDictation')
      : t('artifacts.dictateNoteTitle');

  return (
    <div className="dictation">
      {dictation.interim ? (
        // Live preview only. Screen readers are not fed every revision; the
        // textarea announces the committed words once they land.
        <p className="dictation__interim" aria-hidden="true">
          {dictation.interim}
        </p>
      ) : null}

      <div className="dictation__bar">
        <button
          type="button"
          className="dictation__mic"
          aria-pressed={dictation.listening}
          aria-label={dictation.listening ? t('artifacts.stopDictation') : t('artifacts.dictateNote')}
          title={micTitle}
          // Keep the textarea's caret (and the phone keyboard) where the reader
          // left it; the click itself still fires.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => dictation.toggle()}
          disabled={micDisabled}
        >
          <MicGlyph />
          <span>{dictation.listening ? t('common.stop') : t('artifacts.dictate')}</span>
        </button>

        <span
          className={`dictation__meter${dictation.listening ? ' is-live' : ''}`}
          aria-hidden="true"
        >
          <span />
          <span />
          <span />
        </span>

        {dictation.listening || dictation.elapsed > 0 ? (
          <span className="dictation__time" aria-label={t('a11y.dictatedSeconds', { seconds: dictation.elapsed })}>
            {formatElapsed(dictation.elapsed)}
          </span>
        ) : null}

        <label className="visually-hidden" htmlFor={langId}>
          {t('artifacts.dictationLanguage')}
        </label>
        <select
          id={langId}
          className="dictation__lang"
          value={dictation.lang}
          title={t('artifacts.dictationLanguage')}
          disabled={controlsDisabled}
          onChange={(event) => dictation.setLang(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.labelKey ? t(option.labelKey, option.labelVars) : option.label}
            </option>
          ))}
        </select>
      </div>

      {dictation.error ? (
        <p className="dictation__error" role="alert">
          <span>{t(dictation.error)}</span>
          <button
            type="button"
            className="dictation__dismiss"
            onClick={dictation.dismissError}
          >
            {t('common.dismiss')}
          </button>
        </p>
      ) : dictation.notice ? (
        <p className="dictation__notice" role="status">
          {t(dictation.notice)}
        </p>
      ) : null}

      <p className={`dictation__privacy${insecure ? ' dictation__privacy--warn' : ''}`}>
        {t(insecure ? DICTATION_INSECURE_MESSAGE : DICTATION_PRIVACY_LINE)}
      </p>
    </div>
  );
}
