/**
 * The note composer: body, optional quote, dictation and bookmark links.
 *
 * The panel owns persistence and the note shape. This component owns only the
 * writing experience: dictation inserts final words at the caret, nothing
 * auto-saves, and `onSave(source)` reports whether the mic was used.
 *
 * The bookmark picker is local UI state. It lists the book's bookmarks grouped
 * by chapter, shows each bookmark's current note count, and caps a note at the
 * same 32 links the store enforces.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Bookmark, Note, NoteGroup } from '../../lib/contracts';
import {
  MAX_NOTE_BOOKMARKS,
  clipText,
  matchesQuery,
  notesForBookmark,
  pageNumber,
} from '../../lib/artifacts';
import {
  DICTATION_INSECURE_MESSAGE,
  DICTATION_UNSUPPORTED_HINT,
  useDictation,
} from '../../lib/voice';
import DictationControls from './voice/DictationControls';
import { useT } from '../../i18n';

const MAX_NOTE_LENGTH = 8000;

interface Props {
  mode: 'new' | 'edit';
  bookmarks: readonly Bookmark[];
  /** Every note in the book, for the picker's current link counts. */
  notes: readonly Note[];
  bookmarkIds: readonly string[];
  /** Groups this note can be assigned to. */
  groups: readonly NoteGroup[];
  /** Localized group labels, keyed by group id. */
  groupLabels: ReadonlyMap<string, string>;
  /** Selected group id; empty means ungrouped. */
  groupId: string;
  body: string;
  quote: string;
  /** Chapter label for the quote, when the selection carried one. */
  quoteLabel: string;
  /** Human-readable current position, e.g. "Chapter 3" or "Page 12". */
  anchorLabel: string;
  saving: boolean;
  /** True while no note can be written for this book. */
  disabled: boolean;
  /** Incremented by the panel whenever focus should move into the textarea. */
  focusToken: number;
  error?: string;
  onChangeBody: (value: string) => void;
  onChangeGroup: (groupId: string) => void;
  onToggleBookmark: (id: string) => void;
  onSave: (source?: 'typed' | 'voice') => void;
  onCancel: () => void;
  onRemoveQuote: () => void;
}

export default function NoteComposer({
  mode,
  bookmarks,
  notes,
  bookmarkIds,
  groups,
  groupLabels,
  groupId,
  body,
  quote,
  quoteLabel,
  anchorLabel,
  saving,
  disabled,
  focusToken,
  error,
  onChangeBody,
  onChangeGroup,
  onToggleBookmark,
  onSave,
  onCancel,
  onRemoveQuote,
}: Props) {
  const { t } = useT();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyId = useId();
  const hintId = useId();
  const pickerId = useId();
  const pickerSearchId = useId();
  const groupSelectId = useId();
  const dictation = useDictation();

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');

  /** How much of the session buffer has already been inserted into the body. */
  const committedRef = useRef(0);
  /** Caret to restore after a dictation insertion re-renders the textarea. */
  const caretRef = useRef<number | null>(null);

  const selectedSet = useMemo(() => new Set(bookmarkIds), [bookmarkIds]);
  const knownSet = useMemo(() => new Set(bookmarks.map((bookmark) => bookmark.id)), [bookmarks]);
  const selectedBookmarks = useMemo(
    () => bookmarks.filter((bookmark) => selectedSet.has(bookmark.id)),
    [bookmarks, selectedSet],
  );
  const missingSelected = bookmarkIds.filter((id) => !knownSet.has(id));
  const atLimit = bookmarkIds.length >= MAX_NOTE_BOOKMARKS;
  const controlsDisabled = saving || disabled;

  const labelForBookmark = (bookmark: Bookmark): string => {
    const chapter = bookmark.chapterLabel.trim();
    if (chapter) return chapter;
    const page = pageNumber(bookmark.page);
    return page ? t('notes.pageLabel', { page }) : t('notes.bookmarkFallback');
  };

  const linkedNotesLabel = (count: number): string =>
    count === 1 ? t('notes.linkedNotesOne') : t('notes.linkedNotesMany', { count });

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const bookmark of bookmarks) {
      map.set(bookmark.id, notesForBookmark(notes, bookmark.id).length);
    }
    return map;
  }, [bookmarks, notes]);

  const bookmarkGroups = useMemo(() => {
    const groupLabel = (bookmark: Bookmark): string => {
      const chapter = bookmark.chapterLabel.trim();
      if (chapter) return chapter;
      const page = pageNumber(bookmark.page);
      return page ? t('notes.pageLabel', { page }) : t('notes.savedPlace');
    };

    const byChapter = new Map<string, Bookmark[]>();
    for (const bookmark of bookmarks) {
      const chapter = groupLabel(bookmark);
      const page = pageNumber(bookmark.page);
      const pageLabel = page ? t('notes.pageLabel', { page }) : '';
      if (!matchesQuery(pickerQuery, chapter, bookmark.excerpt, pageLabel)) continue;

      const rows = byChapter.get(chapter);
      if (rows) rows.push(bookmark);
      else byChapter.set(chapter, [bookmark]);
    }
    return Array.from(byChapter, ([label, rows]) => ({ label, rows }));
  }, [bookmarks, pickerQuery, t]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    const end = textarea.value.length;
    try {
      textarea.setSelectionRange(end, end);
    } catch {
      // A browser without selectionRange still focuses; no reason to fail.
    }
  }, [focusToken]);

  // Insert only the new final text, at the cursor the reader left behind.
  // The guard counter makes every run a no-op until a new final chunk lands.
  useEffect(() => {
    const final = dictation.final;
    if (final.length <= committedRef.current) {
      committedRef.current = final.length;
      return;
    }

    const addition = final.slice(committedRef.current).replace(/^\s+/, '');
    committedRef.current = final.length;
    if (!addition) return;

    const textarea = textareaRef.current;
    const start =
      textarea && typeof textarea.selectionStart === 'number'
        ? textarea.selectionStart
        : body.length;
    const end =
      textarea && typeof textarea.selectionEnd === 'number'
        ? textarea.selectionEnd
        : start;

    // One space between a typed word and a dictated one; none at the start of
    // the note or after existing whitespace.
    const before = body.slice(0, start);
    const separator = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
    const insertion = `${separator}${addition}`;

    // The textarea's maxLength only guards typing. An 8,000-character note is
    // the contract, so clamp the insertion and stop the session at the limit.
    const room = MAX_NOTE_LENGTH - (body.length - (end - start));
    if (room <= 0) {
      dictation.stop();
      return;
    }

    const inserted = insertion.slice(0, room);
    caretRef.current = start + inserted.length;
    onChangeBody(`${before}${inserted}${body.slice(end)}`);
  }, [dictation.final, dictation.stop, onChangeBody, body]);

  // Restore the caret after the controlled textarea re-renders with the new
  // body. Runs after layout so the phone keyboard does not jump to the end.
  useLayoutEffect(() => {
    const caret = caretRef.current;
    if (caret === null) return;
    caretRef.current = null;
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    try {
      textarea.setSelectionRange(caret, caret);
    } catch {
      // Leave the browser's caret alone when the range API is unavailable.
    }
  });

  // Saving ends listening; a result that arrives mid-save cannot be committed
  // into a note that is already being written.
  useEffect(() => {
    if (saving) dictation.stop();
  }, [saving, dictation.stop]);

  const usedVoice = dictation.final.trim().length > 0;

  const submit = () => {
    if (saving || disabled || !body.trim()) return;
    dictation.stop();
    onSave(usedVoice ? 'voice' : 'typed');
  };

  const cancel = () => {
    dictation.stop();
    onCancel();
  };

  const hint = dictation.listening
    ? t('artifacts.dictationHintListening')
    : usedVoice
      ? t('artifacts.dictationHintVoice')
      : t('artifacts.dictationHintTyped');

  return (
    <form
      className="notes-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault();
          submit();
          return;
        }
        if (event.key === 'Escape') {
          const tag = (event.target as HTMLElement | null)?.tagName;
          // The language dropdown owns Escape while it is open.
          if (tag === 'SELECT') return;
          // Close only this composer: without this, the mobile sheet's own
          // Escape handler also fires and closes the whole study surface.
          event.stopPropagation();
          event.preventDefault();
          if (pickerOpen) setPickerOpen(false);
          else cancel();
        }
      }}
      aria-label={mode === 'edit' ? t('notes.editNote') : t('notes.newNote')}
    >
      <div className="notes-composer__head">
        <div className="notes-composer__heading">
          <p className="notes-composer__title">
            {mode === 'edit' ? t('notes.editNote') : t('notes.newNote')}
          </p>
          <p className="notes-composer__anchor">
            {t('notes.atAnchor', { anchor: anchorLabel })}
          </p>
        </div>
        <button
          type="button"
          className="notes-composer__back"
          onClick={cancel}
          disabled={saving}
        >
          {t('notes.back')}
        </button>
      </div>

      {quote ? (
        <blockquote className="notes-composer__quote">
          <p className="notes-composer__quote-text">{quote}</p>
          <footer className="notes-composer__quote-foot">
            <span>{quoteLabel || t('notes.selectedText')}</span>
            <button
              type="button"
              className="notes-link-button"
              onClick={onRemoveQuote}
              disabled={controlsDisabled}
            >
              {t('notes.removeQuote')}
            </button>
          </footer>
        </blockquote>
      ) : null}

      <label className="visually-hidden" htmlFor={bodyId}>
        {t('notes.bodyLabel')}
      </label>
      <textarea
        id={bodyId}
        ref={textareaRef}
        className="notes-composer__textarea"
        rows={6}
        value={body}
        maxLength={MAX_NOTE_LENGTH}
        disabled={controlsDisabled}
        placeholder={t('notes.bodyPlaceholder')}
        aria-describedby={hintId}
        onChange={(event) => onChangeBody(event.target.value)}
      />

      <div className="notes-composer__group">
        <label className="notes-composer__group-label" htmlFor={groupSelectId}>
          {t('notes.groupPickerLabel')}
        </label>
        <select
          id={groupSelectId}
          className="notes-composer__group-select"
          value={groupId}
          disabled={controlsDisabled}
          onChange={(event) => onChangeGroup(event.target.value)}
          data-notes-composer-group="true"
        >
          <option value="" data-notes-group-option="ungrouped">
            {t('notes.groupMoveNone')}
          </option>
          {groups.map((group) => (
            <option
              key={group.id}
              value={group.id}
              data-notes-group-option={group.id}
            >
              {groupLabels.get(group.id) ?? group.name}
            </option>
          ))}
        </select>
        {groups.length === 0 ? (
          <p className="notes-composer__group-hint">{t('notes.groupPickerEmpty')}</p>
        ) : null}
      </div>

      {dictation.supported ? (
        <DictationControls dictation={dictation} disabled={controlsDisabled} />
      ) : (
        <p className="notes-composer__dictation-note">
          {t(dictation.secure ? DICTATION_UNSUPPORTED_HINT : DICTATION_INSECURE_MESSAGE)}
        </p>
      )}

      <section className="notes-composer__links" aria-label={t('notes.pickerLabel')}>
        <button
          type="button"
          className="notes-composer__link-toggle"
          aria-expanded={pickerOpen}
          aria-controls={pickerOpen ? pickerId : undefined}
          onClick={() => setPickerOpen((open) => !open)}
          disabled={controlsDisabled}
        >
          <span>
            {bookmarkIds.length > 0
              ? t('notes.linkBookmarksCount', { count: bookmarkIds.length })
              : t('notes.linkBookmarks')}
          </span>
          <span className="notes-composer__link-glyph" aria-hidden="true">
            {pickerOpen ? '−' : '+'}
          </span>
        </button>

        {bookmarkIds.length > 0 ? (
          <ul className="notes-composer__selected" aria-label={t('notes.selectedLinks')}>
            {selectedBookmarks.map((bookmark) => {
              const label = labelForBookmark(bookmark);
              return (
                <li key={bookmark.id}>
                  <button
                    type="button"
                    className="notes-chip notes-chip--selected"
                    onClick={() => onToggleBookmark(bookmark.id)}
                    disabled={controlsDisabled}
                    aria-label={t('notes.removeBookmarkLink', { label })}
                  >
                    {label}
                    <span aria-hidden="true"> ×</span>
                  </button>
                </li>
              );
            })}
            {missingSelected.map((id) => (
              <li key={id}>
                <button
                  type="button"
                  className="notes-chip notes-chip--missing"
                  onClick={() => onToggleBookmark(id)}
                  disabled={controlsDisabled}
                  aria-label={t('notes.removeBookmarkLink', {
                    label: t('notes.unavailableBookmark'),
                  })}
                >
                  {t('notes.unavailableBookmark')}
                  <span aria-hidden="true"> ×</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {pickerOpen ? (
          <div className="notes-picker" id={pickerId} role="group" aria-label={t('notes.pickerLabel')}>
            <p className="notes-picker__hint">{t('notes.pickerHint')}</p>
            {atLimit ? <p className="notes-picker__limit">{t('notes.linkLimit')}</p> : null}

            {bookmarks.length > 0 ? (
              <>
                <label className="visually-hidden" htmlFor={pickerSearchId}>
                  {t('notes.pickerSearch')}
                </label>
                <input
                  id={pickerSearchId}
                  className="notes-picker__search"
                  type="search"
                  value={pickerQuery}
                  placeholder={t('notes.pickerSearch')}
                  disabled={controlsDisabled}
                  onChange={(event) => setPickerQuery(event.target.value)}
                  onKeyDown={(event) => {
                    // Enter searches within the picker; it must not submit the
                    // note form.
                    if (event.key === 'Enter') event.preventDefault();
                  }}
                />
              </>
            ) : null}

            {bookmarks.length === 0 ? (
              <p className="notes-picker__empty">{t('notes.pickerEmpty')}</p>
            ) : bookmarkGroups.length === 0 ? (
              <p className="notes-picker__empty">
                {t('notes.pickerNoMatch', { query: pickerQuery.trim() })}
              </p>
            ) : (
              <div className="notes-picker__groups">
                {bookmarkGroups.map((group) => (
                  <div className="notes-picker__group" key={group.label}>
                    <p className="notes-picker__group-title">{clipText(group.label, 80)}</p>
                    <ul className="notes-picker__rows">
                      {group.rows.map((bookmark) => {
                        const checked = selectedSet.has(bookmark.id);
                        const page = pageNumber(bookmark.page);
                        const count = counts.get(bookmark.id) ?? 0;
                        const blocked = !checked && atLimit;
                        return (
                          <li key={bookmark.id}>
                            <label
                              className={`notes-picker__row${checked ? ' is-selected' : ''}`}
                              title={blocked ? t('notes.linkLimit') : undefined}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={controlsDisabled || blocked}
                                onChange={() => onToggleBookmark(bookmark.id)}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') event.preventDefault();
                                }}
                              />
                              <span className="notes-picker__row-main">
                                <span className="notes-picker__excerpt">
                                  {clipText(bookmark.excerpt, 90) || t('notes.bookmarkFallback')}
                                </span>
                                {page ? (
                                  <span className="notes-picker__meta">
                                    {t('notes.pageLabel', { page })}
                                  </span>
                                ) : null}
                              </span>
                              <span className="notes-picker__count">{linkedNotesLabel(count)}</span>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </section>

      {error ? (
        <p className="notes-composer__error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="notes-composer__foot">
        <span id={hintId} className="notes-composer__hint">
          {hint}
        </span>
        <div className="notes-composer__buttons">
          <button
            type="button"
            className="notes-btn notes-btn--quiet notes-composer__cancel"
            onClick={cancel}
            disabled={controlsDisabled}
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className="notes-btn notes-btn--primary notes-composer__save"
            disabled={controlsDisabled || !body.trim()}
          >
            {saving
              ? t('common.saving')
              : mode === 'edit'
                ? t('notes.saveChanges')
                : t('notes.saveNote')}
          </button>
        </div>
      </div>
    </form>
  );
}
