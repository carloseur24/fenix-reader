/**
 * Global Preferences sheet — theme, language and the bridge to reading type.
 *
 * Theme is app-wide: the swatches call `applyTheme` (dataset + localStorage +
 * meta theme-color + `rr:themechange`), exactly what the reader's appearance
 * panel calls. Language is the shared `LanguagePicker` from src/i18n, so the
 * choice is read by the same store the rest of the app reads.
 *
 * The sheet is a modal panel with a backdrop: Escape, a backdrop click and the
 * close button all dismiss it, Tab is trapped inside while it is open, and the
 * trigger regains focus (owned by PreferencesButton).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { THEMES, type ThemeId } from '../../lib/contracts';
import { applyTheme, onThemeChange, readTheme } from '../../lib/appearance/theme';
import { resolveBookId } from '../../lib/navigation';
import {
  loadVocabularySettings,
  setVocabularyAutoCapture,
} from '../../lib/vocabulary';
import { LanguagePicker, useT } from '../../i18n';
import type { MessageKey } from '../../i18n';
import './preferences.css';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const THEME_LABEL_KEYS: Record<ThemeId, MessageKey> = {
  paper: 'settings.themePaper',
  sepia: 'settings.themeSepia',
  night: 'settings.themeNight',
};

interface PreferencesSheetProps {
  onClose: () => void;
}

export default function PreferencesSheet({ onClose }: PreferencesSheetProps) {
  const { t } = useT();
  const [theme, setTheme] = useState<ThemeId>(() => readTheme());
  const [bookId] = useState(() => resolveBookId());
  const [vocabAuto, setVocabAuto] = useState(true);
  const [vocabBusy, setVocabBusy] = useState(false);
  const [vocabError, setVocabError] = useState<string | null>(null);
  const vocabTouchedRef = useRef(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = 'preferences-sheet';
  const titleId = useId();

  // Keep the pressed swatch honest even if another surface (the reader panel)
  // changes the theme while this sheet is open.
  useEffect(() => onThemeChange(setTheme), []);

  // Vocabulary capture is global. The stored default is on; a blocked store
  // reads as on and the toggle still works for this session.
  useEffect(() => {
    let cancelled = false;
    void loadVocabularySettings().then((settings) => {
      if (!cancelled && !vocabTouchedRef.current) {
        setVocabAuto(settings.autoCapture);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Move focus into the dialog without activating anything on Enter.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const frame = requestAnimationFrame(() => panel.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  // Escape and a focus trap. Listener is captured so the reader's page-turn
  // shortcuts never see Tab or Escape while the sheet is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== 'Tab') return;

      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (node) => node.getClientRects().length > 0,
      );

      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  // The page behind the dialog does not scroll while it is open.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const chooseTheme = useCallback((next: ThemeId) => {
    setTheme(applyTheme(next));
  }, []);

  const toggleVocabAuto = useCallback(
    async (next: boolean) => {
      if (vocabBusy) return;
      vocabTouchedRef.current = true;
      const previous = vocabAuto;
      setVocabAuto(next);
      setVocabError(null);
      setVocabBusy(true);
      try {
        await setVocabularyAutoCapture(next);
      } catch {
        setVocabAuto(previous);
        setVocabError(t('notes.vocabAutoCaptureFailed'));
      } finally {
        setVocabBusy(false);
      }
    },
    [vocabAuto, vocabBusy, t],
  );

  const openReaderAppearance = useCallback(() => {
    onClose();
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>('.appearance__trigger')?.click();
    });
  }, [onClose]);

  const sheet = (
    <div
      className="prefs__backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        id={panelId}
        ref={panelRef}
        className="prefs__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="prefs__head">
          <p className="prefs__title" id={titleId}>
            {t('settings.preferencesTitle')}
          </p>
          <button
            type="button"
            className="prefs__close"
            aria-label={t('a11y.closePreferences')}
            onClick={onClose}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <section className="prefs__group">
          <h2 className="prefs__legend" id={`${panelId}-theme`}>
            {t('settings.theme')}
          </h2>
          <div className="prefs__themes" role="group" aria-labelledby={`${panelId}-theme`}>
            {THEMES.map((option) => {
              const themeLabel = t(THEME_LABEL_KEYS[option.id]);
              return (
                <button
                  key={option.id}
                  type="button"
                  className="prefs__theme"
                  aria-pressed={theme === option.id}
                  aria-label={t('a11y.themeOption', { theme: themeLabel })}
                  onClick={() => chooseTheme(option.id)}
                >
                  <span
                    className="prefs__swatch"
                    aria-hidden="true"
                    style={{
                      backgroundColor: option.paper,
                      color: option.ink,
                      borderColor: option.rule,
                    }}
                  >
                    <span className="prefs__swatch-type">Aa</span>
                    <span
                      className="prefs__swatch-rule"
                      style={{ backgroundColor: option.accent }}
                    />
                  </span>
                  <span className="prefs__theme-label">{themeLabel}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="prefs__group">
          {/* LanguagePicker renders its own bilingual label and radiogroup. */}
          <div className="prefs__language">
            <LanguagePicker />
          </div>
        </section>

        <section className="prefs__group">
          <h2 className="prefs__legend">{t('notes.vocabularyGroup')}</h2>
          <label className="prefs__toggle">
            <input
              type="checkbox"
              checked={vocabAuto}
              disabled={vocabBusy}
              onChange={(event) => void toggleVocabAuto(event.target.checked)}
              data-prefs-vocab-auto="true"
            />
            <span className="prefs__toggle-text">
              <span className="prefs__toggle-label">{t('notes.vocabAutoCapture')}</span>
              <span className="prefs__toggle-hint">
                {t('notes.vocabAutoCaptureHint')}
              </span>
            </span>
          </label>
          {vocabError ? (
            <p className="prefs__note prefs__note--error" role="alert">
              {vocabError}
            </p>
          ) : null}
        </section>

        <section className="prefs__group">
          <h2 className="prefs__legend">{t('settings.readingDefaults')}</h2>
          <div className="prefs__defaults">
            {bookId ? (
              <div className="prefs__defaults-row">
                <p className="prefs__note">{t('settings.defaultsWithBook')}</p>
                <button
                  type="button"
                  className="prefs__link"
                  onClick={openReaderAppearance}
                >
                  {t('settings.openAppearance')}
                </button>
              </div>
            ) : (
              <p className="prefs__note">{t('settings.defaultsNoBook')}</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(sheet, document.body);
}
