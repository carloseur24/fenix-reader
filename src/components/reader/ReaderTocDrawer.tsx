/**
 * Contents drawer for every reader format.
 *
 * Presentation only: the reader owns the document and the destinations, this
 * file owns focus, the list, the help panel and the close gestures. A format
 * supplies `ReaderTocEntry[]` from its own adapter; the drawer never imports a
 * format module.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '../../i18n';
import type { ReaderTocEntry } from '../../lib/reader/toc';
import './reader-toc.css';

interface Props {
  open: boolean;
  bookTitle: string;
  entries: readonly ReaderTocEntry[];
  activeId: string | null;
  onClose: () => void;
  onSelect: (entry: ReaderTocEntry) => void;
}

type View = 'toc' | 'help';

interface Shortcut {
  keys: readonly string[];
  label: string;
}

export default function ReaderTocDrawer({
  open,
  bookTitle,
  entries,
  activeId,
  onClose,
  onSelect,
}: Props) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [view, setView] = useState<View>('toc');

  useEffect(() => {
    if (!open) return;
    setView('toc');
    const previous = document.activeElement;
    returnFocusRef.current = previous instanceof HTMLElement ? previous : null;

    const dialog = dialogRef.current;
    const target =
      dialog?.querySelector<HTMLElement>('[data-active="true"]') ??
      dialog?.querySelector<HTMLElement>('.rr-toc__item') ??
      dialog?.querySelector<HTMLElement>('.rr-toc__action--close');
    target?.focus();

    // Compare panes mount this drawer inside a pane that starts below the
    // compare toolbar, so the pane-scoped absolute drawer would hang from the
    // wrong edge. Anchor it to the window under the reader top bar instead.
    // The measurement is imperative on the node: this component renders null
    // during SSR, so state or a layout effect would warn.
    const root = rootRef.current;
    let releaseAnchor: (() => void) | undefined;

    if (root && root.closest('.compare-pane') !== null) {
      const applyAnchor = (): void => {
        // A chrome candidate only anchors the drawer when its box has height:
        // in compare mode `#reader-top-bar-slot` is empty and reports a
        // zero-height rect, which would pin the drawer to `top: 0` over the
        // phone top bar. Fall through to the pane head, then to 0.
        let top = 0;
        const candidates = [
          '[data-reader-topbar]',
          '.app--reader > .pane > .pane__head',
          '.app > .pane > .pane__head',
        ];
        for (const selector of candidates) {
          const chrome = document.querySelector<HTMLElement>(selector);
          if (!chrome) continue;
          const rect = chrome.getBoundingClientRect();
          if (rect.height > 0) {
            top = Math.max(0, rect.bottom);
            break;
          }
        }
        root.style.setProperty('--rr-toc-top', `${top}px`);
      };

      root.dataset.anchor = 'window';
      applyAnchor();
      window.addEventListener('resize', applyAnchor);

      releaseAnchor = () => {
        window.removeEventListener('resize', applyAnchor);
        delete root.dataset.anchor;
        root.style.removeProperty('--rr-toc-top');
      };
    }

    return () => {
      releaseAnchor?.();
      const target = returnFocusRef.current;
      returnFocusRef.current = null;
      if (target && document.contains(target)) target.focus();
    };
  }, [open]);

  if (!open) return null;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (view === 'help') {
        setView('toc');
        return;
      }
      onClose();
      return;
    }

    if (event.key !== 'Tab') return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    );
    if (!focusable || focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const shortcuts: Shortcut[] = [
    { keys: ['Ctrl', 'Shift', 'C'], label: t('reader.helpContentsKey') },
    { keys: ['Esc'], label: t('reader.helpCloseKey') },
    { keys: ['←', '→'], label: t('reader.helpPageTurnKey') },
    { keys: ['Ctrl', 'B'], label: t('reader.helpRailKey') },
    { keys: ['Enter'], label: t('reader.helpJumpKey') },
  ];

  return (
    <div className="rr-toc" role="presentation" ref={rootRef}>
      <button
        type="button"
        className="rr-toc__scrim"
        aria-label={t('reader.closeContents')}
        tabIndex={-1}
        onClick={onClose}
      />

      <div
        ref={dialogRef}
        className="rr-toc__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rr-toc-title"
        onKeyDown={handleKeyDown}
      >
        <header className="rr-toc__head">
          <div className="rr-toc__heading">
            <p className="rr-toc__kicker">
              {view === 'help' ? t('reader.helpShort') : t('reader.contents')}
            </p>
            <h2 className="rr-toc__title" id="rr-toc-title">
              {view === 'help' ? t('reader.helpTitle') : bookTitle}
            </h2>
          </div>
          <div className="rr-toc__actions">
            <button
              type="button"
              className="rr-toc__action"
              aria-pressed={view === 'help'}
              aria-label={t('reader.help')}
              title={t('reader.help')}
              onClick={() => setView((current) => (current === 'help' ? 'toc' : 'help'))}
            >
              <span aria-hidden="true">?</span>
            </button>
            <button
              type="button"
              className="rr-toc__action rr-toc__action--close"
              aria-label={t('reader.close')}
              title={t('reader.close')}
              onClick={onClose}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </header>

        {view === 'help' ? (
          <div className="rr-toc__help">
            <p className="rr-toc__help-intro">{t('reader.helpIntro')}</p>

            <h3 className="rr-toc__help-title">{t('reader.helpKeys')}</h3>
            <dl className="rr-toc__shortcuts">
              {shortcuts.map((shortcut) => (
                <div className="rr-toc__shortcut" key={shortcut.label}>
                  <dt className="rr-toc__shortcut-label">{shortcut.label}</dt>
                  <dd className="rr-toc__shortcut-keys">
                    {shortcut.keys.map((key, index) => (
                      <span className="rr-toc__key" key={`${key}-${index}`}>
                        <kbd>{key}</kbd>
                      </span>
                    ))}
                    {shortcut.label === t('reader.helpJumpKey') ? (
                      <span className="rr-toc__shortcut-note">{t('reader.helpJumpValue')}</span>
                    ) : null}
                  </dd>
                </div>
              ))}
            </dl>

            <h3 className="rr-toc__help-title">{t('reader.helpTipsTitle')}</h3>
            <ul className="rr-toc__tips">
              <li>{t('reader.helpSwipeTip')}</li>
              <li>{t('reader.helpEdgeTip')}</li>
              <li>{t('reader.helpKeepTip')}</li>
            </ul>
          </div>
        ) : entries.length === 0 ? (
          <p className="rr-toc__empty">{t('reader.tocEmpty')}</p>
        ) : (
          <nav className="rr-toc__nav" aria-label={t('reader.chapters')}>
            <ol className="rr-toc__list">
              {entries.map((entry) => {
                const active = entry.id === activeId;
                return (
                  <li key={entry.id} className="rr-toc__row">
                    <button
                      type="button"
                      className="rr-toc__item"
                      style={{ paddingInlineStart: `${14 + entry.depth * 14}px` }}
                      aria-current={active ? 'location' : undefined}
                      data-active={active ? 'true' : undefined}
                      onClick={() => {
                        onSelect(entry);
                        onClose();
                      }}
                    >
                      {entry.label}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
      </div>
    </div>
  );
}
