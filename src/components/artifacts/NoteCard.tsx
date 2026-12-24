/**
 * One note card.
 *
 * The body comes first: a note is writing, not a bookmark with a caption. The
 * quote is optional and quieter than the body. Every chip that can move the
 * reader is a button; a stale bookmark link is a muted, inert chip.
 *
 * A PDF highlight is still a `Note` row. It adds a colour chip, its page and a
 * quote that becomes the card body when no prose was written. Editing a
 * highlight stays on the card — colour and optional prose — and is saved by the
 * panel; this component never writes to IndexedDB itself.
 *
 * Editing a normal note opens the composer (the panel owns that state). Delete
 * is always confirmed inline and only ever removes the note — linked bookmarks
 * stay exactly where they are.
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { PDF_HIGHLIGHT_COLORS } from '../../lib/contracts';
import type { Bookmark, Note, NoteGroup, PdfHighlightColor } from '../../lib/contracts';
import {
  MAX_HIGHLIGHT_BODY,
  formatSavedAt,
  fullTimestamp,
  isoTimestamp,
  pageNumber,
} from '../../lib/artifacts';
import { highlightColorToken } from '../../lib/pdf/highlights';
import { parseVocabularyBody } from '../../lib/vocabulary';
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
  /** Resolved group for this note, when the id still exists. */
  group?: NoteGroup;
  /** Localized label for `group`. */
  groupLabel?: string;
  /** Every group in the book, for the move menu. */
  groups: readonly NoteGroup[];
  /** Localized labels for `groups`, keyed by group id. */
  groupLabels: ReadonlyMap<string, string>;
  /** True while this note's group assignment is being written. */
  moving: boolean;
  pendingDelete: boolean;
  deleting: boolean;
  /** True while this card must not start another write or navigation. */
  disabled: boolean;
  highlighted: boolean;
  /** True while this highlight card is editing colour and body. */
  editingHighlight: boolean;
  /** True while this highlight's edit is being saved. */
  savingHighlight: boolean;
  error?: string;
  onJumpToNote: () => void;
  onJumpToBookmark: (bookmark: Bookmark) => void;
  onBeginEdit: () => void;
  onDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onAsk: () => void;
  /** Vocabulary cards only: publish the word-review rail focus. */
  onReviewVocabulary: () => void;
  onMoveToGroup: (groupId: string | null) => void;
  onSaveHighlight: (body: string, color: PdfHighlightColor) => void;
  onCancelHighlightEdit: () => void;
}

export default function NoteCard({
  note,
  anchorLabel,
  hasAnchor,
  bookmarks,
  bookmarkLabels,
  missingBookmarkIds,
  group,
  groupLabel,
  groups,
  groupLabels,
  moving,
  pendingDelete,
  deleting,
  disabled,
  highlighted,
  editingHighlight,
  savingHighlight,
  error,
  onJumpToNote,
  onJumpToBookmark,
  onBeginEdit,
  onDelete,
  onConfirmDelete,
  onCancelDelete,
  onAsk,
  onReviewVocabulary,
  onMoveToGroup,
  onSaveHighlight,
  onCancelHighlightEdit,
}: Props) {
  const { t } = useT();
  const errorId = useId();
  const colourLabelId = useId();
  const bodyId = useId();
  const cardRef = useRef<HTMLLIElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const edited = note.updatedAt > note.createdAt;
  const savedAt = formatSavedAt(note.updatedAt);
  const displayAnchor = anchorLabel.trim() || t('notes.savedPlace');

  const isHighlight = note.kind === 'highlight';
  const isVocabulary = note.source === 'quick' && !isHighlight;
  const vocabulary = isVocabulary ? parseVocabularyBody(note.body) : null;
  const vocabularyWord = vocabulary?.word ?? '';
  const showVocabularyBody = Boolean(vocabularyWord && vocabulary?.translation);
  const highlightColor = note.color ?? 'accent';
  const page = isHighlight ? pageNumber(note.page) : null;
  const hasBody = note.body.trim().length > 0;
  const pureHighlight = isHighlight && !hasBody;
  // A pure highlight stands on its quote: the quote is the card body. A
  // highlight with prose reads like a note, with the quote quieter below.
  const bodyText = pureHighlight
    ? note.quote?.trim() || t('notes.emptyNote')
    : note.body || t('notes.emptyNote');
  const quoteText = pureHighlight ? '' : note.quote ?? '';

  const [draftBody, setDraftBody] = useState(note.body);
  const [draftColor, setDraftColor] = useState<PdfHighlightColor>(
    note.color ?? 'accent',
  );
  const [moveOpen, setMoveOpen] = useState(false);
  const moveWrapRef = useRef<HTMLDivElement | null>(null);
  const moveMenuRef = useRef<HTMLDivElement | null>(null);
  const moveTriggerRef = useRef<HTMLButtonElement | null>(null);

  const highlightColorLabel = (value: PdfHighlightColor): string => {
    if (value === 'amber') return t('notes.highlightColorAmber');
    if (value === 'teal') return t('notes.highlightColorTeal');
    return t('notes.highlightColorAccent');
  };

  const bookmarkLabel = (bookmark: Bookmark): string => {
    const stored = bookmarkLabels.get(bookmark.id);
    if (stored) return stored;
    const chapter = bookmark.chapterLabel.trim();
    if (chapter) return chapter;
    const bookmarkPage = pageNumber(bookmark.page);
    return bookmarkPage
      ? t('notes.pageLabel', { page: bookmarkPage })
      : t('notes.bookmarkFallback');
  };

  useEffect(() => {
    if (!pendingDelete) return;
    confirmRef.current?.focus();
  }, [pendingDelete]);

  // The move menu follows the same rules as the bookmark row: outside press,
  // Escape and Tab close it; arrows walk the group options.
  useEffect(() => {
    if (!moveOpen) return undefined;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && moveWrapRef.current?.contains(target)) return;
      setMoveOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMoveOpen(false);
      moveTriggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [moveOpen]);

  useEffect(() => {
    if (!moveOpen) return;
    const first = moveMenuRef.current?.querySelector<HTMLButtonElement>(
      'button:not(:disabled)',
    );
    first?.focus();
  }, [moveOpen]);

  // A delete confirmation or a highlight edit replaces the card's action row;
  // a stale menu must not float over that state.
  useEffect(() => {
    if (!pendingDelete && !editingHighlight) return;
    setMoveOpen(false);
  }, [pendingDelete, editingHighlight]);

  const onMoveMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      setMoveOpen(false);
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

  // Seed the editor from the stored row whenever this card enters edit mode,
  // then put the keyboard on the textarea so a phone does not need a second tap.
  useEffect(() => {
    if (!editingHighlight) return;
    setDraftBody(note.body);
    setDraftColor(note.color ?? 'accent');
    editorRef.current?.focus();
  }, [editingHighlight, note.body, note.color]);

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

  const goToPageLabel =
    page !== null ? t('notes.goToPageAt', { page }) : t('notes.goToPage');
  const showChips =
    !isHighlight ||
    !hasAnchor ||
    bookmarks.length > 0 ||
    missingBookmarkIds.length > 0 ||
    note.source === 'chat';
  const currentGroupId = group?.id ?? '';
  const moveOptions = [
    { id: '', label: t('notes.groupMoveNone') },
    ...groups.map((entry) => ({
      id: entry.id,
      label: groupLabels.get(entry.id) ?? entry.name,
    })),
  ];
  const groupTint = highlightColorToken(group?.color);

  return (
    <li
      ref={cardRef}
      className={`notes-card${isHighlight ? ' notes-card--highlight' : ''}${
        isVocabulary ? ' notes-card--vocabulary' : ''
      }${highlighted ? ' is-highlighted' : ''}${
        pendingDelete ? ' is-confirming' : ''
      }${editingHighlight ? ' is-editing' : ''}`}
      data-note-id={note.id}
      data-note-kind={isHighlight ? 'highlight' : 'note'}
      data-note-vocabulary={isVocabulary ? 'true' : undefined}
      data-highlight-card={isHighlight ? 'true' : undefined}
      data-highlight-color={isHighlight ? highlightColor : undefined}
      data-note-editing={editingHighlight ? 'true' : undefined}
      style={
        isHighlight
          ? ({
              '--highlight-tint': highlightColorToken(highlightColor),
            } as CSSProperties)
          : undefined
      }
      tabIndex={-1}
    >
      {isHighlight ? (
        <div className="notes-card__highlight-head">
          <span
            className="notes-card__colour"
            data-note-highlight-chip="true"
            data-highlight-color={highlightColor}
          >
            <span className="notes-card__colour-dot" aria-hidden="true" />
            {highlightColorLabel(highlightColor)}
          </span>
          {page !== null ? (
            <span className="notes-card__highlight-page" data-note-highlight-page={page}>
              {t('notes.pageLabel', { page })}
            </span>
          ) : null}
        </div>
      ) : null}

      {group || groups.length > 0 ? (
        <div className="notes-card__groupbar">
          {group ? (
            <span
              className="notes-chip notes-chip--group"
              data-note-group-badge={group.id}
              data-note-group-color={group.color ?? 'accent'}
              title={groupLabel ?? group.name}
            >
              <span
                className="notes-chip__dot"
                style={{ background: groupTint }}
                aria-hidden="true"
              />
              {groupLabel ?? group.name}
            </span>
          ) : null}

          {groups.length > 0 ? (
            <div className="notes-card__move-wrap" ref={moveWrapRef}>
              <button
                ref={moveTriggerRef}
                type="button"
                className="notes-card__move"
                aria-haspopup="menu"
                aria-expanded={moveOpen}
                onClick={() => setMoveOpen((open) => !open)}
                disabled={disabled || deleting || moving}
                data-note-action="move-group"
              >
                {moving ? t('notes.moving') : t('notes.groupMove')}
              </button>

              {moveOpen ? (
                <div
                  ref={moveMenuRef}
                  className="notes-card__move-menu"
                  role="menu"
                  aria-label={t('notes.groupMoveTo')}
                  onKeyDown={onMoveMenuKeyDown}
                  data-note-move-menu="true"
                >
                  {moveOptions.map((option) => (
                    <button
                      key={option.id || 'ungrouped'}
                      type="button"
                      role="menuitemradio"
                      aria-checked={option.id === currentGroupId}
                      className="notes-card__move-item"
                      onClick={() => {
                        setMoveOpen(false);
                        if (option.id === currentGroupId) return;
                        onMoveToGroup(option.id || null);
                      }}
                      data-note-move-option={option.id || 'ungrouped'}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {isHighlight && editingHighlight ? (
        <>
          {note.quote ? (
            <blockquote className="notes-card__quote">
              <p>{note.quote}</p>
            </blockquote>
          ) : null}

          <div className="notes-card__highlight-editor" data-note-highlight-editor="true">
            <span className="notes-card__editor-label" id={colourLabelId}>
              {t('notes.highlightColor')}
            </span>
            <div
              className="notes-card__swatches"
              role="group"
              aria-labelledby={colourLabelId}
            >
              {PDF_HIGHLIGHT_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="notes-card__swatch"
                  style={
                    { '--swatch-color': highlightColorToken(color) } as CSSProperties
                  }
                  aria-pressed={draftColor === color}
                  aria-label={highlightColorLabel(color)}
                  title={highlightColorLabel(color)}
                  onClick={() => setDraftColor(color)}
                  disabled={savingHighlight || disabled}
                  data-highlight-swatch={color}
                />
              ))}
            </div>

            <label className="visually-hidden" htmlFor={bodyId}>
              {t('notes.highlightBodyLabel')}
            </label>
            <textarea
              id={bodyId}
              ref={editorRef}
              className="notes-card__highlight-textarea"
              value={draftBody}
              maxLength={MAX_HIGHLIGHT_BODY}
              placeholder={t('notes.highlightBodyPlaceholder')}
              disabled={savingHighlight || disabled}
              onChange={(event) => setDraftBody(event.target.value)}
            />
          </div>
        </>
      ) : (
        <>
          {showVocabularyBody && vocabulary ? (
            <div className="notes-card__vocabulary" data-note-vocabulary-body="true">
              <p className="notes-card__vocabulary-word" dir="auto">
                {vocabulary.word}
              </p>
              <p className="notes-card__vocabulary-translation" dir="auto">
                {vocabulary.translation}
              </p>
            </div>
          ) : (
            <p
              className={`notes-card__body${pureHighlight ? ' notes-card__body--quote' : ''}`}
              data-highlight-quote-body={pureHighlight ? 'true' : undefined}
            >
              {bodyText}
            </p>
          )}

          {quoteText ? (
            <blockquote className="notes-card__quote">
              <p>{quoteText}</p>
            </blockquote>
          ) : null}
        </>
      )}

      {showChips ? (
        <div className="notes-card__chips">
          {!isHighlight ? (
            hasAnchor ? (
              <button
                type="button"
                className="notes-chip notes-chip--anchor"
                title={t('notes.jumpToNote', { anchor: displayAnchor })}
                aria-label={t('notes.jumpToNote', { anchor: displayAnchor })}
                onClick={onJumpToNote}
                data-note-action="jump"
              >
                {displayAnchor}
              </button>
            ) : (
              <span className="notes-chip notes-chip--muted">{t('notes.noAnchor')}</span>
            )
          ) : !hasAnchor ? (
            <span className="notes-chip notes-chip--muted">{t('notes.noAnchor')}</span>
          ) : null}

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
                data-note-action="jump-bookmark"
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
      ) : null}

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
              {t(isHighlight ? 'notes.highlightDeleteConfirm' : 'notes.deleteConfirm')}
            </span>
            <button
              type="button"
              ref={confirmRef}
              className="notes-card__action notes-card__action--danger"
              onClick={onConfirmDelete}
              disabled={deleting || disabled}
              data-note-action="confirm-delete"
            >
              {deleting ? t('common.deleting') : t('common.delete')}
            </button>
            <button
              type="button"
              className="notes-card__action"
              onClick={onCancelDelete}
              disabled={deleting || disabled}
              data-note-action="cancel-delete"
            >
              {t('common.cancel')}
            </button>
          </>
        ) : editingHighlight ? (
          <>
            <button
              type="button"
              className="notes-card__action"
              onClick={() => onSaveHighlight(draftBody, draftColor)}
              disabled={savingHighlight || disabled}
              data-note-action="save-highlight"
            >
              {savingHighlight ? t('common.saving') : t('notes.saveChanges')}
            </button>
            <button
              type="button"
              className="notes-card__action"
              onClick={onCancelHighlightEdit}
              disabled={savingHighlight || disabled}
              data-note-action="cancel-highlight"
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
              data-note-action={isHighlight ? 'edit-highlight' : 'edit'}
            >
              {isHighlight ? t('notes.editHighlight') : t('common.edit')}
            </button>
            <button
              type="button"
              className="notes-card__action"
              onClick={onDelete}
              disabled={disabled || deleting}
              data-note-action="delete"
            >
              {t('common.delete')}
            </button>
            {isVocabulary ? (
              <button
                type="button"
                className="notes-card__action"
                onClick={onReviewVocabulary}
                disabled={disabled || deleting}
                aria-label={
                  vocabularyWord
                    ? t('notes.reviewWordAria', { word: vocabularyWord })
                    : t('notes.reviewWord')
                }
                data-note-action="review-vocabulary"
              >
                {t('notes.reviewWord')}
              </button>
            ) : null}
            {isHighlight ? (
              <button
                type="button"
                className="notes-card__action"
                onClick={onJumpToNote}
                disabled={disabled || deleting || !hasAnchor}
                title={goToPageLabel}
                aria-label={goToPageLabel}
                data-note-action="go-to-page"
              >
                {t('notes.goToPage')}
              </button>
            ) : (
              <button
                type="button"
                className="notes-card__action"
                onClick={onAsk}
                disabled={disabled || deleting}
                data-note-action="ask"
              >
                {t('notes.askAbout')}
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}
