/**
 * Language picker — the only interactive locale control.
 *
 * Native radios give arrow-key navigation, Home/End and screen-reader grouping
 * for free; the visible legend is bilingual so the control is discoverable in
 * either language. Styling uses the existing tokens only (`--paper`, `--ink`,
 * `--rule`, `--radius: 0`), at body size so it never falls below 16px.
 */
import { useEffect, useId } from 'react';
import { loadLocale } from './store';
import { useT } from './use-t';
import { LOCALES } from './types';
import './language-picker.css';

export default function LanguagePicker() {
  const { t, locale, setLocale } = useT();
  const labelId = useId();

  // Reconcile with the persisted row when the panel opens: the synchronous
  // cache already holds the navigator default, IndexedDB holds the real choice.
  useEffect(() => {
    void loadLocale();
  }, []);

  return (
    <div className="lang-picker">
      <p className="lang-picker__label" id={labelId}>
        {t('common.language')}
      </p>
      <div
        className="lang-picker__options"
        role="radiogroup"
        aria-labelledby={labelId}
      >
        {LOCALES.map((entry) => {
          const checked = locale === entry.id;
          return (
            <label
              key={entry.id}
              className="lang-picker__option"
              data-selected={checked ? 'true' : undefined}
            >
              <input
                className="lang-picker__radio"
                type="radio"
                name="rr-locale"
                value={entry.id}
                checked={checked}
                onChange={() => void setLocale(entry.id)}
              />
              <span className="lang-picker__name">{entry.label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
