/**
 * The same-title import decision.
 *
 * A native modal `<dialog>`: the browser owns the top layer and the inert
 * background, while this component owns the focus trap, Escape = cancel and
 * the body-scroll lock. Replace is deliberately not the autofocused action —
 * it discards reading progress, so the safe choice gets the first focus.
 */
import { useEffect, useId, useRef } from 'react';
import type {
  DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { ConflictDecision, ImportConflict } from '../../lib/epub/ingest';
import { useT } from '../../i18n';

interface ImportConflictDialogProps {
  /** Non-null while an import is waiting for the reader's decision. */
  conflict: ImportConflict | null;
  onChoose: (decision: ConflictDecision) => void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function ImportConflictDialog({
  conflict,
  onChoose,
}: ImportConflictDialogProps) {
  const { t } = useT();
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const bodyId = `${baseId}-body`;
  const renameHintId = `${baseId}-rename-hint`;
  const replaceHintId = `${baseId}-replace-hint`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const open = conflict !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        // A second request before the browser settled: already open.
      }
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // A modal dialog must not leave the shelf scrolling behind it.
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    // `cancel` handles Escape natively; this also covers environments that do
    // not dispatch it. `onChoose` is idempotent once the choice is settled.
    if (event.key === 'Escape') {
      event.preventDefault();
      onChoose('cancel');
      return;
    }
    if (event.key !== 'Tab') return;

    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;

    const active = document.activeElement;
    // The dialog itself is not a tab stop; treat it like focus that escaped so
    // the first Tab lands on a button instead of the browser chrome.
    const inside =
      active instanceof HTMLElement && active !== dialog && dialog.contains(active);

    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault();
        last.focus();
      }
    } else if (!inside || active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // A drop on the modal is not a second import; the shelf's window-level drop
  // handler must never start one behind a decision that is still open.
  const swallowDrag = (event: ReactDragEvent<HTMLDialogElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <dialog
      ref={dialogRef}
      className="lib-dialog lib-conflict"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        onChoose('cancel');
      }}
      onKeyDown={handleKeyDown}
      onDragEnter={swallowDrag}
      onDragOver={swallowDrag}
      onDrop={swallowDrag}
    >
      {conflict ? (
        <div className="lib-dialog__body">
          <p className="smallcaps">{t('shelf.conflictKicker')}</p>
          <h2 className="lib-dialog__title" id={titleId}>
            {t('shelf.conflictTitle')}
          </h2>
          <p className="lib-dialog__text" id={bodyId}>
            {t('shelf.conflictBody', { file: conflict.fileName })}
          </p>

          <dl className="lib-conflict__meta">
            <div className="lib-conflict__row">
              <dt>{t('shelf.conflictExisting')}</dt>
              <dd>
                <strong>{conflict.book.title}</strong>
                <span>{conflict.book.author || t('shelf.unknownAuthor')}</span>
              </dd>
            </div>
            <div className="lib-conflict__row">
              <dt>{t('shelf.conflictIncoming')}</dt>
              <dd>
                <strong>{conflict.title}</strong>
                <span>{conflict.author || t('shelf.unknownAuthor')}</span>
                <span className="lib-conflict__file">{conflict.fileName}</span>
              </dd>
            </div>
          </dl>

          <div className="lib-conflict__choices">
            <button
              type="button"
              className="lib-conflict__choice"
              aria-label={t('shelf.conflictRename')}
              aria-describedby={renameHintId}
              onClick={() => onChoose('rename')}
              autoFocus
            >
              <span className="lib-conflict__choice-title">
                {t('shelf.conflictRename')}
              </span>
              <span className="lib-conflict__choice-hint" id={renameHintId}>
                {t('shelf.conflictRenameHint')}
              </span>
            </button>
            <button
              type="button"
              className="lib-conflict__choice lib-conflict__choice--danger"
              aria-label={t('shelf.conflictReplace')}
              aria-describedby={replaceHintId}
              onClick={() => onChoose('replace')}
            >
              <span className="lib-conflict__choice-title">
                {t('shelf.conflictReplace')}
              </span>
              <span className="lib-conflict__choice-hint" id={replaceHintId}>
                {t('shelf.conflictReplaceHint')}
              </span>
            </button>
          </div>

          <div className="lib-dialog__actions">
            <button
              type="button"
              className="lib-btn lib-btn--quiet"
              onClick={() => onChoose('cancel')}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
