/**
 * One bookmark row on the Bookmarks surface.
 *
 * Presentational: the panel owns the store, the jump and the quick-note write.
 * The row decides how the bookmark reads, how the overflow menu behaves and how
 * the inline (never `window.confirm`) delete is presented. Expanding reveals
 * linked notes and the quick-note field without mounting a second note editor.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { Bookmark, Note } from '../../lib/contracts';
import {
  clipText,
  formatSavedAt,
  fullTimestamp,
  isoTimestamp,
} from '../../lib/artifacts';
import { useT } from '../../i18n';
import QuickNote from './QuickNote';

interface Props {
  bookmark: Bookmark;
  /** Resolved chapter label. Never empty. */
  label: string;
  /** "Page 12" or "42%" when the row has a known position. */
  meta: string;
  noteCount: number;
  linkedNotes: Note[];
  /** Set when the stored target can never resolve (bad CFI/page, deleted book). */
  invalidMessage?: string;
  /** Set after a jump failed for a transient reason. */
  error?: string;
  expanded: boolean;
  pendingDelete: boolean;
  deleting: boolean;
  /** True while another panel-wide write is in flight. */
  disabled: boolean;
  rowRef?: (element: HTMLLIElement | null) => void;
  onJump: () => void;
  onToggleExpand: () => void;
  onDeleteRequest: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onOpenNote: (noteId: string) => void;
  onAsk: () => void;
  onQuickNote: (body: string) => Promise<boolean>;
}

export default function BookmarkRow({
  bookmark,
  label,
  meta,
  noteCount,
  linkedNotes,
  invalidMessage,
  error,
  expanded,
  pendingDelete,
  deleting,
  disabled,
  rowRef,
  onJump,
  onToggleExpand,
  onDeleteRequest,
  onConfirmDelete,
  onCancelDelete,
  onOpenNote,
  onAsk,
  onQuickNote,
}: Props) {
  const { t } = useT();
  const detailsId = useId();
  const warningId = useId();
  const errorId = useId();
  const confirmTextId = useId();

  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  const excerpt = clipText(bookmark.excerpt, 240) || t('bookmarks.savedPosition');
  const noteLabel =
    noteCount === 1 ? t('bookmarks.noteCountOne') : t('bookmarks.noteCountMany', { count: noteCount });
  const describedBy =
    [invalidMessage ? warningId : null, error ? errorId : null].filter(Boolean).join(' ') ||
    undefined;

  useEffect(() => {
    if (!pendingDelete) return;
    confirmRef.current?.focus();
  }, [pendingDelete]);

  // The overflow menu closes on an outside pointer press and on Escape.
  useEffect(() => {
    if (!menuOpen) return undefined;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && menuWrapRef.current?.contains(target)) return;
      setMenuOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      triggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  // Opening the menu moves focus to its first action.
  useEffect(() => {
    if (!menuOpen) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    first?.focus();
  }, [menuOpen]);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      setMenuOpen(false);
      return;
    }

    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
    );
    if (items.length === 0) return;

    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (event.key === 'ArrowDown') next = (index + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;

    if (next < 0) return;
    event.preventDefault();
    items[next]?.focus();
  };

  const cancelDelete = () => {
    onCancelDelete();
    triggerRef.current?.focus();
  };

  return (
    <li
      ref={rowRef}
      className={`bookmark-row${menuOpen ? ' is-menu-open' : ''}`}
      data-bookmark-id={bookmark.id}
    >
      <button
        type="button"
        className="bookmark-row__main"
        onClick={onJump}
        disabled={disabled || pendingDelete}
        aria-describedby={describedBy}
      >
        <span className="visually-hidden">{t('bookmarks.goTo', { label })}</span>

        <span className="bookmark-row__top">
          <span className="bookmark-row__label">{label}</span>
          {meta && meta !== label ? (
            <span className="bookmark-row__meta">{meta}</span>
          ) : null}
        </span>

        <span className="bookmark-row__excerpt">{excerpt}</span>

        <span className="bookmark-row__foot">
          <span className="bookmark-row__note-count">{noteLabel}</span>
          <time
            className="bookmark-row__time"
            dateTime={isoTimestamp(bookmark.createdAt) || undefined}
            title={fullTimestamp(bookmark.createdAt) || undefined}
          >
            {formatSavedAt(bookmark.createdAt)}
          </time>
        </span>
      </button>

      {invalidMessage ? (
        <p id={warningId} className="bookmark-row__warn">
          {invalidMessage}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="bookmark-row__error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="bookmark-row__actions">
        <button
          type="button"
          className="bookmark-row__expand"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={onToggleExpand}
          disabled={deleting}
        >
          <span>{expanded ? t('bookmarks.hideNotes') : t('bookmarks.showNotes')}</span>
          <span
            className={`bookmark-row__chevron${expanded ? ' is-open' : ''}`}
            aria-hidden="true"
          />
        </button>

        <div className="bookmark-row__menu-wrap" ref={menuWrapRef}>
          <button
            ref={triggerRef}
            type="button"
            className="bookmark-row__icon"
            aria-label={t('bookmarks.more')}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            disabled={disabled || deleting}
          >
            <span aria-hidden="true">⋯</span>
          </button>

          {menuOpen ? (
            <div
              ref={menuRef}
              className="bookmark-row__menu"
              role="menu"
              aria-label={t('bookmarks.menuLabel')}
              onKeyDown={onMenuKeyDown}
            >
              <button
                type="button"
                role="menuitem"
                className="bookmark-row__menu-item bookmark-row__menu-expand"
                aria-controls={detailsId}
                onClick={() => {
                  setMenuOpen(false);
                  onToggleExpand();
                  triggerRef.current?.focus();
                }}
                disabled={disabled}
              >
                {expanded ? t('bookmarks.hideNotes') : t('bookmarks.showNotes')}
              </button>
              <button
                type="button"
                role="menuitem"
                className="bookmark-row__menu-item bookmark-row__menu-delete"
                onClick={() => {
                  setMenuOpen(false);
                  onDeleteRequest();
                }}
                disabled={disabled || deleting}
              >
                {t('common.delete')}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {pendingDelete ? (
        <div className="bookmark-row__confirm">
          <p id={confirmTextId} className="bookmark-row__confirm-text">
            {t('bookmarks.deleteConfirm')}
          </p>
          <div className="bookmark-row__confirm-actions">
            <button
              ref={confirmRef}
              type="button"
              className="bookmark-row__danger"
              onClick={onConfirmDelete}
              disabled={deleting || disabled}
              aria-describedby={confirmTextId}
            >
              {deleting ? t('common.deleting') : t('common.delete')}
            </button>
            <button
              type="button"
              className="bookmark-row__secondary"
              onClick={cancelDelete}
              disabled={deleting}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : null}

      {expanded ? (
        <div id={detailsId} className="bookmark-row__details">
          <section className="bookmark-row__notes-section">
            <h4 className="bookmark-row__notes-title">{t('bookmarks.notesOn')}</h4>

            {linkedNotes.length > 0 ? (
              <ul className="bookmark-row__notes">
                {linkedNotes.map((note) => (
                  <li key={note.id} className="bookmark-row__note">
                    <p className="bookmark-row__note-text">
                      {clipText(note.body, 180) ||
                        clipText(note.quote, 180) ||
                        t('bookmarks.noteFallback')}
                    </p>
                    <button
                      type="button"
                      className="bookmark-row__link"
                      onClick={() => onOpenNote(note.id)}
                    >
                      {t('bookmarks.openInNotes')}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="bookmark-row__muted">{t('bookmarks.noLinkedNotes')}</p>
            )}
          </section>

          <QuickNote disabled={disabled || deleting} onSave={onQuickNote} />

          <button
            type="button"
            className="bookmark-row__ask"
            onClick={onAsk}
            disabled={deleting}
          >
            {t('bookmarks.askAbout')}
          </button>
        </div>
      ) : null}
    </li>
  );
}
