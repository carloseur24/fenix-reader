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
 *
 * A reader selection reaches this panel only through the rail focus hand-off
 * (`notes` + `new-note`) from SelectionPanel. Notes deliberately keeps no
 * `rr:selection` listener of its own, so one selection cannot open two
 * composers.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type {
  Bookmark,
  BookRecord,
  Note,
  NoteGroup,
  NoteGroupColor,
  PdfHighlightColor,
  Progress,
  SelectionQuote,
} from '../../lib/contracts';
import { NOTE_GROUP_COLORS } from '../../lib/contracts';
import {
  MAX_GROUPS_PER_BOOK,
  MAX_GROUP_NAME,
  VOCABULARY_GROUP_SLUG,
  announceAnnotation,
  assignNoteToGroup,
  bookmarksForNote,
  createGroup,
  deleteGroup as removeGroup,
  deleteHighlight,
  errorMessage,
  foldSearch,
  goToPdfPage,
  isEpubCfi,
  linkNoteToBookmarks,
  listBookmarks,
  listGroups,
  loadArtifacts,
  makeNote,
  matchesQuery,
  normalizeBookmarkIds,
  normalizeGroupName,
  normalizeGroupSlug,
  outlineLabelForCfi,
  pageNumber,
  percentNumber,
  removeAnnotation,
  removeNote,
  renameGroup,
  resolveChapterLabel,
  saveNote,
  sortNotes,
  updateHighlight,
  updateNote,
} from '../../lib/artifacts';
import { highlightColorToken } from '../../lib/pdf/highlights';
import { get } from '../../lib/db';
import {
  clearActiveSelection,
  getActiveSelection,
  selectionKey,
} from '../../lib/selection';
import {
  VOCABULARY_REVIEW_INTENT,
  VOCABULARY_WORD_REVIEW_INTENT,
} from '../../lib/vocabulary';
import { loadOutline, type StudyOutline } from '../../lib/study';
import { useT } from '../../i18n';
import { useReaderHandle } from '../epub/reader-context';
import { clearRailFocus, setRailFocus, type RailFocus } from '../chrome/rail-store';
import { announceArtifactsChanged } from '../chat/bridge/events';
import NoteCard from './NoteCard';
import NoteComposer from './NoteComposer';
import './notes.css';

type Filter = 'all' | 'highlights' | 'linked' | 'standalone' | 'chapter';
type Status = 'loading' | 'ready' | 'error';

/** `all`, `ungrouped`, or a `NoteGroup` id. */
type GroupFilter = string;

const GROUP_ALL = 'all';
const GROUP_UNGROUPED = 'ungrouped';

interface GroupFormState {
  mode: 'create' | 'rename';
  groupId?: string;
  name: string;
  color: NoteGroupColor | null;
}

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
  /** Preselected from the active group filter; empty means ungrouped. */
  groupId: string;
  /** True once the reader picks a different group in this draft. */
  groupTouched: boolean;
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
  const groupNameId = useId();
  const groupColorLabelId = useId();

  const [status, setStatus] = useState<Status>('loading');
  const [notes, setNotes] = useState<Note[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [groups, setGroups] = useState<NoteGroup[]>([]);
  const [outline, setOutline] = useState<StudyOutline | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [groupFilter, setGroupFilter] = useState<GroupFilter>(GROUP_ALL);
  const [groupForm, setGroupForm] = useState<GroupFormState | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null);
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [movingNoteId, setMovingNoteId] = useState<string | null>(null);
  const groupMenuWrapRef = useRef<HTMLDivElement | null>(null);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const groupMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const groupConfirmRef = useRef<HTMLButtonElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [editingHighlightId, setEditingHighlightId] = useState<string | null>(null);
  const [savingHighlightId, setSavingHighlightId] = useState<string | null>(null);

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
    setGroups([]);
    setOutline(null);
    setProgress(null);
    setQuery('');
    setFilter('all');
    setGroupFilter(GROUP_ALL);
    setGroupForm(null);
    setGroupError(null);
    setGroupBusy(false);
    setDeletingGroupId(null);
    setGroupMenuOpen(false);
    setMovingNoteId(null);
    setNotice(null);
    setLoadError(null);
    setComposerError(null);
    setRowErrors({});
    setPendingDeleteId(null);
    setDeletingId(null);
    setHighlightedId(null);
    setEditingHighlightId(null);
    setSavingHighlightId(null);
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
        const [artifacts, outlineRow, progressRow, groupRows] = await Promise.all([
          loadArtifacts(book.id),
          loadOutline(book.id).catch(() => null),
          get('progress', book.id).catch(() => undefined),
          listGroups(book.id).catch(() => []),
        ]);
        if (cancelled) return;
        setNotes(artifacts.notes);
        setBookmarks(artifacts.bookmarks);
        setGroups(groupRows);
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

  const groupById = useMemo(
    () => new Map(groups.map((group) => [group.id, group])),
    [groups],
  );

  const groupLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of groups) {
      const vocabulary = group.system === true || group.slug === VOCABULARY_GROUP_SLUG;
      map.set(group.id, vocabulary ? t('notes.vocabularyGroup') : group.name);
    }
    return map;
  }, [groups, t]);

  // A stale group id renders exactly like an ungrouped note: the body and its
  // links stay, and the note is a valid move target from "Ungrouped".
  const noteGroupId = useCallback(
    (note: Note): string => {
      const id = typeof note.groupId === 'string' ? note.groupId : '';
      return id && groupById.has(id) ? id : '';
    },
    [groupById],
  );

  const groupCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const group of groups) map.set(group.id, 0);
    let ungrouped = 0;
    for (const note of notes) {
      const id = noteGroupId(note);
      if (id) map.set(id, (map.get(id) ?? 0) + 1);
      else ungrouped += 1;
    }
    return { map, ungrouped };
  }, [groups, notes, noteGroupId]);

  const countLabel = (count: number): string =>
    count === 0
      ? t('notes.countZero')
      : count === 1
        ? t('notes.countOne')
        : t('notes.countMany', { count });

  const activeGroup =
    groupFilter === GROUP_ALL || groupFilter === GROUP_UNGROUPED
      ? null
      : groupById.get(groupFilter) ?? null;
  const activeGroupCount = activeGroup
    ? groupCounts.map.get(activeGroup.id) ?? 0
    : 0;
  const newNoteGroupId = activeGroup?.id ?? '';
  const atGroupLimit = groups.length >= MAX_GROUPS_PER_BOOK;

  // A group can disappear from another surface (or a failed delete can leave
  // an id behind); an unknown filter falls back to All rather than a blank list.
  useEffect(() => {
    if (groupFilter === GROUP_ALL || groupFilter === GROUP_UNGROUPED) return;
    if (groups.some((group) => group.id === groupFilter)) return;
    setGroupFilter(GROUP_ALL);
    setGroupForm(null);
    setDeletingGroupId(null);
  }, [groupFilter, groups]);

  const filteredNotes = useMemo(() => {
    const chapterKey = filter === 'chapter' ? currentChapterKey() : '';
    return notes.filter((note) => {
      const ids = normalizeBookmarkIds(note.bookmarkIds);
      if (groupFilter === GROUP_UNGROUPED) {
        if (noteGroupId(note)) return false;
      } else if (groupFilter !== GROUP_ALL && noteGroupId(note) !== groupFilter) {
        return false;
      }
      if (filter === 'highlights' && note.kind !== 'highlight') return false;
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
    groupFilter,
    noteGroupId,
    query,
    chapterKeyForNote,
    currentChapterKey,
    noteBookmarks,
    noteLabels,
    bookmarkLabels,
  ]);

  const countText = countLabel(filteredNotes.length);

  // ------------------------------------------------------------------ //
  // Composer lifecycle                                                 //
  // ------------------------------------------------------------------ //

  const startComposer = (next: ComposerDraft) => {
    setComposerError(null);
    setNotice(null);
    setPendingDeleteId(null);
    setRowErrors({});
    setHighlightedId(null);
    setEditingHighlightId(null);
    setDraft(next);
    setComposerKey((value) => value + 1);
    setFocusToken((value) => value + 1);
  };

  const openNewNote = () => {
    if (!canWrite || saving || draft || editingHighlightId) return;
    void refreshProgress();
    startComposer({
      mode: 'new',
      body: '',
      quote: '',
      quoteLabel: '',
      anchor: undefined,
      anchorLabel: currentAnchorLabel(),
      bookmarkIds: [],
      groupId: activeGroup?.id ?? '',
      groupTouched: false,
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
        groupId: newNoteGroupId,
        groupTouched: false,
        linksTouched: false,
        fromSelection: false,
      });
    },
    // `startComposer` is intentionally not a dependency: it only calls setters.
    [canWrite, saving, draft, labelForBookmark, newNoteGroupId],
  );

  const openEdit = (note: Note) => {
    if (!canWrite || saving || draft) return;

    // A highlight edits in place: colour plus optional prose. The normal
    // composer still owns ordinary notes only.
    if (note.kind === 'highlight') {
      if (deletingId || savingHighlightId) return;
      setPendingDeleteId(null);
      setRowErrors({});
      setNotice(null);
      setHighlightedId(null);
      setEditingHighlightId(note.id);
      return;
    }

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
      groupId: noteGroupId(note),
      groupTouched: false,
      linksTouched: false,
      fromSelection: false,
    });
  };

  const cancelHighlightEdit = (id: string) => {
    setEditingHighlightId(null);
    setRowErrors((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  /**
   * Save a highlight's colour/body in place. The row keeps `kind: 'highlight'`
   * and its rects; an empty body turns it back into a pure highlight. The PDF
   * overlay is a separate island, so the change is announced after the write.
   */
  const saveHighlightEdit = async (
    note: Note,
    body: string,
    color: PdfHighlightColor,
  ) => {
    if (!canWrite || saving || deletingId || savingHighlightId) return;

    setSavingHighlightId(note.id);
    setNotice(null);
    setRowErrors((current) => {
      if (!(note.id in current)) return current;
      const next = { ...current };
      delete next[note.id];
      return next;
    });

    try {
      const updated = await updateHighlight(note.id, { body, color });
      if (!updated) throw new Error(t('notes.highlightMissing'));

      setNotes((current) =>
        sortNotes(current.map((row) => (row.id === updated.id ? updated : row))),
      );
      setEditingHighlightId(null);
      setHighlightedId(updated.id);
      setNotice(t('notes.highlightUpdated'));
      try {
        announceArtifactsChanged({ bookId: updated.bookId, kind: 'note', ids: [updated.id] });
      } catch {
        // The row is written; a refused listener cannot turn it into an error.
      }
    } catch (reason) {
      setRowErrors((current) => ({
        ...current,
        [note.id]: errorMessage(reason, t('notes.highlightUpdateFailed')),
      }));
    } finally {
      setSavingHighlightId(null);
    }
  };

  const openNewNoteFromSelection = useCallback(
    (selection: SelectionQuote) => {
      if (status !== 'ready' || !canWrite || saving) return;

      const selectionCfi =
        selection.source === 'epub' && isEpubCfi(selection.cfiRange)
          ? selection.cfiRange.trim()
          : '';
      const selectionPage =
        selection.source === 'pdf' ? pageNumber(selection.page) : null;
      const anchor: Anchor | undefined = selectionCfi
        ? { cfi: selectionCfi }
        : selectionPage !== null
          ? { page: selectionPage }
          : undefined;
      const storedLabel = selection.chapterLabel?.trim() ?? '';
      const pageLabel =
        selectionPage !== null ? t('notes.pageLabel', { page: selectionPage }) : '';
      const quoteLabel = storedLabel || pageLabel || t('notes.selectedText');
      const anchorLabel = storedLabel || pageLabel || currentAnchorLabel();

      // A selection during an edit must not replace the edit's body. During a
      // new note it only replaces the quote, keeping whatever was typed.
      if (draft) {
        if (draft.mode === 'edit') return;
        setDraft({
          ...draft,
          quote: selection.text,
          quoteLabel,
          anchor,
          anchorLabel,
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
        anchorLabel,
        bookmarkIds: [],
        groupId: newNoteGroupId,
        groupTouched: false,
        linksTouched: false,
        fromSelection: true,
      });
    },
    [status, canWrite, saving, draft, t, currentAnchorLabel, newNoteGroupId],
  );

  const changeBody = (value: string) => {
    setComposerError(null);
    setDraft((current) => (current ? { ...current, body: value } : current));
  };

  const changeGroup = (groupId: string) => {
    setComposerError(null);
    setDraft((current) =>
      current ? { ...current, groupId, groupTouched: true } : current,
    );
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
          ...(draft.groupTouched ? { groupId: draft.groupId } : {}),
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
        ...(draft.groupId ? { groupId: draft.groupId } : {}),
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
    if (saving || deletingId || draft || savingHighlightId || editingHighlightId) return;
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
      if (note.kind === 'highlight') {
        // The highlight-specific delete keeps the row's shape honest; a row
        // repaired to a normal note still leaves through the ordinary path.
        const removed = await deleteHighlight(note.id);
        if (!removed) await removeNote(note.id);
        try {
          announceArtifactsChanged({ bookId: note.bookId, kind: 'note', ids: [note.id] });
        } catch {
          // The row is gone; a refused listener cannot restore it.
        }
      } else {
        await removeNote(note.id);
        removeAnnotation(note.id);
      }
      if (editingThis) {
        setDraft(null);
        setComposerError(null);
      }
      if (highlightedId === note.id) setHighlightedId(null);
      if (editingHighlightId === note.id) setEditingHighlightId(null);
      setNotice(
        t(note.kind === 'highlight' ? 'notes.highlightDeleted' : 'notes.noteDeleted'),
      );
    } catch (reason) {
      setNotes((current) => sortNotes([...current, note]));
      setRowErrors((current) => ({
        ...current,
        [note.id]: errorMessage(
          reason,
          t(note.kind === 'highlight' ? 'notes.highlightDeleteFailed' : 'notes.deleteFailed'),
        ),
      }));
    } finally {
      setDeletingId(null);
    }
  };

  // ------------------------------------------------------------------ //
  // Groups: create, rename, delete, filter and move                    //
  // ------------------------------------------------------------------ //

  const groupDraftName = groupForm?.name ?? '';
  const groupDraftSlug = normalizeGroupSlug(normalizeGroupName(groupDraftName));
  const groupDraftSlugTaken =
    Boolean(groupDraftSlug) &&
    (groupDraftSlug === VOCABULARY_GROUP_SLUG ||
      groups.some(
        (group) => group.slug === groupDraftSlug && group.id !== groupForm?.groupId,
      ));

  const openCreateGroup = () => {
    if (!canWrite || groupBusy || atGroupLimit) return;
    setGroupError(null);
    setDeletingGroupId(null);
    setGroupMenuOpen(false);
    setGroupForm({ mode: 'create', name: '', color: null });
  };

  const openRenameGroup = (group: NoteGroup) => {
    if (!canWrite || groupBusy) return;
    if (group.system === true || group.slug === VOCABULARY_GROUP_SLUG) return;
    setGroupError(null);
    setDeletingGroupId(null);
    setGroupMenuOpen(false);
    setGroupForm({
      mode: 'rename',
      groupId: group.id,
      name: group.name,
      color: group.color ?? null,
    });
  };

  const closeGroupForm = () => {
    if (groupBusy) return;
    setGroupForm(null);
    setGroupError(null);
  };

  const changeGroupFormName = (value: string) => {
    setGroupError(null);
    setGroupForm((current) => (current ? { ...current, name: value } : current));
  };

  const changeGroupFormColor = (color: NoteGroupColor | null) => {
    setGroupError(null);
    setGroupForm((current) => (current ? { ...current, color } : current));
  };

  const submitGroupForm = async () => {
    if (!book?.id || !groupForm || groupBusy) return;

    const name = normalizeGroupName(groupForm.name);
    if (!name) {
      setGroupError(t('notes.groupNameRequired'));
      return;
    }
    if (groupForm.mode === 'create' && atGroupLimit) {
      setGroupError(t('notes.groupLimit'));
      return;
    }

    setGroupBusy(true);
    setGroupError(null);

    try {
      if (groupForm.mode === 'create') {
        const group = await createGroup(
          book.id,
          name,
          groupForm.color ? { color: groupForm.color } : {},
        );
        setGroups((current) => [...current, group]);
        setGroupFilter(group.id);
        setNotice(t('notes.groupCreated'));
      } else if (groupForm.groupId) {
        const updated = await renameGroup(groupForm.groupId, name);
        if (!updated) throw new Error(t('notes.groupRenameFailed'));
        setGroups((current) =>
          current.map((group) => (group.id === updated.id ? updated : group)),
        );
        setNotice(t('notes.groupRenamed'));
      }
      setGroupForm(null);
    } catch (reason) {
      setGroupError(
        errorMessage(
          reason,
          t(
            groupForm.mode === 'create'
              ? 'notes.groupCreateFailed'
              : 'notes.groupRenameFailed',
          ),
        ),
      );
    } finally {
      setGroupBusy(false);
    }
  };

  const beginDeleteGroup = (group: NoteGroup) => {
    if (!canWrite || groupBusy) return;
    if (group.system === true || group.slug === VOCABULARY_GROUP_SLUG) return;
    setGroupForm(null);
    setGroupError(null);
    setGroupMenuOpen(false);
    setDeletingGroupId(group.id);
  };

  const cancelDeleteGroup = () => {
    if (groupBusy) return;
    setDeletingGroupId(null);
    setGroupError(null);
  };

  const confirmDeleteGroup = async (group: NoteGroup) => {
    if (groupBusy) return;
    if (group.system === true || group.slug === VOCABULARY_GROUP_SLUG) return;

    setGroupBusy(true);
    setGroupError(null);

    try {
      const result = await removeGroup(group.id);
      if (!result.deleted) throw new Error(t('notes.groupDeleteFailed'));

      // The store only cleared `groupId`; mirror that locally so the cards
      // drop the badge without waiting for a full reload. Note bodies, quotes
      // and bookmark links are untouched.
      const now = Date.now();
      setGroups((current) => current.filter((row) => row.id !== group.id));
      setNotes((current) =>
        current.map((note) => {
          if (note.groupId !== group.id) return note;
          const next: Note = {
            ...note,
            updatedAt: Math.max(now, note.updatedAt + 1),
          };
          delete next.groupId;
          return next;
        }),
      );
      setGroupFilter((current) =>
        current === group.id ? GROUP_UNGROUPED : current,
      );
      setDeletingGroupId(null);
      setNotice(t('notes.groupDeleted'));
    } catch (reason) {
      setGroupError(errorMessage(reason, t('notes.groupDeleteFailed')));
    } finally {
      setGroupBusy(false);
    }
  };

  const changeGroupFilter = (next: GroupFilter) => {
    if (groupBusy || next === groupFilter) return;
    setGroupFilter(next);
    setGroupMenuOpen(false);
    setGroupForm(null);
    setGroupError(null);
    setDeletingGroupId(null);
    setPendingDeleteId(null);
    setRowErrors({});
    setHighlightedId(null);
    setEditingHighlightId(null);
  };

  const reviewGroup = (group: NoteGroup) => {
    if (draft || saving || editingHighlightId !== null) return;
    const ids = notes
      .filter((note) => noteGroupId(note) === group.id)
      .map((note) => note.id);
    if (ids.length === 0) return;

    // Vocabulary review is a group mention, not a note quiz: Phase 4 resolves
    // the intent and prefills Ask with `@vocabulary` plus the localized
    // short-story request. The id is the reserved slug.
    if (group.system === true || group.slug === VOCABULARY_GROUP_SLUG) {
      setRailFocus({
        view: 'ask',
        intent: VOCABULARY_REVIEW_INTENT,
        id: group.slug,
      });
      return;
    }

    setRailFocus({ view: 'ask', intent: 'quiz-notes', id: ids.join(',') });
  };

  /**
   * A vocabulary card's Review action publishes the word-review focus. Phase 4
   * owns the Ask-side prefill; Phase 3 only hands over the note id.
   */
  const reviewVocabularyNote = (note: Note) => {
    if (draft || saving || editingHighlightId) return;
    setRailFocus({
      view: 'ask',
      intent: VOCABULARY_WORD_REVIEW_INTENT,
      id: note.id,
    });
  };

  const moveNoteToGroup = async (note: Note, targetId: string | null) => {
    if (movingNoteId || saving || deletingId) return;
    const wanted = targetId && groupById.has(targetId) ? targetId : null;
    if ((noteGroupId(note) || null) === wanted) return;

    setMovingNoteId(note.id);
    setNotice(null);
    setRowErrors((current) => {
      if (!(note.id in current)) return current;
      const next = { ...current };
      delete next[note.id];
      return next;
    });

    try {
      const updated = await assignNoteToGroup(note.id, wanted);
      if (!updated) throw new Error(t('notes.groupMoveFailed'));
      setNotes((current) =>
        sortNotes(current.map((row) => (row.id === updated.id ? updated : row))),
      );
      setNotice(
        wanted
          ? t('notes.groupMoved', {
              name: groupLabels.get(wanted) ?? t('notes.groupUngrouped'),
            })
          : t('notes.groupMovedOut'),
      );
    } catch (reason) {
      setRowErrors((current) => ({
        ...current,
        [note.id]: errorMessage(reason, t('notes.groupMoveFailed')),
      }));
    } finally {
      setMovingNoteId(null);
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
    // A new-note hand-off waits for an in-flight save instead of marking the
    // focus handled and dropping the quote on the floor.
    if (focus.intent === 'new-note' && saving) return;

    const selectionPart = focus.selection ? selectionKey(focus.selection) : '';
    const key = `${focus.id ?? ''}|${focus.intent ?? ''}|${selectionPart}`;
    if (handledFocusRef.current === key) return;
    handledFocusRef.current = key;

    setHighlightedId(null);
    const id = typeof focus.id === 'string' ? focus.id.trim() : '';

    if (focus.intent === 'new-note') {
      // The panel stores the live quote and also copies it onto the focus. Read
      // whichever survived the island boundary, then clear the store so a
      // second listener or a remount can never open a duplicate composer.
      const quote = focus.selection ?? getActiveSelection()?.quote ?? null;
      if (quote) openNewNoteFromSelection(quote);
      clearActiveSelection();
    } else if (id.startsWith('note_')) {
      const match = notes.find((note) => note.id === id);
      if (match) {
        setFilter('all');
        setQuery('');
        setPendingDeleteId(null);
        setRowErrors({});
        setEditingHighlightId(null);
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
  }, [
    focus,
    status,
    saving,
    notes,
    bookmarks,
    openNewNoteFromBookmark,
    openNewNoteFromSelection,
    t,
  ]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // The active group's overflow menu closes on an outside press, Escape or
  // Tab; opening it moves focus to Rename.
  useEffect(() => {
    if (!groupMenuOpen) return undefined;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && groupMenuWrapRef.current?.contains(target)) return;
      setGroupMenuOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setGroupMenuOpen(false);
      groupMenuTriggerRef.current?.focus();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [groupMenuOpen]);

  useEffect(() => {
    if (!groupMenuOpen) return;
    const first = groupMenuRef.current?.querySelector<HTMLButtonElement>(
      'button:not(:disabled)',
    );
    first?.focus();
  }, [groupMenuOpen]);

  useEffect(() => {
    if (!deletingGroupId) return;
    groupConfirmRef.current?.focus();
  }, [deletingGroupId]);

  const onGroupMenuKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (event.key === 'Tab') {
      setGroupMenuOpen(false);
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

  const changeFilter = (next: Filter) => {
    if (next === filter) return;
    setFilter(next);
    setPendingDeleteId(null);
    setRowErrors({});
    setHighlightedId(null);
    setEditingHighlightId(null);
  };

  const changeQuery = (value: string) => {
    setQuery(value);
    setPendingDeleteId(null);
    setRowErrors({});
    setHighlightedId(null);
    setEditingHighlightId(null);
  };

  const askAbout = (note: Note) => {
    if (draft || saving || editingHighlightId) return;
    setRailFocus({ view: 'ask', id: note.id, intent: 'explain-passage' });
  };

  /**
   * RailFocus has no array field. For `quiz-notes`, `id` carries the filtered
   * note ids comma-separated; note ids are `note_<uuid>` and never contain a
   * comma. Phase 6 owns reading this and sending the goal.
   */
  const studyFilteredNotes = () => {
    if (draft || editingHighlightId || filteredNotes.length === 0) return;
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
  const activeGroupLabel = activeGroup
    ? groupLabels.get(activeGroup.id) ?? activeGroup.name
    : '';
  const activeGroupVocabulary = activeGroup
    ? activeGroup.system === true || activeGroup.slug === VOCABULARY_GROUP_SLUG
    : false;
  const deletingGroup = deletingGroupId
    ? groupById.get(deletingGroupId) ?? null
    : null;
  const groupColorLabel = (color: NoteGroupColor): string => {
    if (color === 'amber') return t('notes.highlightColorAmber');
    if (color === 'teal') return t('notes.highlightColorTeal');
    return t('notes.highlightColorAccent');
  };
  const filters: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: t('notes.filterAll') },
    { id: 'highlights', label: t('notes.filterHighlights') },
    { id: 'linked', label: t('notes.filterLinked') },
    { id: 'standalone', label: t('notes.filterStandalone') },
    { id: 'chapter', label: t('notes.filterChapter') },
  ];
  const emptyMessage = query.trim()
    ? t('notes.noMatches', { query: query.trim() })
    : filter === 'highlights'
      ? t('notes.highlightsEmpty')
      : filter === 'all' && groupFilter === GROUP_UNGROUPED
        ? t('notes.ungroupedEmpty')
        : filter === 'all' && groupFilter !== GROUP_ALL
          ? t('notes.groupEmpty')
          : t('notes.noFilter');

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
              disabled={!canWrite || saving || composing || editingHighlightId !== null}
            >
              {t('notes.newNote')}
            </button>
            {status === 'ready' ? (
              <button
                type="button"
                className="notes-btn notes-btn--quiet"
                onClick={studyFilteredNotes}
                disabled={
                  filteredNotes.length === 0 ||
                  composing ||
                  editingHighlightId !== null
                }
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
          disabled={status !== 'ready' || editingHighlightId !== null}
          onChange={(event) => changeQuery(event.target.value)}
        />

        <div className="notes-filters" role="group" aria-label={t('notes.filterLabel')}>
          {filters.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className="notes-filter"
              aria-pressed={filter === entry.id}
              disabled={status !== 'ready' || editingHighlightId !== null}
              onClick={() => changeFilter(entry.id)}
              data-notes-filter={entry.id}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div className="notes-groups" data-notes-groups="true">
          <div className="notes-groups__bar">
            <div
              className="notes-groups__row"
              role="group"
              aria-label={t('notes.groupFilterLabel')}
              data-notes-group-row="true"
            >
              <button
                type="button"
                className="notes-group-chip"
                aria-pressed={groupFilter === GROUP_ALL}
                aria-label={t('notes.groupOptionLabel', {
                  name: t('notes.groupAll'),
                  count: countLabel(notes.length),
                })}
                disabled={status !== 'ready' || groupBusy || editingHighlightId !== null}
                onClick={() => changeGroupFilter(GROUP_ALL)}
                data-notes-group-filter={GROUP_ALL}
                data-notes-group-count={notes.length}
              >
                <span className="notes-group-chip__label">{t('notes.groupAll')}</span>
                <span className="notes-group-chip__count" aria-hidden="true">
                  {notes.length}
                </span>
              </button>

              <button
                type="button"
                className="notes-group-chip"
                aria-pressed={groupFilter === GROUP_UNGROUPED}
                aria-label={t('notes.groupOptionLabel', {
                  name: t('notes.groupUngrouped'),
                  count: countLabel(groupCounts.ungrouped),
                })}
                disabled={status !== 'ready' || groupBusy || editingHighlightId !== null}
                onClick={() => changeGroupFilter(GROUP_UNGROUPED)}
                data-notes-group-filter={GROUP_UNGROUPED}
                data-notes-group-count={groupCounts.ungrouped}
              >
                <span className="notes-group-chip__label">{t('notes.groupUngrouped')}</span>
                <span className="notes-group-chip__count" aria-hidden="true">
                  {groupCounts.ungrouped}
                </span>
              </button>

              {groups.map((group) => {
                const label = groupLabels.get(group.id) ?? group.name;
                const count = groupCounts.map.get(group.id) ?? 0;
                const vocabulary =
                  group.system === true || group.slug === VOCABULARY_GROUP_SLUG;
                return (
                  <button
                    key={group.id}
                    type="button"
                    className="notes-group-chip"
                    aria-pressed={groupFilter === group.id}
                    aria-label={t('notes.groupOptionLabel', {
                      name: label,
                      count: countLabel(count),
                    })}
                    disabled={
                      status !== 'ready' || groupBusy || editingHighlightId !== null
                    }
                    onClick={() => changeGroupFilter(group.id)}
                    data-notes-group-filter={group.id}
                    data-notes-group-count={count}
                    data-notes-group-system={group.system ? 'true' : 'false'}
                    data-notes-group-vocabulary={vocabulary ? 'true' : undefined}
                  >
                    <span
                      className="notes-group-chip__dot"
                      style={{ background: highlightColorToken(group.color) }}
                      aria-hidden="true"
                    />
                    <span className="notes-group-chip__label">{label}</span>
                    <span className="notes-group-chip__count" aria-hidden="true">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="notes-btn notes-btn--quiet notes-group-add"
              onClick={openCreateGroup}
              disabled={!canWrite || groupBusy || atGroupLimit}
              title={atGroupLimit ? t('notes.groupLimit') : undefined}
              data-notes-group-create="true"
            >
              {t('notes.groupCreate')}
            </button>
          </div>

          {groups.length === 0 ? (
            <p className="notes-groups__hint" data-notes-groups-empty="true">
              {t('notes.groupsEmpty')}
            </p>
          ) : null}

          {activeGroup ? (
            <div className="notes-group-head" data-notes-group-head={activeGroup.id}>
              <span
                className="notes-group-head__dot"
                style={{ background: highlightColorToken(activeGroup.color) }}
                aria-hidden="true"
              />
              <span className="notes-group-head__name">{activeGroupLabel}</span>
              <span
                className="notes-group-head__count"
                data-notes-group-head-count={activeGroupCount}
              >
                {countLabel(activeGroupCount)}
              </span>
              <div className="notes-group-head__actions">
                <button
                  type="button"
                  className="notes-btn notes-btn--quiet"
                  onClick={() => reviewGroup(activeGroup)}
                  disabled={
                    activeGroupCount === 0 ||
                    composing ||
                    saving ||
                    editingHighlightId !== null
                  }
                  title={
                    activeGroupCount === 0 ? t('notes.groupReviewNoNotes') : undefined
                  }
                  data-notes-group-review={activeGroup.id}
                  data-notes-group-review-kind={
                    activeGroupVocabulary ? 'vocabulary' : 'group'
                  }
                >
                  {activeGroupVocabulary
                    ? t('notes.reviewVocabulary')
                    : t('notes.groupReview')}
                </button>

                {!activeGroupVocabulary ? (
                  <div
                    className="notes-group-head__menu-wrap"
                    ref={groupMenuWrapRef}
                  >
                    <button
                      ref={groupMenuTriggerRef}
                      type="button"
                      className="notes-group-head__menu-trigger"
                      aria-label={t('notes.groupMenuLabel')}
                      aria-haspopup="menu"
                      aria-expanded={groupMenuOpen}
                      onClick={() => setGroupMenuOpen((open) => !open)}
                      disabled={groupBusy}
                      data-notes-group-menu="true"
                    >
                      <span aria-hidden="true">⋯</span>
                    </button>

                    {groupMenuOpen ? (
                      <div
                        ref={groupMenuRef}
                        className="notes-group-head__menu"
                        role="menu"
                        aria-label={t('notes.groupMenuLabel')}
                        onKeyDown={onGroupMenuKeyDown}
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="notes-group-head__menu-item"
                          onClick={() => openRenameGroup(activeGroup)}
                          disabled={groupBusy}
                          data-notes-group-action="rename"
                        >
                          {t('notes.groupRename')}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="notes-group-head__menu-item notes-group-head__menu-delete"
                          onClick={() => beginDeleteGroup(activeGroup)}
                          disabled={groupBusy}
                          data-notes-group-action="delete"
                        >
                          {t('notes.groupDelete')}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {groupForm ? (
            <form
              className="notes-group-form"
              data-notes-group-form={groupForm.mode}
              onSubmit={(event) => {
                event.preventDefault();
                void submitGroupForm();
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.stopPropagation();
                event.preventDefault();
                closeGroupForm();
              }}
            >
              <p className="notes-group-form__title">
                {groupForm.mode === 'create'
                  ? t('notes.groupCreate')
                  : t('notes.groupRenameTitle')}
              </p>

              <label className="notes-group-form__label" htmlFor={groupNameId}>
                {t('notes.groupNameLabel')}
              </label>
              <input
                id={groupNameId}
                className="notes-group-form__input"
                type="text"
                value={groupForm.name}
                maxLength={MAX_GROUP_NAME}
                placeholder={t('notes.groupNamePlaceholder')}
                disabled={groupBusy}
                autoFocus
                onChange={(event) => changeGroupFormName(event.target.value)}
                data-notes-group-name="true"
              />

              {groupForm.mode === 'create' ? (
                <div className="notes-group-form__colors">
                  <span className="notes-group-form__label" id={groupColorLabelId}>
                    {t('notes.groupColorLabel')}
                  </span>
                  <div
                    className="notes-group-form__swatches"
                    role="group"
                    aria-labelledby={groupColorLabelId}
                  >
                    <button
                      type="button"
                      className="notes-group-swatch notes-group-swatch--none"
                      aria-pressed={groupForm.color === null}
                      aria-label={t('notes.groupColorDefault')}
                      title={t('notes.groupColorDefault')}
                      onClick={() => changeGroupFormColor(null)}
                      disabled={groupBusy}
                      data-notes-group-color="none"
                    />
                    {NOTE_GROUP_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className="notes-group-swatch"
                        style={{ background: highlightColorToken(color) }}
                        aria-pressed={groupForm.color === color}
                        aria-label={groupColorLabel(color)}
                        title={groupColorLabel(color)}
                        onClick={() => changeGroupFormColor(color)}
                        disabled={groupBusy}
                        data-notes-group-color={color}
                      />
                    ))}
                  </div>
                </div>
              ) : null}

              {groupDraftSlug ? (
                <p
                  className={`notes-group-form__hint${
                    groupDraftSlugTaken ? ' notes-group-form__hint--warn' : ''
                  }`}
                  data-notes-group-slug={groupDraftSlug}
                  data-notes-group-slug-taken={groupDraftSlugTaken ? 'true' : 'false'}
                >
                  {groupDraftSlugTaken
                    ? t('notes.groupSlugTaken')
                    : t('notes.groupSlugHint', { slug: groupDraftSlug })}
                </p>
              ) : null}

              <p className="notes-group-form__hint">{t('notes.groupCreateHint')}</p>

              <div className="notes-group-form__actions">
                <button
                  type="submit"
                  className="notes-btn notes-btn--primary"
                  disabled={groupBusy || !groupDraftName.trim()}
                  data-notes-group-submit="true"
                >
                  {groupBusy
                    ? t('common.saving')
                    : groupForm.mode === 'create'
                      ? t('notes.groupSubmitCreate')
                      : t('notes.groupSubmitRename')}
                </button>
                <button
                  type="button"
                  className="notes-btn notes-btn--quiet"
                  onClick={closeGroupForm}
                  disabled={groupBusy}
                  data-notes-group-cancel="true"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          ) : null}

          {deletingGroup ? (
            <div
              className="notes-group-confirm"
              data-notes-group-delete-confirm={deletingGroup.id}
            >
              <p role="status">
                {t('notes.groupDeleteWarning', {
                  name: groupLabels.get(deletingGroup.id) ?? deletingGroup.name,
                })}
              </p>
              <div className="notes-group-confirm__actions">
                <button
                  type="button"
                  ref={groupConfirmRef}
                  className="notes-btn notes-btn--primary"
                  onClick={() => void confirmDeleteGroup(deletingGroup)}
                  disabled={groupBusy}
                  data-notes-group-confirm-delete="true"
                >
                  {groupBusy
                    ? t('common.deleting')
                    : t('notes.groupDeleteConfirm')}
                </button>
                <button
                  type="button"
                  className="notes-btn notes-btn--quiet"
                  onClick={cancelDeleteGroup}
                  disabled={groupBusy}
                  data-notes-group-cancel-delete="true"
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          ) : null}

          {groupError ? (
            <p className="notes-group-error" role="alert" data-notes-group-error="true">
              {groupError}
            </p>
          ) : null}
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
          groups={groups}
          groupLabels={groupLabels}
          groupId={draft.groupId}
          body={draft.body}
          quote={draft.quote}
          quoteLabel={draft.quoteLabel}
          anchorLabel={draft.anchorLabel}
          saving={saving}
          disabled={!canWrite}
          focusToken={focusToken}
          error={composerError ?? undefined}
          onChangeBody={changeBody}
          onChangeGroup={changeGroup}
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
              disabled={!canWrite || saving || composing || editingHighlightId !== null}
            >
              {t('notes.newNote')}
            </button>
          </div>
        ) : filteredNotes.length === 0 ? (
          <p
            className="notes-status"
            data-notes-empty-group={
              groupFilter === GROUP_ALL ? undefined : groupFilter
            }
          >
            {emptyMessage}
          </p>
        ) : (
          <ul className="notes-list">
            {filteredNotes.map((note) => {
              const groupId = noteGroupId(note);
              const group = groupId ? groupById.get(groupId) : undefined;
              return (
                <NoteCard
                  key={note.id}
                  note={note}
                  anchorLabel={noteLabels.get(note.id) ?? ''}
                  hasAnchor={noteHasAnchor(note, bookKind)}
                  bookmarks={noteBookmarks.get(note.id) ?? []}
                  bookmarkLabels={bookmarkLabels}
                  missingBookmarkIds={noteMissingLinks.get(note.id) ?? []}
                  group={group}
                  groupLabel={
                    group ? groupLabels.get(group.id) ?? group.name : undefined
                  }
                  groups={groups}
                  groupLabels={groupLabels}
                  moving={movingNoteId === note.id}
                  pendingDelete={pendingDeleteId === note.id}
                  deleting={deletingId === note.id}
                  disabled={
                    saving ||
                    deletingId !== null ||
                    composing ||
                    movingNoteId !== null ||
                    savingHighlightId !== null ||
                    (editingHighlightId !== null && editingHighlightId !== note.id)
                  }
                  highlighted={highlightedId === note.id}
                  editingHighlight={editingHighlightId === note.id}
                  savingHighlight={savingHighlightId === note.id}
                  error={rowErrors[note.id]}
                  onJumpToNote={() => void jumpTo(note.id, note, 'note')}
                  onJumpToBookmark={(bookmark) => void jumpTo(note.id, bookmark, 'bookmark')}
                  onBeginEdit={() => openEdit(note)}
                  onDelete={() => beginDelete(note.id)}
                  onConfirmDelete={() => void confirmDelete(note)}
                  onCancelDelete={cancelDelete}
                  onAsk={() => askAbout(note)}
                  onReviewVocabulary={() => reviewVocabularyNote(note)}
                  onMoveToGroup={(target) => void moveNoteToGroup(note, target)}
                  onSaveHighlight={(body, color) => void saveHighlightEdit(note, body, color)}
                  onCancelHighlightEdit={() => cancelHighlightEdit(note.id)}
                />
              );
            })}
          </ul>
        )
      ) : null}
    </section>
  );
}
