/**
 * Preferences trigger for the shelf header.
 *
 * The app theme is chrome-wide (`html[data-theme]`), but until now the only
 * control lived inside the reading settings sheet. This button is the global
 * entry point; the sheet it opens reads and writes the same helpers the reader
 * uses (`readTheme`/`applyTheme` in lib/appearance), so a change here is the
 * change the reader sees.
 *
 * The button owns the open state so focus can return to the trigger when the
 * sheet closes by Escape, backdrop or the close button.
 */
import { useCallback, useRef, useState } from 'react';
import { useT } from '../../i18n';
import PreferencesSheet from './PreferencesSheet';
import './preferences.css';

function GearIcon() {
  return (
    <svg
      className="prefs__trigger-glyph"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="square"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="3.25" />
      <path d="M12 2.75v2.4M12 18.85v2.4M21.25 12h-2.4M5.15 12h-2.4M18.54 5.46l-1.7 1.7M7.16 16.84l-1.7 1.7M18.54 18.54l-1.7-1.7M7.16 7.16l-1.7-1.7" />
      <circle cx="12" cy="12" r="8.25" />
    </svg>
  );
}

export default function PreferencesButton() {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    // Restore focus on the next frame, once the sheet has unmounted.
    requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  return (
    <div className="prefs">
      <button
        ref={triggerRef}
        type="button"
        className="prefs__trigger"
        aria-label={t('a11y.preferences')}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? 'preferences-sheet' : undefined}
        onClick={() => setOpen(true)}
      >
        <GearIcon />
      </button>

      {open && <PreferencesSheet onClose={close} />}
    </div>
  );
}
