/**
 * Notes: the book's writing surface.
 *
 * One list, one scroller (the study shell owns it), and one primary action.
 * Filters are derived in memory from the book's notes — there is no extra
 * index and no query per chip. A note owns its anchor and its bookmark links;
 * deleting either side never deletes the other.
 *
 * The composer is a sheet inside the view on desktop and a full-height step on
 * mobile (CSS only). Saves write the note body first, then validate links, so a
 * stale bookmark id can never cost the reader their text.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Bookmark, BookRecord, Note, Progress } from '../../lib/contracts';
import {
  announceAnnotation,
  bookmarksForNote,
  errorMessage,
  foldSearch,
  goToPdfPage,
  isEpubCfi,
  linkNoteToBookmarks,
  listBookmarks,
  loadArtifacts,
  makeNote,
  matchesQuery,
  normalizeBookmarkIds,
  onReaderSelection,
  outlineLabelForCfi,
  pageNumber,
  percentNumber,
  removeAnnotation,
  removeNote,
  resolveChapterLabel,
  saveNote,
  sortNotes,
  updateNote,
  type SelectionSnapshot,
} from '../../lib/artifacts';
import { get } from '../../lib/db';
import { loadOutline, type StudyOutline } from '../../lib/study';
import { useT } from '../../i18n';
import { useReaderHandle } from '../epub/reader-context';
import { clearRailFocus, setRailFocus, type RailFocus } from '../chrome/rail-store';
import NoteCard from './NoteCard';
import NoteComposer from './NoteComposer';
import './notes.css';

type Filter = 'all' | 'linked' | 'standalone' | 'chapter';
type Status = 'loading' | 'ready' | 'error';

interface Anchor {
  cfi?: string;
  page?: number;
}

interface ComposerDraft {
  mode: 'new' | 'edit';
  noteId?: string;
  body: string;
  quote: string;
  quoteLabel: string;
  /** `undefined` means "capture the reader position when saving". */
  anchor?: Anchor;
  anchorLabel: string;
  bookmarkIds: string[];
  /** True once the reader adds or removes a link in this draft. */
  linksTouched: boolean;
  /** True when the quote came from a live reader selection. */
  fromSelection: boolean;
}

interface Props {
  book: BookRecord;
  focus: RailFocus | null;
}

function noteHasAnchor(note: Note, kind: 'epub' | 'pdf' | null): boolean {
  if (kind === 'pdf') return pageNumber(note.page) !== null;
  return isEpubCfi(note.cfi) || pageNumber(note.page) !== null;
}

function noteAnchor(note: Note): Anchor {
  const anchor: Anchor = {};
  if (isEpubCfi(note.cfi)) anchor.cfi = note.cfi.trim();
  const page = pageNumber(note.page);
  if (page !== null) anchor.page = page;
  return anchor;
}

function bookmarkAnchor(bookmark: Bookmark): Anchor {
  const anchor: Anchor = {};
  if (isEpubCfi(bookmark.cfi)) anchor.cfi = bookmark.cfi.trim();
  const page = pageNumber(bookmark.page);
  if (page !== null) anchor.page = page;
  return anchor;
}

/**
 * A jump is invisible while the mobile bottom sheet covers the reader. Close
 * it through the sheet's own grab button (the public affordance PlayerBar
 * uses). No-op on desktop.
 */
function revealReaderOnMobile(): void {
  if (typeof window === 'undefined') return;
  if (typeof window.matchMedia !== 'function') return;
  if (!window.matchMedia('(max-width: 1023px)').matches) return;
  document.querySelector<HTMLButtonElement>('[data-sheet-grab]')?.click();
}

export default function NotesPanel({ book, focus }: Props) {
  const { t } = useT();
  const handle = useReaderHandle();
  const handleRef = useRef(handle);
  handleRef.current = handle;
  const tRef = useRef(t);
  tRef.current = t;

  const titleId = useId();
  const searchId = useId();

  const [status, setStatus] = useState<Status>('loading');
  const [notes, setNotes] = useState<Note[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [outline, setOutline] = useState<StudyOutline | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const [draft, setDraft] = useState<ComposerDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const [composerKey, setComposerKey] = useState(0);

  const hasBook = Boolean(book?.id);
  const bookKind = book?.kind ?? null;
  const canWrite = status === 'ready' && hasBook;

  // ------------------------------------------------------------------ //
  // Load the book's rows once per book / explicit retry                 //
  // ------------------------------------------------------------------ //

  useEffect(() => {
    let cancelled = false;

    setStatus('loading');
    setNotes([]);
    setBookmarks([]);
    setOutline(null);
    setProgress(null);
    setQuery('');
    setFilter('all');
    setNotice(null);
    setLoadError(null);
    setComposerError(null);
    setRowErrors({});
    setPendingDeleteId(null);
    setDeletingId(null);
    setHighlightedId(null);
    setDraft(null);
    setSaving(false);

    if (!book?.id) {
      setStatus('error');
      setLoadError(tRef.current('notes.noBook'));
      return () => {
        cancelled = true;
      };
    }

    void (async () => {
      try {
        const [artifacts, outlineRow, progressRow] = await Promise.all([
          loadArtifacts(book.id),
          loadOutline(book.id).catch(() => null),
          get('progress', book.id).catch(() => undefined),
        ]);
        if (cancelled) return;
        setNotes(artifacts.notes);
        setBookmarks(artifacts.bookmarks);
        setOutline(outlineRow ?? null);
        setProgress(progressRow ?? null);
        setStatus('ready');
      } catch (reason) {
        if (cancelled) return;
        setStatus('error');
        setLoadError(errorMessage(reason, tRef.current('notes.readError')));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [book?.id, reloadKey]);

  const refreshProgress = useCallback(async () => {
    if (!book?.id) return;
    try {
      const row = await get('progress', book.id);
      setProgress(row ?? null);
    } catch {
      // A jump or save can still work from the rows already on screen.
    }
  }, [book?.id]);

  const readLiveCfi = useCallback((): string => {
    try {
      const cfi = handle?.getLocation().cfi;
      return isEpubCfi(cfi) ? cfi.trim() : '';
    } catch {
      return '';
    }
  }, [handle]);

  // ------------------------------------------------------------------ //
  // Labels, chapter keys and derived lists                              //
  // ------------------------------------------------------------------ //

  const labelForNote = useCallback(
    (note: Note): string => {
      const savedCfi = isEpubCfi(progress?.cfi) ? progress!.cfi.trim() : '';
      const noteCfi = isEpubCfi(note.cfi) ? note.cfi.trim() : '';
      const samePosition = Boolean(noteCfi && savedCfi && noteCfi === savedCfi);
      return resolveChapterLabel(
        {
          kind: bookKind,
          cfi: noteCfi || undefined,
          page: note.page,
          percent: samePosition ? percentNumber(progress?.percent) ?? undefined : undefined,
          outline,
        },
        t,
      );
    },
    [bookKind, outline, progress, t],
  );

  const labelForBookmark = useCallback(
    (bookmark: Bookmark): string => {
      const stored = bookmark.chapterLabel.trim();
      if (stored) return stored;
      return resolveChapterLabel(
        { kind: bookKind, cfi: bookmark.cfi, page: bookmark.page, outline },
        t,
      );
    },
    [bookKind, outline, t],
  );

  const currentAnchorLabel = useCallback((): string => {
    if (bookKind === 'pdf') {
      const page = pageNumber(progress?.page);
      return page ? t('notes.pageLabel', { page }) : t('notes.currentPosition');
    }

    const live = readLiveCfi();
    const saved = isEpubCfi(progress?.cfi) ? progress!.cfi.trim() : '';
    const cfi = live || saved;
    if (!cfi) return t('notes.currentPosition');

    const percent =
      saved && cfi === saved ? percentNumber(progress?.percent) ?? undefined : undefined;
    return resolveChapterLabel({ kind: bookKind, cfi, percent, outline }, t);
  }, [bookKind, outline, progress, readLiveCfi, t]);

  const readAnchor = useCallback(async (): Promise<Anchor> => {
    if (!book?.id) return {};
    const fresh = await get('progress', book.id).catch(() => undefined);
    setProgress(fresh ?? null);

    if (bookKind === 'pdf') {
      const page = pageNumber(fresh?.page);
      return page ? { page } : {};
    }

    const live = readLiveCfi();
    const saved = isEpubCfi(fresh?.cfi) ? fresh!.cfi.trim() : '';
    const cfi = live || saved;
    return cfi ? { cfi } : {};
  }, [book?.id, bookKind, readLiveCfi]);

  const chapterKeyForNote = useCallback(
    (note: Note): string => {
      if (bookKind === 'pdf') {
        const page = pageNumber(note.page);
        return page ? `page:${page}` : '';
      }

      const cfi = isEpubCfi(note.cfi) ? note.cfi.trim() : '';
      if (cfi) {
        const label = outlineLabelForCfi(outline, cfi);
        if (label) return `label:${foldSearch(label)}`;
      }

      const page = pageNumber(note.page);
      return page ? `page:${page}` : '';
    },
    [bookKind, outline],
  );

  // Live location is read when the filter actually runs. The callback changes
  // with the handle/progress/outline, so picking “This chapter” reads the
  // reader's current CFI, not the one captured on a previous render.
  const currentChapterKey = useCallback((): string => {
    if (bookKind === 'pdf') {
      const page = pageNumber(progress?.page);
      return page ? `page:${page}` : '';
    }

    const live = readLiveCfi();
    const saved = isEpubCfi(progress?.cfi) ? progress!.cfi.trim() : '';
    const cfi = live || saved;
    if (!cfi) return '';

    const label = outlineLabelForCfi(outline, cfi);
    return label ? `label:${foldSearch(label)}` : '';
  }, [bookKind, progress, outline, readLiveCfi]);

  const bookmarkLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const bookmark of bookmarks) map.set(bookmark.id, labelForBookmark(bookmark));
    return map;
  }, [bookmarks, labelForBookmark]);

  const noteLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const note of notes) map.set(note.id, labelForNote(note));
    return map;
  }, [notes, labelForNote]);

  const noteBookmarks = useMemo(() => {
    const map = new Map<string, Bookmark[]>();
    for (const note of notes) map.set(note.id, bookmarksForNote(note, bookmarks));
    return map;
  }, [notes, bookmarks]);

  const knownBookmarkIds = useMemo(
    () => new Set(bookmarks.map((bookmark) => bookmark.id)),
    [bookmarks],
  );

  const noteMissingLinks = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const note of notes) {
      const missing = normalizeBookmarkIds(note.bookmarkIds).filter(
        (id) => !knownBookmarkIds.has(id),
      );
      if (missing.length > 0) map.set(note.id, missing);
    }
    return map;
  }, [notes, knownBookmarkIds]);

  const filteredNotes = useMemo(() => {
    const chapterKey = filter === 'chapter' ? currentChapterKey() : '';
    return notes.filter((note) => {
      const ids = normalizeBookmarkIds(note.bookmarkIds);
      if (filter === 'linked' && ids.length === 0) return false;
      if (filter === 'standalone' && ids.length > 0) return false;
      if (filter === 'chapter') {
        const key = chapterKeyForNote(note);
        if (!key || key !== chapterKey) return false;
      }
      if (!query.trim()) return true;

      const bookmarkText = (noteBookmarks.get(note.id) ?? [])
        .map((bookmark) => bookmarkLabels.get(bookmark.id) ?? bookmark.chapterLabel)
        .join(' ');
      return matchesQuery(
        query,
        noteLabels.get(note.id),
        note.quote,
        note.body,
        bookmarkText,
      );
    });
  }, [
    notes,
    filter,
    query,
    chapterKeyForNote,
    currentChapterKey,
    noteBookmarks,
    noteLabels,
    bookmarkLabels,
  ]);

  const countText =
    filteredNotes.length === 0
      ? t('notes.countZero')
      : filteredNotes.length === 1
        ? t('notes.countOne')
        : t('notes.countMany', { count: filteredNotes.length });

  // ------------------------------------------------------------------ //
  // Composer lifecycle                                                 //
  // ------------------------------------------------------------------ //

  const startComposer = (next: ComposerDraft) => {
    setComposerError(null);
    setNotice(null);
    setPendingDeleteId(null);
    setRowErrors({});
    setHighlightedId(null);
    setDraft(next);
    setComposerKey((value) => value + 1);
    setFocusToken((value) => value + 1);
  };

  const openNewNote = () => {
    if (!canWrite || saving || draft) return;
    void refreshProgress();
    startComposer({
      mode: 'new',
      body: '',
      quote: '',
      quoteLabel: '',
      anchor: undefined,
      anchorLabel: currentAnchorLabel(),
      bookmarkIds: [],
      linksTouched: false,
      fromSelection: false,
    });
  };

  const openNewNoteFromBookmark = useCallback(
    (bookmark: Bookmark) => {
      if (!canWrite || saving) return;

      if (draft) {
        setDraft({
          ...draft,
          bookmarkIds: normalizeBookmarkIds([...draft.bookmarkIds, bookmark.id]),
          linksTouched: true,
        });
        setFocusToken((value) => value + 1);
        setComposerError(null);
        setNotice(null);
        return;
      }

      startComposer({
        mode: 'new',
        body: '',
        quote: '',
        quoteLabel: '',
        anchor: bookmarkAnchor(bookmark),
        anchorLabel: labelForBookmark(bookmark),
        bookmarkIds: [bookmark.id],
        linksTouched: false,
        fromSelection: false,
      });
    },
    // `startComposer` is intentionally not a dependency: it only calls setters.
    [canWrite, saving, draft, labelForBookmark],
  );

  const openEdit = (note: Note) => {
    if (!canWrite || saving || draft) return;
    const label = noteLabels.get(note.id) ?? labelForNote(note);
    startComposer({
      mode: 'edit',
      noteId: note.id,
      body: note.body,
      quote: note.quote ?? '',
      quoteLabel: label,
      anchor: noteAnchor(note),
      anchorLabel: label,
      bookmarkIds: normalizeBookmarkIds(note.bookmarkIds),
      linksTouched: false,
      fromSelection: false,
    });
  };

  const openNewNoteFromSelection = useCallback(
    (selection: SelectionSnapshot) => {
      if (status !== 'ready' || !canWrite || saving) return;

      const selectionCfi =
        bookKind === 'epub' && isEpubCfi(selection.cfiRange)
          ? selection.cfiRange.trim()
          : '';
      const anchor: Anchor | undefined = selectionCfi ? { cfi: selectionCfi } : undefined;
      const quoteLabel = selection.chapterLabel.trim() || t('notes.selectedText');

      // A selection during an edit must not replace the edit's body. During a
      // new note it only replaces the quote, keeping whatever was typed.
      if (draft) {
        if (draft.mode === 'edit') return;
        setDraft({
          ...draft,
          quote: selection.text,
          quoteLabel,
          anchor,
          anchorLabel: selection.chapterLabel.trim() || currentAnchorLabel(),
          fromSelection: true,
        });
        setFocusToken((value) => value + 1);
        setComposerError(null);
        setNotice(null);
        return;
      }

      startComposer({
        mode: 'new',
        body: '',
        quote: selection.text,
        quoteLabel,
        anchor,
        anchorLabel: selection.chapterLabel.trim() || currentAnchorLabel(),
        bookmarkIds: [],
        linksTouched: false,
        fromSelection: true,
      });
    },
    [status, canWrite, saving, bookKind, draft, t, currentAnchorLabel],
  );

  const changeBody = (value: string) => {
    setComposerError(null);
    setDraft((current) => (current ? { ...current, body: value } : current));
  };

  const toggleBookmark = (id: string) => {
    setComposerError(null);
    setDraft((current) => {
      if (!current) return current;
      const has = current.bookmarkIds.includes(id);
      const bookmarkIds = has
        ? current.bookmarkIds.filter((value) => value !== id)
        : normalizeBookmarkIds([...current.bookmarkIds, id]);
      return { ...current, bookmarkIds, linksTouched: true };
    });
  };

  const removeQuote = () => {
    setComposerError(null);
    setDraft((current) => (current ? { ...current, quote: '', quoteLabel: '' } : current));
  };

  const closeComposer = () => {
    if (saving) return;
    setDraft(null);
    setComposerError(null);
  };

  const droppedNotice = (count: number, mode: 'saved' | 'updated'): string => {
    if (mode === 'saved') {
      return count === 1
        ? t('notes.savedWithDropsOne')
        : t('notes.savedWithDropsMany', { count });
    }
    return count === 1
      ? t('notes.updatedWithDropsOne')
      : t('notes.updatedWithDropsMany', { count });
  };

  const saveDraft = async (source: 'typed' | 'voice' = 'typed') => {
    if (!draft || saving || !book?.id) return;
    const body = draft.body.trim();
    if (!body) return;

    setSaving(true);
    setComposerError(null);
    setNotice(null);
    setRowErrors({});

    try {
      if (draft.mode === 'edit' && draft.noteId) {
        const updated = await updateNote(draft.noteId, {
          body,
          quote: draft.quote.trim(),
          ...(draft.linksTouched ? { bookmarkIds: draft.bookmarkIds } : {}),
        });
        if (!updated) throw new Error(t('notes.noteMissing'));

        let stored = updated;
        let dropped = 0;
        let linkWarning = false;

        if (draft.linksTouched && draft.bookmarkIds.length > 0) {
          let knownIds: Set<string> = knownBookmarkIds;
          try {
            const fresh = await listBookmarks(book.id);
            setBookmarks(fresh);
            knownIds = new Set(fresh.map((bookmark) => bookmark.id));
          } catch {
            // Fall back to the ids already on screen; the body is saved.
          }
          const linked = linkNoteToBookmarks(updated, draft.bookmarkIds, knownIds);
          dropped = linked.dropped.length;
          if (dropped > 0) {
            try {
              const pruned = await updateNote(updated.id, { bookmarkIds: linked.accepted });
              if (pruned) stored = pruned;
              else {
                dropped = 0;
                linkWarning = true;
              }
            } catch {
              dropped = 0;
              linkWarning = true;
            }
          }
        }

        setNotes((current) =>
          sortNotes(current.map((note) => (note.id === stored.id ? stored : note))),
        );
        setFilter('all');
        setQuery('');
        setDraft(null);
        setHighlightedId(stored.id);
        setNotice(
          linkWarning
            ? t('notes.linksUpdateFailed')
            : dropped > 0
              ? droppedNotice(dropped, 'updated')
              : t('notes.noteUpdated'),
        );
        void refreshProgress();
        return;
      }

      const anchor = draft.anchor === undefined ? await readAnchor() : draft.anchor;
      const cfi = bookKind === 'epub' && isEpubCfi(anchor.cfi) ? anchor.cfi.trim() : '';
      const page = pageNumber(anchor.page);
      const note = makeNote({
        bookId: book.id,
        ...(cfi ? { cfi } : {}),
        ...(page !== null ? { page } : {}),
        quote: draft.quote,
        body,
        source,
        bookmarkIds: draft.bookmarkIds,
      });

      // The body is durable before link validation can fail.
      await saveNote(note);

      let stored = note;
      let dropped = 0;
      let linkWarning = false;
      if (note.bookmarkIds?.length) {
        let knownIds: Set<string> = knownBookmarkIds;
        try {
          const fresh = await listBookmarks(book.id);
          setBookmarks(fresh);
          knownIds = new Set(fresh.map((bookmark) => bookmark.id));
        } catch {
          // Fall back to the ids already on screen; the body is saved.
        }
        const linked = linkNoteToBookmarks(note, note.bookmarkIds, knownIds);
        dropped = linked.dropped.length;
        if (dropped > 0) {
          try {
            await saveNote(linked.note);
            stored = linked.note;
          } catch {
            dropped = 0;
            linkWarning = true;
          }
        }
      }

      setNotes((current) => sortNotes([stored, ...current.filter((row) => row.id !== stored.id)]));
      setFilter('all');
      setQuery('');
      setDraft(null);
      setHighlightedId(stored.id);
      setNotice(
        linkWarning
          ? t('notes.linksUpdateFailed')
          : dropped > 0
            ? droppedNotice(dropped, 'saved')
            : t('notes.noteSaved'),
      );

      if (draft.fromSelection && draft.anchor?.cfi && cfi && draft.anchor.cfi === cfi) {
        announceAnnotation(stored.id, cfi);
      }

      void refreshProgress();
    } catch (reason) {
      setComposerError(
        errorMessage(
          reason,
          draft.mode === 'edit' ? t('notes.updateFailed') : t('notes.saveFailed'),
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  // ------------------------------------------------------------------ //
  // Delete (inline-confirmed, notes only)                              //
  // ------------------------------------------------------------------ //

  const beginDelete = (id: string) => {
    if (saving || deletingId || draft) return;
    setPendingDeleteId(id);
    setRowErrors((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  const cancelDelete = () => setPendingDeleteId(null);

  const confirmDelete = async (note: Note) => {
    if (deletingId || saving) return;

    setDeletingId(note.id);
    setPendingDeleteId(null);
    setNotice(null);
    setNotes((current) => current.filter((row) => row.id !== note.id));
    const editingThis = draft?.mode === 'edit' && draft.noteId === note.id;

    try {
      await removeNote(note.id);
      removeAnnotation(note.id);
      if (editingThis) {
        setDraft(null);
        setComposerError(null);
      }
      if (highlightedId === note.id) setHighlightedId(null);
      setNotice(t('notes.noteDeleted'));
    } catch (reason) {
      setNotes((current) => sortNotes([...current, note]));
      setRowErrors((current) => ({
        ...current,
        [note.id]: errorMessage(reason, t('notes.deleteFailed')),
      }));
    } finally {
      setDeletingId(null);
    }
  };

  // ------------------------------------------------------------------ //
  // Reader jumps                                                       //
  // ------------------------------------------------------------------ //

  const jumpTo = async (
    noteId: string,
    target: { cfi?: string; page?: number },
    kind: 'note' | 'bookmark',
  ) => {
    const invalid = kind === 'note' ? t('notes.noteInvalid') : t('notes.bookmarkInvalid');
    setRowErrors((current) => {
      if (!(noteId in current)) return current;
      const next = { ...current };
      delete next[noteId];
      return next;
    });

    if (bookKind === 'pdf') {
      const page = pageNumber(target.page);
      if (page === null) {
        setRowErrors((current) => ({ ...current, [noteId]: invalid }));
        return;
      }
      goToPdfPage(page);
      revealReaderOnMobile();
      return;
    }

    const cfi = isEpubCfi(target.cfi) ? target.cfi.trim() : '';
    const page = pageNumber(target.page);
    if (!cfi && page === null) {
      setRowErrors((current) => ({ ...current, [noteId]: invalid }));
      return;
    }

    const reader = handleRef.current;
    if (!reader) {
      setRowErrors((current) => ({ ...current, [noteId]: t('notes.bookOpening') }));
      return;
    }

    try {
      await reader.goTo(cfi ? { cfi } : { page: page ?? 1 });
      revealReaderOnMobile();
    } catch {
      setRowErrors((current) => ({ ...current, [noteId]: invalid }));
    }
  };

  // ------------------------------------------------------------------ //
  // Cross-feature focus and the quiz hand-off                          //
  // ------------------------------------------------------------------ //

  const handledFocusRef = useRef<string | null>(null);

  useEffect(() => {
    if (!focus || focus.view !== 'notes') {
      handledFocusRef.current = null;
      return;
    }
    if (status !== 'ready') return;

    const key = `${focus.id ?? ''}|${focus.intent ?? ''}`;
    if (handledFocusRef.current === key) return;
    handledFocusRef.current = key;

    setHighlightedId(null);
    const id = typeof focus.id === 'string' ? focus.id.trim() : '';
    if (id.startsWith('note_')) {
      const match = notes.find((note) => note.id === id);
      if (match) {
        setFilter('all');
        setQuery('');
        setPendingDeleteId(null);
        setRowErrors({});
        setHighlightedId(match.id);
      } else {
        setNotice(t('notes.noteMissing'));
      }
    } else if (id.startsWith('bm_')) {
      const bookmark = bookmarks.find((row) => row.id === id);
      if (bookmark) openNewNoteFromBookmark(bookmark);
      else setNotice(t('notes.bookmarkMissing'));
    }

    clearRailFocus();
  }, [focus, status, notes, bookmarks, openNewNoteFromBookmark, t]);

  const selectionHandlerRef = useRef<(selection: SelectionSnapshot) => void>(() => {});
  selectionHandlerRef.current = openNewNoteFromSelection;

  useEffect(() => {
    if (!hasBook) return undefined;
    return onReaderSelection((selection) => selectionHandlerRef.current(selection));
  }, [hasBook, book?.id]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const changeFilter = (next: Filter) => {
    if (next === filter) return;
    setFilter(next);
    setPendingDeleteId(null);
    setRowErrors({});
    setHighlightedId(null);
  };

  const changeQuery = (value: string) => {
    setQuery(value);
    setPendingDeleteId(null);
    setRowErrors({});
    setHighlightedId(null);
  };

  const askAbout = (note: Note) => {
    if (draft || saving) return;
    setRailFocus({ view: 'ask', id: note.id, intent: 'explain-passage' });
  };

  /**
   * RailFocus has no array field. For `quiz-notes`, `id` carries the filtered
   * note ids comma-separated; note ids are `note_<uuid>` and never contain a
   * comma. Phase 6 owns reading this and sending the goal.
   */
  const studyFilteredNotes = () => {
    if (draft || filteredNotes.length === 0) return;
    setRailFocus({
      view: 'ask',
      intent: 'quiz-notes',
      id: filteredNotes.map((note) => note.id).join(','),
    });
  };

  if (!hasBook) {
    return (
      <section className="notes-surface" data-view="notes" aria-labelledby={titleId}>
        <header className="notes-head">
          <div className="notes-head__title-row">
            <h3 id={titleId} className="notes-head__title">
              {t('notes.title')}
            </h3>
          </div>
          <div className="notes-head__actions">
            <button type="button" className="notes-btn notes-btn--primary" disabled>
              {t('notes.newNote')}
            </button>
          </div>
        </header>
        <p className="notes-status">{t('notes.noBook')}</p>
      </section>
    );
  }

  const isEmpty = status === 'ready' && notes.length === 0;
  const composing = draft !== null;
  const filters: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: t('notes.filterAll') },
    { id: 'linked', label: t('notes.filterLinked') },
    { id: 'standalone', label: t('notes.filterStandalone') },
    { id: 'chapter', label: t('notes.filterChapter') },
  ];

  return (
    <section
      className={`notes-surface${composing ? ' is-composing' : ''}`}
      data-view="notes"
      aria-labelledby={titleId}
    >
      <header className="notes-head">
        <div className="notes-head__title-row">
          <h3 id={titleId} className="notes-head__title">
            {t('notes.title')}
          </h3>
          {status === 'ready' ? <span className="notes-head__count">{countText}</span> : null}
        </div>

        {isEmpty ? null : (
          <div className="notes-head__actions">
            <button
              type="button"
              className="notes-btn notes-btn--primary"
              onClick={openNewNote}
              disabled={!canWrite || saving || composing}
            >
              {t('notes.newNote')}
            </button>
            {status === 'ready' ? (
              <button
                type="button"
                className="notes-btn notes-btn--quiet"
                onClick={studyFilteredNotes}
                disabled={filteredNotes.length === 0 || composing}
                title={
                  filteredNotes.length === 0 ? t('notes.studyNoMatches') : undefined
                }
              >
                {t('notes.studyNotes')}
              </button>
            ) : null}
          </div>
        )}

        <label className="visually-hidden" htmlFor={searchId}>
          {t('notes.searchLabel')}
        </label>
        <input
          id={searchId}
          className="notes-search"
          type="search"
          value={query}
          placeholder={t('notes.searchPlaceholder')}
          disabled={status !== 'ready'}
          onChange={(event) => changeQuery(event.target.value)}
        />

        <div className="notes-filters" role="group" aria-label={t('notes.filterLabel')}>
          {filters.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="notes-filter"
              aria-pressed={filter === entry.id}
              disabled={status !== 'ready'}
              onClick={() => changeFilter(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </header>

      {notice ? (
        <p className="notes-notice" role="status">
          {notice}
        </p>
      ) : null}

      {status === 'loading' ? <p className="notes-status">{t('notes.loading')}</p> : null}

      {status === 'error' ? (
        <div className="notes-status notes-status--error" role="alert">
          <p>{loadError ?? t('notes.readError')}</p>
          <button
            type="button"
            className="notes-btn notes-btn--quiet"
            onClick={() => setReloadKey((value) => value + 1)}
          >
            {t('common.retry')}
          </button>
        </div>
      ) : null}

      {draft ? (
        <NoteComposer
          key={composerKey}
          mode={draft.mode}
          bookmarks={bookmarks}
          notes={notes}
          bookmarkIds={draft.bookmarkIds}
          body={draft.body}
          quote={draft.quote}
          quoteLabel={draft.quoteLabel}
          anchorLabel={draft.anchorLabel}
          saving={saving}
          disabled={!canWrite}
          focusToken={focusToken}
          error={composerError ?? undefined}
          onChangeBody={changeBody}
          onToggleBookmark={toggleBookmark}
          onSave={(source) => void saveDraft(source)}
          onCancel={closeComposer}
          onRemoveQuote={removeQuote}
        />
      ) : null}

      {status === 'ready' && !(isEmpty && composing) ? (
        isEmpty ? (
          <div className="notes-empty">
            <p className="notes-empty__sentence">{t('notes.empty')}</p>
            <button
              type="button"
              className="notes-btn notes-btn--primary"
              onClick={openNewNote}
              disabled={!canWrite || saving || composing}
            >
              {t('notes.newNote')}
            </button>
          </div>
        ) : filteredNotes.length === 0 ? (
          <p className="notes-status">
            {query.trim()
              ? t('notes.noMatches', { query: query.trim() })
              : t('notes.noFilter')}
          </p>
        ) : (
          <ul className="notes-list">
            {filteredNotes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                anchorLabel={noteLabels.get(note.id) ?? ''}
                hasAnchor={noteHasAnchor(note, bookKind)}
                bookmarks={noteBookmarks.get(note.id) ?? []}
                bookmarkLabels={bookmarkLabels}
                missingBookmarkIds={noteMissingLinks.get(note.id) ?? []}
                pendingDelete={pendingDeleteId === note.id}
                deleting={deletingId === note.id}
                disabled={saving || deletingId !== null || composing}
                highlighted={highlightedId === note.id}
                error={rowErrors[note.id]}
                onJumpToNote={() => void jumpTo(note.id, note, 'note')}
                onJumpToBookmark={(bookmark) => void jumpTo(note.id, bookmark, 'bookmark')}
                onBeginEdit={() => openEdit(note)}
                onDelete={() => beginDelete(note.id)}
                onConfirmDelete={() => void confirmDelete(note)}
                onCancelDelete={cancelDelete}
                onAsk={() => askAbout(note)}
              />
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
