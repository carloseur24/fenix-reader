/**
 * One context sheet with three sections: Note groups, Notes and Bookmarks.
 *
 * The sheet is deliberately inline, not a fixed overlay: the study shell owns
 * the only scroll region, so opening the picker never creates a second one.
 * Selection is local until Done; the parent owns the actual ref array and the
 * goal text. Checking a group appends its `@slug` mention when the sheet
 * closes; it never sends on its own.
 *
 * Bookmark rows show their linked notes underneath; note rows show their
 * bookmark chips. Nothing displays a raw id.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Bookmark, Note, NoteGroup } from '../../lib/contracts';
import {
  MAX_NOTE_BOOKMARKS,
  bookmarksForNote,
  clipText,
  listGroups,
  loadArtifacts,
  notesForBookmark,
  pageNumber,
  resolveArtifactRefs,
} from '../../lib/artifacts';
import { MAX_TASK_GROUPS } from '../../lib/agent';
import { useT } from '../../i18n';
import { onArtifactsChanged } from './bridge/events';

type Status = 'loading' | 'ready' | 'error';

interface Props {
  open: boolean;
  bookId: string;
  selected: readonly string[];
  /** `@slug` mentions already present in the goal. */
  selectedGroups: readonly string[];
  onDone: (refs: string[], groups: string[], knownSlugs: string[]) => void;
  onClose: () => void;
}

export default function ContextPicker({
  open,
  bookId,
  selected,
  selectedGroups,
  onDone,
  onClose,
}: Props) {
  const { t } = useT();
  const titleId = useId();
  const rootRef = useRef<HTMLElement>(null);
  /** The button that opened this sheet; focus returns there on close. */
  const openerRef = useRef<HTMLElement | null>(null);
  const openedRef = useRef(false);

  const [status, setStatus] = useState<Status>('loading');
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [groups, setGroups] = useState<NoteGroup[]>([]);
  const [draft, setDraft] = useState<string[]>([...selected]);
  const [draftGroups, setDraftGroups] = useState<string[]>([...selectedGroups]);

  const selectedKey = `${selected.join('\u0000')}|${selectedGroups.join('\u0000')}`;

  // Snapshot the opener before the sheet steals focus, then restore it when
  // the sheet closes so keyboard and screen-reader users are not dropped at
  // the top of the document.
  useEffect(() => {
    if (open) {
      if (!openedRef.current) {
        openedRef.current = true;
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        openerRef.current =
          typeof HTMLElement !== 'undefined' && active instanceof HTMLElement ? active : null;
      }
      return undefined;
    }

    if (!openedRef.current) return undefined;
    openedRef.current = false;
    const opener = openerRef.current;
    openerRef.current = null;
    if (!opener || !opener.isConnected) return undefined;

    const frame = requestAnimationFrame(() => {
      if (opener.isConnected) opener.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const load = useCallback(
    async (live: () => boolean) => {
      try {
        const [rows, groupRows] = await Promise.all([
          loadArtifacts(bookId),
          listGroups(bookId).catch((): NoteGroup[] => []),
        ]);
        if (!live()) return;
        setBookmarks(rows.bookmarks);
        setNotes(rows.notes);
        setGroups(groupRows);
        setStatus('ready');
      } catch {
        if (live()) setStatus('error');
      }
    },
    [bookId],
  );

  useEffect(() => {
    if (!open) return undefined;

    setDraft([...selected]);
    setDraftGroups([...selectedGroups]);
    setStatus('loading');
    let cancelled = false;

    void load(() => !cancelled);

    // A note saved from a task card while the picker is open must appear
    // without closing and reopening the sheet.
    const off = onArtifactsChanged((detail) => {
      if (detail.bookId && detail.bookId !== bookId) return;
      void load(() => !cancelled);
    });

    const frame = requestAnimationFrame(() => rootRef.current?.focus());

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      off();
    };
    // `selectedKey` makes an external selection reset the draft; `selected`
    // itself is a new array each render and would reset it constantly.
  }, [open, bookId, selectedKey, load]);

  if (!open) return null;

  const toggle = (id: string) => {
    setDraft((current) => {
      if (current.includes(id)) return current.filter((entry) => entry !== id);
      if (current.length >= MAX_NOTE_BOOKMARKS) return current;
      return [...current, id];
    });
  };

  const toggleGroup = (slug: string) => {
    setDraftGroups((current) => {
      if (current.includes(slug)) return current.filter((entry) => entry !== slug);
      if (current.length >= MAX_TASK_GROUPS) return current;
      return [...current, slug];
    });
  };

  const groupLabel = (group: NoteGroup): string =>
    group.system ? t('notes.vocabularyGroup') : group.name;

  const groupNoteCount = (group: NoteGroup): number =>
    notes.filter((note) => note.groupId === group.id).length;

  const bookmarkLabel = (bookmark: Bookmark): string => {
    const chapter = bookmark.chapterLabel.trim();
    if (chapter) return chapter;
    const page = pageNumber(bookmark.page);
    if (page !== null) return t('ask.refPage', { page });
    return clipText(bookmark.excerpt, 80) || t('ask.refBookmark');
  };

  const noteLabel = (note: Note): string =>
    clipText(note.body, 90) || clipText(note.quote, 90) || t('ask.refNote');

  const countText =
    draft.length + draftGroups.length === 1
      ? t('ask.contextCountOne')
      : t('ask.contextCountMany', { count: draft.length + draftGroups.length });

  const missingCount =
    status === 'ready'
      ? resolveArtifactRefs(draft, { bookmarks, notes }).missing.length
      : 0;

  return (
    <section
      ref={rootRef}
      className="ask-picker"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="ask-picker__head">
        <div className="ask-picker__heading">
          <h4 className="ask-picker__title" id={titleId}>
            {t('ask.pickerTitle')}
          </h4>
          <span className="ask-picker__count">{countText}</span>
          {missingCount > 0 ? (
            <span className="ask-picker__missing">
              {missingCount === 1
                ? t('ask.unavailableCountOne')
                : t('ask.unavailableCountMany', { count: missingCount })}
            </span>
          ) : null}
        </div>
        <button type="button" className="ask-link" onClick={onClose}>
          {t('common.close')}
        </button>
      </header>

      <p className="ask-picker__hint">{t('ask.pickerHint')}</p>

      {status === 'loading' ? <p className="ask-status">{t('ask.loadingContext')}</p> : null}
      {status === 'error' ? (
        <p className="ask-error" role="alert">
          {t('ask.contextError')}
        </p>
      ) : null}

      {status === 'ready' ? (
        <>
          <div className="ask-picker__section">
            <h5 className="ask-picker__section-title">{t('ask.groupsSection')}</h5>
            {groups.length === 0 ? (
              <p className="ask-picker__empty">{t('ask.noGroups')}</p>
            ) : (
              <ul className="ask-picker__rows">
                {groups.map((group) => {
                  const checked = draftGroups.includes(group.slug);
                  const count = groupNoteCount(group);
                  return (
                    <li key={group.id}>
                      <label
                        className={`ask-picker__row${checked ? ' is-selected' : ''}`}
                        data-ask-group={group.slug}
                        data-ask-group-option={group.slug}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleGroup(group.slug)}
                        />
                        <span className="ask-picker__row-main">
                          <span className="ask-picker__label" dir="auto">
                            {groupLabel(group)}
                            <span className="ask-picker__handle"> @{group.slug}</span>
                          </span>
                          <span className="ask-picker__meta">
                            {count === 1
                              ? t('ask.groupNoteCountOne')
                              : t('ask.groupNoteCountMany', { count })}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="ask-picker__hint">{t('ask.groupPickerHint')}</p>
            {draftGroups.length >= MAX_TASK_GROUPS ? (
              <p className="ask-picker__missing">
                {t('ask.groupLimitHint', { count: MAX_TASK_GROUPS })}
              </p>
            ) : null}
          </div>

          <div className="ask-picker__section">
            <h5 className="ask-picker__section-title">{t('ask.notesSection')}</h5>
            {notes.length === 0 ? (
              <p className="ask-picker__empty">{t('ask.noNotes')}</p>
            ) : (
              <ul className="ask-picker__rows">
                {notes.map((note) => {
                  const chips = bookmarksForNote(note, bookmarks);
                  const checked = draft.includes(note.id);
                  return (
                    <li key={note.id}>
                      <label className={`ask-picker__row${checked ? ' is-selected' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(note.id)}
                        />
                        <span className="ask-picker__row-main">
                          <span className="ask-picker__label">{noteLabel(note)}</span>
                          {chips.length > 0 ? (
                            <span className="ask-picker__chips">
                              {chips.slice(0, 4).map((bookmark) => (
                                <span className="ask-picker__chip" key={bookmark.id}>
                                  {bookmarkLabel(bookmark)}
                                </span>
                              ))}
                              {chips.length > 4 ? (
                                <span className="ask-picker__chip">
                                  +{chips.length - 4}
                                </span>
                              ) : null}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="ask-picker__section">
            <h5 className="ask-picker__section-title">{t('ask.bookmarksSection')}</h5>
            {bookmarks.length === 0 ? (
              <p className="ask-picker__empty">{t('ask.noBookmarks')}</p>
            ) : (
              <ul className="ask-picker__rows">
                {bookmarks.map((bookmark) => {
                  const linked = notesForBookmark(notes, bookmark.id);
                  const checked = draft.includes(bookmark.id);
                  return (
                    <li key={bookmark.id}>
                      <label className={`ask-picker__row${checked ? ' is-selected' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(bookmark.id)}
                        />
                        <span className="ask-picker__row-main">
                          <span className="ask-picker__label">{bookmarkLabel(bookmark)}</span>
                          <span className="ask-picker__meta">
                            {linked.length === 1
                              ? t('ask.linkedNotesOne')
                              : t('ask.linkedNotesMany', { count: linked.length })}
                          </span>
                        </span>
                      </label>

                      {linked.length > 0 ? (
                        <ul className="ask-picker__nested">
                          {linked.map((note) => {
                            const noteChecked = draft.includes(note.id);
                            return (
                              <li key={note.id}>
                                <label
                                  className={`ask-picker__row ask-picker__row--nested${
                                    noteChecked ? ' is-selected' : ''
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={noteChecked}
                                    onChange={() => toggle(note.id)}
                                  />
                                  <span className="ask-picker__row-main">
                                    <span className="ask-picker__label">{noteLabel(note)}</span>
                                  </span>
                                </label>
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : null}

      <footer className="ask-picker__foot">
        <button
          type="button"
          className="ask-btn ask-btn--primary"
          onClick={() => onDone(draft, draftGroups, groups.map((group) => group.slug))}
          disabled={status !== 'ready'}
        >
          {t('ask.pickerDone')}
        </button>
      </footer>
    </section>
  );
}
