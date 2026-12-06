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
import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n';
import { useViewPrefs } from '../../lib/reader/use-view-prefs';
import { saveViewPrefs } from '../../lib/reader/view-prefs';
import './reader-layout.css';

const SLOT_ID = 'reader-nav-slot';

function useNavSlot(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    let alive = true;

    const find = (): boolean => {
      if (!alive) return true;
      const next = document.getElementById(SLOT_ID);
      if (!next) return false;
      setSlot((previous) => (previous === next ? previous : next));
      return true;
    };

    if (find()) return;
    if (typeof MutationObserver === 'undefined') return;

    const observer = new MutationObserver(() => {
      if (find()) observer.disconnect();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['id'],
    });

    return () => {
      alive = false;
      observer.disconnect();
    };
  }, []);

  return slot;
}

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

export function ReaderLayoutControls() {
  const { t } = useT();
  const prefs = useViewPrefs();
  const id = useId();
  const horizontal = prefs.direction === 'horizontal';
  const fixed = prefs.flow === 'fixed';

  return (
    <div className="rr-nav" role="group" aria-label={t('reader.pageNavigation')}>
      <div className="rr-nav__field">
        <p className="rr-nav__label" id={`${id}-direction`}>
          {t('reader.direction')}
        </p>
        <div className="rr-nav__seg" role="group" aria-labelledby={`${id}-direction`}>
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
        </div>
        <p className="rr-nav__note">
          {!fixed
            ? t('reader.continuousDirectionNote')
            : horizontal
              ? t('reader.horizontalNote')
              : t('reader.verticalNote')}
        </p>
      </div>

      <div className="rr-nav__field">
        <p className="rr-nav__label" id={`${id}-flow`}>
          {t('reader.scrollMode')}
        </p>
        <div className="rr-nav__seg" role="group" aria-labelledby={`${id}-flow`}>
          <SegmentedButton
            active={fixed}
            onClick={() => void saveViewPrefs({ flow: 'fixed' })}
          >
            {t('reader.fixed')}
          </SegmentedButton>
          <SegmentedButton
            active={!fixed}
            onClick={() => void saveViewPrefs({ flow: 'continuous' })}
          >
            {t('reader.continuous')}
          </SegmentedButton>
        </div>
        <p className="rr-nav__note">
          {fixed ? t('reader.fixedNote') : t('reader.continuousNote')}
        </p>
      </div>

      <div className="rr-nav__field">
        <p className="rr-nav__label" id={`${id}-pages`}>
          {t('reader.pagesAtATime')}
        </p>
        <div className="rr-nav__seg" role="group" aria-labelledby={`${id}-pages`}>
          <SegmentedButton
            active={prefs.spread === 1}
            onClick={() => void saveViewPrefs({ spread: 1 })}
          >
            {t('reader.onePage')}
          </SegmentedButton>
          <SegmentedButton
            active={prefs.spread === 2}
            onClick={() => void saveViewPrefs({ spread: 2 })}
          >
            {t('reader.twoPages')}
          </SegmentedButton>
        </div>
        <p className="rr-nav__note">
          {prefs.spread === 2 ? t('reader.spreadNote') : t('reader.singlePageNote')}
        </p>
      </div>
    </div>
  );
}

export default function ReaderNavPortal() {
  const slot = useNavSlot();

  // No slot means the shell is not offering a place for these controls yet.
  if (!slot) return null;
  return createPortal(<ReaderLayoutControls />, slot);
}
