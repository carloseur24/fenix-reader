/**
 * Contents drawer. Presentation only: the reader owns the rendition, this file
 * owns focus, the list, and the close gestures.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { useT } from '../../i18n';
import type { TocEntry } from '../../lib/epub/location';

interface Props {
  open: boolean;
  bookTitle: string;
  entries: readonly TocEntry[];
  activeHref: string | null;
  activeSpineIndex: number | null;
  onClose: () => void;
  onSelect: (entry: TocEntry) => void;
}

export default function TocDrawer({
  open,
  bookTitle,
  entries,
  activeHref,
  activeSpineIndex,
  onClose,
  onSelect,
}: Props) {
  const { t } = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    returnFocusRef.current = previous instanceof HTMLElement ? previous : null;

    const dialog = dialogRef.current;
    const active = dialog?.querySelector<HTMLElement>('[data-active="true"]');
    const first = dialog?.querySelector<HTMLElement>('button');
    (active ?? first)?.focus();

    return () => {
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

  return (
    <div className="rr-toc" role="presentation">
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
            <p className="rr-toc__kicker">{t('reader.contents')}</p>
            <h2 className="rr-toc__title" id="rr-toc-title">
              {bookTitle}
            </h2>
          </div>
          <button type="button" className="rr-toc__close" onClick={onClose}>
            {t('reader.close')}
          </button>
        </header>

        {entries.length === 0 ? (
          <p className="rr-toc__empty">{t('reader.tocEmpty')}</p>
        ) : (
          <nav className="rr-toc__nav" aria-label={t('reader.chapters')}>
            <ol className="rr-toc__list">
              {entries.map((entry, index) => {
                const active =
                  entry.href === activeHref &&
                  (entry.spineIndex === null || entry.spineIndex === activeSpineIndex);
                return (
                  <li key={`${entry.href}-${index}`} className="rr-toc__row">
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
