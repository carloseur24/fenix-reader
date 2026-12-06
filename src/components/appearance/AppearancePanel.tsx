/**
 * Appearance panel — the floating `Aa` control in the reader stage.
 *
 * It owns no reader internals: typography goes through
 * `useReaderHandle().applyAppearance`, theme through `applyTheme` (dataset +
 * localStorage + meta + event). Settings persist to IndexedDB, with a per-book
 * override when a book is open.
 *
 * The panel deliberately renders its controls only after the stored value has
 * been read, so a user never sees DEFAULT_APPEARANCE flash before their saved
 * size/font arrives.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { FONTS, THEMES } from '../../lib/contracts';
import { get } from '../../lib/db';
import { useT } from '../../i18n';
import LanguagePicker from '../../i18n/language-picker';
import { resolveBookId } from '../../lib/navigation';
import {
  LINE_HEIGHT_MAX,
  LINE_HEIGHT_MIN,
  SIZE_MAX,
  SIZE_MIN,
  ensureReaderFonts,
  useAppearance,
} from '../../lib/appearance';
import ReaderNavPortal, { ReaderLayoutControls } from '../reader/ReaderLayout';
import './appearance.css';

// Preload the default face and make the generated stylesheet available to the
// parent document (the EPUB iframe links it separately). Idempotent.
ensureReaderFonts();

const MARGINS = [
  { id: 'narrow', labelKey: 'appearance.narrow' },
  { id: 'medium', labelKey: 'appearance.medium' },
  { id: 'wide', labelKey: 'appearance.wide' },
] as const;

export default function AppearancePanel() {
  const { t } = useT();
  const [bookId] = useState(() => resolveBookId());
  const [bookKind, setBookKind] = useState<'epub' | 'pdf' | null>(null);

  // PDFs are fixed layout: themes still apply (Phase 7 dims/inverts the page),
  // but font, size, leading, margins and justification cannot. Read the record
  // so those controls are disabled with a reason instead of doing nothing.
  useEffect(() => {
    if (!bookId) {
      setBookKind(null);
      return;
    }
    let cancelled = false;
    void get('books', bookId)
      .then((book) => {
        if (!cancelled) setBookKind(book?.kind ?? null);
      })
      .catch(() => {
        if (!cancelled) setBookKind(null);
      });
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  const typographyEnabled = bookKind !== 'pdf';

  const { appearance, theme, source, saving, error, setTheme, update, useForAllBooks } =
    useAppearance(bookId);

  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const sizeId = useId();
  const leadingId = useId();
  const justifyHintId = useId();

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (!restoreFocus) return;
    // Below 1024px on the reading route the floating trigger is hidden and the
    // settings sheet's row is the way in, so focus must return somewhere the
    // reader can actually see.
    const trigger = triggerRef.current;
    if (trigger && trigger.getClientRects().length > 0) {
      trigger.focus();
      return;
    }
    document.querySelector<HTMLElement>('[data-reader-appearance]')?.focus();
  }, []);

  // Move focus into the panel on open: the chosen typeface is the first thing
  // a reader wants to confirm.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const preferred = panelRef.current?.querySelector<HTMLElement>(
        '[data-font-selected="true"]:not([disabled])',
      );
      (
        preferred ??
        panelRef.current?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])')
      )?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  // Escape closes and returns focus; a pointer outside closes without stealing
  // focus from whatever the reader clicked.
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      // The dock's `Aa` and the phone sheet's Appearance row hand control to
      // this panel's trigger. Dismissing on the press would make the click
      // that follows toggle the panel straight back open, so the button can
      // never close it: let the trigger's own toggle handle that click.
      if (target?.closest('[data-appearance-handoff]')) return;
      if (!rootRef.current?.contains(event.target as Node)) close(false);
    };

    // EPUB pages live in a same-origin iframe, so a press on the book never
    // reaches this document and the panel would stay open over the text.
    const frameDocs = new Set<Document>();
    const onFramePointerDown = () => close(false);
    const attachFrame = (frame: HTMLIFrameElement) => {
      let doc: Document | null = null;
      try {
        doc = frame.contentDocument;
      } catch {
        return; // Cross-origin: nothing to listen to.
      }
      if (!doc || frameDocs.has(doc)) return;
      frameDocs.add(doc);
      doc.addEventListener('pointerdown', onFramePointerDown, true);
    };
    const onFrameLoad = (event: Event) => {
      if (event.target instanceof HTMLIFrameElement) attachFrame(event.target);
    };
    document
      .querySelectorAll<HTMLIFrameElement>('.rr-epub__viewer iframe')
      .forEach(attachFrame);
    document.addEventListener('load', onFrameLoad, true);

    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('load', onFrameLoad, true);
      for (const doc of frameDocs) {
        doc.removeEventListener('pointerdown', onFramePointerDown, true);
      }
    };
  }, [open, close]);

  const isBookOpen = bookId.length > 0;

  return (
    <div className="appearance" ref={rootRef}>
      <ReaderNavPortal />
      <button
        ref={triggerRef}
        type="button"
        className="appearance__trigger"
        aria-label={t('appearance.triggerAria')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="appearance__trigger-glyph" aria-hidden="true">
          Aa
        </span>
      </button>

      {open && (
        <div
          id={panelId}
          ref={panelRef}
          className="appearance__panel"
          role="dialog"
          aria-label={t('appearance.title')}
          aria-busy={!appearance}
          // Keep range/arrow keys inside the panel, away from the reader's
          // page-turn shortcuts.
          onKeyDown={(event) => {
            if (
              event.key.startsWith('Arrow') ||
              event.key === 'Home' ||
              event.key === 'End' ||
              event.key === 'PageUp' ||
              event.key === 'PageDown'
            ) {
              event.stopPropagation();
            }
          }}
        >
          <header className="appearance__head">
            <p className="appearance__title">{t('appearance.title')}</p>
            <button
              type="button"
              className="appearance__close"
              aria-label={t('appearance.closeAria')}
              onClick={() => close(true)}
            >
              <span aria-hidden="true">×</span>
            </button>
          </header>

          <div className="appearance__group appearance__group--layout">
            <span className="appearance__legend">{t('reader.layout')}</span>
            <ReaderLayoutControls />
          </div>

          {!appearance ? (
            <p className="appearance__loading" role="status">
              {t('appearance.loading')}
            </p>
          ) : (
            <>
              {!typographyEnabled && (
                <p className="appearance__notice">{t('appearance.pdfNotice')}</p>
              )}

              <fieldset className="appearance__group appearance__group--fonts">
                <legend className="appearance__legend">{t('appearance.typeface')}</legend>
                <div className="appearance__fonts">
                  {FONTS.map((font) => {
                    const selected = appearance.font === font.id;
                    return (
                      <button
                        key={font.id}
                        type="button"
                        className="appearance__font"
                        style={{ fontFamily: font.stack }}
                        aria-pressed={selected}
                        data-font-selected={selected ? 'true' : undefined}
                        disabled={!typographyEnabled}
                        onClick={() => update({ font: font.id })}
                      >
                        <span className="appearance__font-name">{font.label}</span>
                        <span className="appearance__font-sample" aria-hidden="true">
                          Aa
                        </span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="appearance__group">
                <div className="appearance__row">
                  <label className="appearance__label" htmlFor={sizeId}>
                    {t('appearance.textSize')}
                  </label>
                  <output className="appearance__value" htmlFor={sizeId}>
                    {t('appearance.sizePixels', { size: appearance.size })}
                  </output>
                </div>
                <input
                  id={sizeId}
                  className="appearance__range"
                  type="range"
                  min={SIZE_MIN}
                  max={SIZE_MAX}
                  step={1}
                  value={appearance.size}
                  aria-valuetext={t('appearance.sizePixelsAria', { size: appearance.size })}
                  disabled={!typographyEnabled}
                  onChange={(event) => update({ size: Number(event.target.value) })}
                />
                <div className="appearance__scale" aria-hidden="true">
                  <span>{SIZE_MIN}</span>
                  <span>{SIZE_MAX}</span>
                </div>
              </div>

              <div className="appearance__group">
                <div className="appearance__row">
                  <label className="appearance__label" htmlFor={leadingId}>
                    {t('appearance.lineHeight')}
                  </label>
                  <output className="appearance__value" htmlFor={leadingId}>
                    {appearance.lineHeight.toFixed(1)}
                  </output>
                </div>
                <input
                  id={leadingId}
                  className="appearance__range"
                  type="range"
                  min={LINE_HEIGHT_MIN}
                  max={LINE_HEIGHT_MAX}
                  step={0.1}
                  value={appearance.lineHeight}
                  aria-valuetext={t('appearance.lineHeightValue', {
                    value: appearance.lineHeight.toFixed(1),
                  })}
                  disabled={!typographyEnabled}
                  onChange={(event) => update({ lineHeight: Number(event.target.value) })}
                />
                <div className="appearance__scale" aria-hidden="true">
                  <span>{LINE_HEIGHT_MIN.toFixed(1)}</span>
                  <span>{LINE_HEIGHT_MAX.toFixed(1)}</span>
                </div>
              </div>

              <div className="appearance__group">
                <div className="appearance__row">
                  <span className="appearance__label" id={`${panelId}-margin`}>
                    {t('appearance.margins')}
                  </span>
                </div>
                <div
                  className="appearance__choices"
                  role="group"
                  aria-labelledby={`${panelId}-margin`}
                >
                  {MARGINS.map((margin) => (
                    <button
                      key={margin.id}
                      type="button"
                      className="appearance__choice"
                      aria-pressed={appearance.margin === margin.id}
                      disabled={!typographyEnabled}
                      onClick={() => update({ margin: margin.id })}
                    >
                      {t(margin.labelKey)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="appearance__group">
                <button
                  type="button"
                  className="appearance__switch"
                  role="switch"
                  aria-checked={appearance.justify}
                  aria-describedby={justifyHintId}
                  disabled={!typographyEnabled}
                  onClick={() => update({ justify: !appearance.justify })}
                >
                  <span>{t('appearance.justify')}</span>
                  <span className="appearance__switch-track" aria-hidden="true">
                    <span className="appearance__switch-knob" />
                  </span>
                </button>
                <p className="appearance__hint" id={justifyHintId}>
                  {t('appearance.justifyHint')}
                </p>
              </div>

              <div className="appearance__group">
                <span className="appearance__legend">{t('appearance.theme')}</span>
                <div
                  className="appearance__themes"
                  role="group"
                  aria-label={t('appearance.theme')}
                >
                  {THEMES.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      className="appearance__theme"
                      aria-pressed={theme === option.id}
                      aria-label={t('appearance.themeOption', { theme: option.label })}
                      onClick={() => setTheme(option.id)}
                    >
                      <span
                        className="appearance__swatch"
                        aria-hidden="true"
                        style={{
                          backgroundColor: option.paper,
                          color: option.ink,
                          borderColor: option.rule,
                        }}
                      >
                        <span className="appearance__swatch-type">Aa</span>
                        <span
                          className="appearance__swatch-rule"
                          style={{ backgroundColor: option.accent }}
                        />
                      </span>
                      <span className="appearance__theme-label">{option.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="appearance__group appearance__group--last">
                <LanguagePicker />
              </div>

              <footer className="appearance__foot">
                {isBookOpen && typographyEnabled && source === 'book' && (
                  <button
                    type="button"
                    className="appearance__link"
                    onClick={useForAllBooks}
                    disabled={saving}
                  >
                    {t('appearance.useForAllBooks')}
                  </button>
                )}
                <p
                  className="appearance__status"
                  role={error ? 'alert' : undefined}
                  aria-live={error ? 'assertive' : undefined}
                >
                  {error
                    ? t(error)
                    : (saving
                      ? t('appearance.saving')
                      : !typographyEnabled
                        ? t('appearance.themeEveryBook')
                        : source === 'book'
                          ? t('appearance.savedForBook')
                          : source === 'global'
                            ? t('appearance.globalDefault')
                            : t('appearance.builtinDefault'))}
                </p>
              </footer>
            </>
          )}
        </div>
      )}
    </div>
  );
}
