/**
 * One note card.
 *
 * The body comes first: a note is writing, not a bookmark with a caption. The
 * quote is optional and quieter than the body. Every chip that can move the
 * reader is a button; a stale bookmark link is a muted, inert chip.
 *
 * Editing opens the composer (the panel owns that state); this card never
 * writes to IndexedDB itself. Delete is always confirmed inline and only ever
 * removes the note — linked bookmarks stay exactly where they are.
 */
import { useEffect, useId, useRef } from 'react';
import type { Bookmark, Note } from '../../lib/contracts';
import {
  formatSavedAt,
  fullTimestamp,
  isoTimestamp,
  pageNumber,
} from '../../lib/artifacts';
import { useT } from '../../i18n';

interface Props {
  note: Note;
  /** Derived chapter/page label for the note's own anchor. */
  anchorLabel: string;
  /** False for a note written without a position. */
  hasAnchor: boolean;
  /** Bookmarks this note links to, in the note's own id order. */
  bookmarks: readonly Bookmark[];
  /** Chapter/page labels for the resolved bookmarks. */
  bookmarkLabels: ReadonlyMap<string, string>;
  /** Stored ids that no longer resolve to a bookmark row. */
  missingBookmarkIds: readonly string[];
  pendingDelete: boolean;
  deleting: boolean;
  /** True while this card must not start another write or navigation. */
  disabled: boolean;
  highlighted: boolean;
  error?: string;
  onJumpToNote: () => void;
  onJumpToBookmark: (bookmark: Bookmark) => void;
  onBeginEdit: () => void;
  onDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onAsk: () => void;
}

export default function NoteCard({
  note,
  anchorLabel,
  hasAnchor,
  bookmarks,
  bookmarkLabels,
  missingBookmarkIds,
  pendingDelete,
  deleting,
  disabled,
  highlighted,
  error,
  onJumpToNote,
  onJumpToBookmark,
  onBeginEdit,
  onDelete,
  onConfirmDelete,
  onCancelDelete,
  onAsk,
}: Props) {
  const { t } = useT();
  const errorId = useId();
  const cardRef = useRef<HTMLLIElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const edited = note.updatedAt > note.createdAt;
  const savedAt = formatSavedAt(note.updatedAt);
  const displayAnchor = anchorLabel.trim() || t('notes.savedPlace');

  const bookmarkLabel = (bookmark: Bookmark): string => {
    const stored = bookmarkLabels.get(bookmark.id);
    if (stored) return stored;
    const chapter = bookmark.chapterLabel.trim();
    if (chapter) return chapter;
    const page = pageNumber(bookmark.page);
    return page ? t('notes.pageLabel', { page }) : t('notes.bookmarkFallback');
  };

  useEffect(() => {
    if (!pendingDelete) return;
    confirmRef.current?.focus();
  }, [pendingDelete]);

  // A rail focus jump opens this note: put it on screen and hand it the
  // keyboard without starting a second scroll container.
  useEffect(() => {
    if (!highlighted) return;
    const node = cardRef.current;
    if (!node) return;
    try {
      node.focus({ preventScroll: true });
    } catch {
      node.focus();
    }
    if (typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ block: 'nearest' });
    }
  }, [highlighted]);

  return (
    <li
      ref={cardRef}
      className={`notes-card${highlighted ? ' is-highlighted' : ''}${
        pendingDelete ? ' is-confirming' : ''
      }`}
      data-note-id={note.id}
      tabIndex={-1}
    >
      <p className="notes-card__body">{note.body || t('notes.emptyNote')}</p>

      {note.quote ? (
        <blockquote className="notes-card__quote">
          <p>{note.quote}</p>
        </blockquote>
      ) : null}

      <div className="notes-card__chips">
        {hasAnchor ? (
          <button
            type="button"
            className="notes-chip notes-chip--anchor"
            title={t('notes.jumpToNote', { anchor: displayAnchor })}
            aria-label={t('notes.jumpToNote', { anchor: displayAnchor })}
            onClick={onJumpToNote}
          >
            {displayAnchor}
          </button>
        ) : (
          <span className="notes-chip notes-chip--muted">{t('notes.noAnchor')}</span>
        )}

        {bookmarks.map((bookmark) => {
          const label = bookmarkLabel(bookmark);
          return (
            <button
              key={bookmark.id}
              type="button"
              className="notes-chip notes-chip--bookmark"
              title={t('notes.jumpToBookmark', { label })}
              aria-label={t('notes.jumpToBookmark', { label })}
              onClick={() => onJumpToBookmark(bookmark)}
            >
              {label}
            </button>
          );
        })}

        {missingBookmarkIds.map((id) => (
          <span
            key={id}
            className="notes-chip notes-chip--missing"
            title={t('notes.unavailableBookmark')}
          >
            {t('notes.unavailableBookmark')}
          </span>
        ))}

        {note.source === 'chat' ? (
          <span className="notes-badge">{t('notes.fromAsk')}</span>
        ) : null}
      </div>

      <div className="notes-card__meta">
        {savedAt ? (
          <time
            className="notes-card__time"
            dateTime={isoTimestamp(note.updatedAt) || undefined}
            title={fullTimestamp(note.updatedAt) || undefined}
          >
            {savedAt}
          </time>
        ) : null}
        {edited ? <span className="notes-card__edited">· {t('notes.edited')}</span> : null}
        {note.source === 'voice' ? (
          <span className="notes-badge notes-badge--quiet">{t('common.voice')}</span>
        ) : null}
      </div>

      {error ? (
        <p id={errorId} className="notes-card__error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="notes-card__actions" aria-describedby={error ? errorId : undefined}>
        {pendingDelete ? (
          <>
            <span className="notes-card__confirm" role="status">
              {t('notes.deleteConfirm')}
            </span>
            <button
              type="button"
              ref={confirmRef}
              className="notes-card__action notes-card__action--danger"
              onClick={onConfirmDelete}
              disabled={deleting || disabled}
            >
              {deleting ? t('common.deleting') : t('common.delete')}
            </button>
            <button
              type="button"
              className="notes-card__action"
              onClick={onCancelDelete}
              disabled={deleting || disabled}
            >
              {t('common.cancel')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="notes-card__action"
              onClick={onBeginEdit}
              disabled={disabled || deleting}
            >
              {t('common.edit')}
            </button>
            <button
              type="button"
              className="notes-card__action"
              onClick={onDelete}
              disabled={disabled || deleting}
            >
              {t('common.delete')}
            </button>
            <button
              type="button"
              className="notes-card__action"
              onClick={onAsk}
              disabled={disabled || deleting}
            >
              {t('notes.askAbout')}
            </button>
          </>
        )}
      </div>
    </li>
  );
}
