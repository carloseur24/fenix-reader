/**
 * Shared reader layout controls.
 *
 * One component serves every format and every surface: the appearance panel
 * (desktop and phone) renders it inline, and the phone settings sheet receives
 * the same controls through `ReaderNavPortal`. Both read and write the single
 * `reader:view` store, so they can never disagree.
 *
 * The portal is deliberately optional. A missing `#reader-nav-slot` means the
 * shell is not offering a sheet, and the component renders nothing rather than
 * inventing a floating overlay over the book.
 */
import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import { usePortalSlot } from '../../lib/reader/use-portal-slot';
import { useViewPrefs } from '../../lib/reader/use-view-prefs';
import { saveViewPrefs } from '../../lib/reader/view-prefs';
import './reader-layout.css';

const SLOT_ID = 'reader-nav-slot';

function SegmentedButton({
  active,
  disabled = false,
  children,
  onClick,
}: {
  active: boolean;
  disabled?: boolean;
  children: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="rr-nav__option"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/**
 * One labelled control.
 *
 * Inside `.rr-nav--compact` the label sits beside the segmented control
 * instead of above it: the label no longer costs a whole row, so three
 * settings fit where two used to.
 */
function Field({
  id,
  label,
  note,
  children,
}: {
  id: string;
  label: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <div className="rr-nav__field">
      <div className="rr-nav__row">
        <p className="rr-nav__label" id={id}>
          {label}
        </p>
        <div className="rr-nav__seg" role="group" aria-labelledby={id}>
          {children}
        </div>
      </div>
      <p className="rr-nav__note">{note}</p>
    </div>
  );
}

export function ReaderLayoutControls({ compact = false }: { compact?: boolean }) {
  const { t } = useT();
  const prefs = useViewPrefs();
  const id = useId();
  const horizontal = prefs.direction === 'horizontal';
  const fixed = prefs.flow === 'fixed';

  return (
    <div
      className={`rr-nav${compact ? ' rr-nav--compact' : ''}`}
      role="group"
      aria-label={t('reader.pageNavigation')}
    >
      <Field
        id={`${id}-direction`}
        label={t('reader.direction')}
        note={
          !fixed
            ? t('reader.continuousDirectionNote')
            : horizontal
              ? t('reader.horizontalNote')
              : t('reader.verticalNote')
        }
      >
        <SegmentedButton
          active={horizontal}
          disabled={!fixed}
          onClick={() => void saveViewPrefs({ direction: 'horizontal' })}
        >
          {t('reader.horizontal')}
        </SegmentedButton>
        <SegmentedButton
          active={!horizontal}
          disabled={!fixed}
          onClick={() => void saveViewPrefs({ direction: 'vertical' })}
        >
          {t('reader.vertical')}
        </SegmentedButton>
      </Field>

      <Field
        id={`${id}-flow`}
        label={t('reader.scrollMode')}
        note={fixed ? t('reader.fixedNote') : t('reader.continuousNote')}
      >
        <SegmentedButton active={fixed} onClick={() => void saveViewPrefs({ flow: 'fixed' })}>
          {t('reader.fixed')}
        </SegmentedButton>
        <SegmentedButton active={!fixed} onClick={() => void saveViewPrefs({ flow: 'continuous' })}>
          {t('reader.continuous')}
        </SegmentedButton>
      </Field>

      <Field
        id={`${id}-pages`}
        label={t('reader.pagesAtATime')}
        note={prefs.spread === 2 ? t('reader.spreadNote') : t('reader.singlePageNote')}
      >
        <SegmentedButton active={prefs.spread === 1} onClick={() => void saveViewPrefs({ spread: 1 })}>
          {t('reader.onePage')}
        </SegmentedButton>
        <SegmentedButton active={prefs.spread === 2} onClick={() => void saveViewPrefs({ spread: 2 })}>
          {t('reader.twoPages')}
        </SegmentedButton>
      </Field>
    </div>
  );
}

export default function ReaderNavPortal() {
  const slot = usePortalSlot(SLOT_ID);

  // No slot means the shell is not offering a place for these controls yet.
  if (!slot) return null;
  return createPortal(<ReaderLayoutControls />, slot);
}
