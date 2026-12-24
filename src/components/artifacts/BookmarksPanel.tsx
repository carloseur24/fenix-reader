/**
 * Bookmarks — the reference study surface.
 *
 * One page, one primary action, one search field and one list. Rows group by
 * chapter when the stored bookmark has a chapter label; otherwise the list is a
 * flat recent-first list. The whole row body jumps to the reader location; the
 * overflow menu holds delete (inline-confirmed, bookmark only), and on a phone
 * the expand action also folds into that menu.
 *
 * Expanding a row shows its linked notes (derived with `notesForBookmark`) and
 * a three-line quick note. Full note management stays in Notes: crossing over
 * is a `setRailFocus({ view: 'notes', id })`, never a second editor here.
 *
 * Reader access mirrors the old artifacts panel: EPUB uses the live
 * `ReaderHandle` CFI with a saved-progress fallback, PDF uses `rr:go-to-page`.
 * No second scroll region lives here; the study shell owns the scroll.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Bookmark, BookRecord, Note, Progress, ReaderLocation } from '../../lib/contracts';
import { get } from '../../lib/db';
import { loadOutline, type StudyOutline } from '../../lib/study/outline';
import {
  errorMessage,
  excerptFromText,
  goToPdfPage,
  isEpubCfi,
  loadArtifacts,
  makeBookmark,
  makeNote,
  matchesQuery,
  normalizeBookmarkIds,
  notesForBookmark,
  pageNumber,
  percentNumber,
  removeBookmark,
  resolveChapterLabel,
  saveBookmark,
  saveNote,
  sortBookmarks,
  sortNotes,
  withTimeout,
} from '../../lib/artifacts';
import { useReaderHandle } from '../epub/reader-context';
import {
  clearRailFocus,
  setRailFocus,
  type RailFocus,
} from '../chrome/rail-store';
import { announceArtifactsChanged } from '../chat/bridge/events';
import { useT } from '../../i18n';
import BookmarkRow from './BookmarkRow';
import './bookmarks.css';

type Status = 'loading' | 'ready' | 'error';
type Busy = 'bookmark' | 'delete' | null;

interface Props {
  book: BookRecord;
  focus: RailFocus | null;
}

interface BookmarkGroup {
  key: string;
  /** '' for the flat list, a chapter label otherwise. */
  label: string;
  rows: Bookmark[];
}

export default function BookmarksPanel({ book, focus }: Props) {
  const { t } = useT();
  const headingId = useId();
  const searchId = useId();

  const handle = useReaderHandle();
  const handleRef = useRef(handle);
  handleRef.current = handle;

  const mountedRef = useRef(true);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());
  const focusScrollId = useRef<string | null>(null);

  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [outline, setOutline] = useState<StudyOutline | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const hasBook = Boolean(book && book.id);
  const bookMissing = !hasBook;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /* ---------------------------------------------------------------- */
  /* Load the book's artifacts, outline and progress                   */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;

    setBookmarks([]);
    setNotes([]);
    setOutline(null);
    setProgress(null);
    setQuery('');
    setExpandedId(null);
    setPendingDeleteId(null);
    setBusy(null);
    setNotice(null);
    setError(null);
    setRowErrors({});

    if (!book?.id) {
      setStatus('ready');
      return () => {
        cancelled = true;
      };
    }

    setStatus('loading');

    void Promise.all([
      loadArtifacts(book.id),
      loadOutline(book.id).catch(() => null),
      get('progress', book.id).catch(() => undefined),
    ])
      .then(([artifacts, outlineRow, progressRow]) => {
        if (cancelled) return;
        setBookmarks(artifacts.bookmarks);
        setNotes(artifacts.notes);
        setOutline(outlineRow ?? null);
        setProgress(progressRow ?? null);
        setStatus('ready');
      })
      .catch((reason) => {
        if (cancelled) return;
        setStatus('error');
        setError(errorMessage(reason, t('bookmarks.loadError')));
      });

    return () => {
      cancelled = true;
    };
    // `t` is deliberately omitted: a language switch re-renders labels without
    // re-reading the stores or resetting the expanded row.
  }, [book?.id, reloadKey]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // A PDF's progress row is written on a 400 ms debounce, so the first read
  // after opening the panel can legitimately miss it. A few bounded re-reads
  // enable "Bookmark this page" without inventing a page number.
  useEffect(() => {
    if (!book?.id || book.kind !== 'pdf' || status !== 'ready') return undefined;
    if (pageNumber(progress?.page) !== null) return undefined;

    let cancelled = false;
    const timers = [500, 1500, 3000].map((delay) =>
      window.setTimeout(() => {
        void get('progress', book.id)
          .then((row) => {
            if (cancelled) return;
            if (pageNumber(row?.page) !== null) setProgress(row ?? null);
          })
          .catch(() => {
            /* The explanation stays; the reader can reopen the panel. */
          });
      }, delay),
    );

    return () => {
      cancelled = true;
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [book?.id, book?.kind, status, progress?.page]);

  /* A cross-surface jump opens the target bookmark here. */
  useEffect(() => {
    if (!focus || focus.view !== 'bookmarks' || status !== 'ready') return;
    const id = focus.id;
    if (id && bookmarks.some((row) => row.id === id)) {
      focusScrollId.current = id;
      setExpandedId(id);
    }
    clearRailFocus();
  }, [focus, status, bookmarks]);

  useEffect(() => {
    const id = focusScrollId.current;
    if (!id || expandedId !== id) return;
    focusScrollId.current = null;
    rowRefs.current.get(id)?.scrollIntoView?.({ block: 'nearest' });
  }, [expandedId]);

  /* ---------------------------------------------------------------- */
  /* Reader access (same fallbacks as the old artifacts panel)         */
  /* ---------------------------------------------------------------- */

  const liveLocation = useCallback((): ReaderLocation | null => {
    const current = handleRef.current;
    if (!current) return null;
    try {
      return current.getLocation();
    } catch {
      return null;
    }
  }, []);

  const readAnchor = useCallback(
    async (record: BookRecord): Promise<{ location: ReaderLocation; percent: number | null }> => {
      const fresh = await get('progress', record.id).catch(() => undefined);
      if (mountedRef.current) setProgress(fresh ?? null);
      const percent = percentNumber(fresh?.percent) ?? null;

      if (record.kind === 'pdf') {
        // Never invent page 1: a missing progress row means the reader's real
        // page is unknown, and a silent page-1 bookmark would be wrong.
        const page = pageNumber(fresh?.page);
        return { location: page !== null ? { page } : {}, percent };
      }

      const live = liveLocation();
      const liveRaw = live?.cfi;
      const savedRaw = fresh?.cfi;
      const liveCfi = isEpubCfi(liveRaw) ? liveRaw.trim() : '';
      const savedCfi = isEpubCfi(savedRaw) ? savedRaw.trim() : '';
      const cfi = liveCfi || savedCfi;
      // A percentage only describes the position it was written for.
      const anchorPercent = cfi && savedCfi && cfi === savedCfi ? percent : null;
      return { location: cfi ? { cfi } : {}, percent: anchorPercent };
    },
    [liveLocation],
  );

  const readChapterText = useCallback(async (timeoutMs = 1500): Promise<string> => {
    const current = handleRef.current;
    if (!current) return '';
    try {
      const text = await withTimeout(Promise.resolve(current.getChapterText()), timeoutMs);
      return typeof text === 'string' ? text : '';
    } catch {
      return '';
    }
  }, []);

  const revealReaderOnMobile = () => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(max-width: 1023px)').matches) return;
    document.querySelector<HTMLButtonElement>('[data-sheet-grab]')?.click();
  };

  /* ---------------------------------------------------------------- */
  /* Derived labels, filtering and grouping                            */
  /* ---------------------------------------------------------------- */

  const bookKind = book?.kind ?? null;

  const labelFor = useCallback(
    (bookmark: Bookmark): string => {
      const stored = bookmark.chapterLabel.trim();
      if (stored) return stored;

      const progressCfi = progress?.cfi;
      const rowCfi = bookmark.cfi;
      const samePosition =
        isEpubCfi(progressCfi) && isEpubCfi(rowCfi) && progressCfi.trim() === rowCfi.trim();

      return resolveChapterLabel(
        {
          kind: bookKind,
          cfi: bookmark.cfi,
          page: bookmark.page,
          percent: samePosition ? percentNumber(progress?.percent) ?? undefined : undefined,
          outline,
        },
        t,
      );
    },
    [bookKind, outline, progress, t],
  );

  const metaFor = useCallback(
    (bookmark: Bookmark): string => {
      const page = pageNumber(bookmark.page);
      if (bookKind === 'pdf') {
        return page === null ? '' : t('bookmarks.page', { page });
      }
      if (page !== null) return t('bookmarks.page', { page });

      const cfi = bookmark.cfi.trim();
      const savedCfi = progress?.cfi?.trim() ?? '';
      if (cfi && savedCfi && cfi === savedCfi) {
        const percent = percentNumber(progress?.percent);
        if (percent !== null) {
          return t('bookmarks.percent', { percent: Math.round(percent * 100) });
        }
      }
      return '';
    },
    [bookKind, progress, t],
  );

  const filtered = useMemo(() => {
    const term = query.trim();
    if (!term) return bookmarks;
    return bookmarks.filter((bookmark) =>
      matchesQuery(term, labelFor(bookmark), bookmark.chapterLabel, bookmark.excerpt),
    );
  }, [bookmarks, query, labelFor]);

  const recent = useMemo(
    () => [...filtered].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)),
    [filtered],
  );

  const groups = useMemo<BookmarkGroup[]>(() => {
    // A PDF's "chapter label" is its page number; grouping by it would produce
    // one redundant section per page. PDFs use the flat recent-first list.
    if (bookKind === 'pdf') {
      return recent.length > 0 ? [{ key: 'flat', label: '', rows: recent }] : [];
    }

    const labeled = new Map<string, Bookmark[]>();
    const unlabeled: Bookmark[] = [];

    for (const bookmark of recent) {
      const label = bookmark.chapterLabel.trim();
      if (!label) {
        unlabeled.push(bookmark);
        continue;
      }
      const rows = labeled.get(label);
      if (rows) rows.push(bookmark);
      else labeled.set(label, [bookmark]);
    }

    if (labeled.size === 0) {
      return recent.length > 0 ? [{ key: 'flat', label: '', rows: recent }] : [];
    }

    const outlineOrder = new Map<string, number>();
    outline?.entries.forEach((entry, index) => {
      const label = entry.label.trim();
      if (label && !outlineOrder.has(label)) outlineOrder.set(label, index);
    });

    const sections = [...labeled.entries()].map(([label, rows]) => {
      let oldest = Number.POSITIVE_INFINITY;
      for (const row of rows) oldest = Math.min(oldest, row.createdAt);
      return {
        key: label,
        label,
        rows,
        order: outlineOrder.get(label) ?? Number.MAX_SAFE_INTEGER,
        oldest,
      };
    });

    sections.sort(
      (a, b) => a.order - b.order || a.oldest - b.oldest || a.label.localeCompare(b.label),
    );

    if (unlabeled.length > 0) {
      let oldest = Number.POSITIVE_INFINITY;
      for (const row of unlabeled) oldest = Math.min(oldest, row.createdAt);
      sections.push({
        key: '__unlabeled',
        label: t('bookmarks.otherPlaces'),
        rows: unlabeled,
        order: Number.MAX_SAFE_INTEGER,
        oldest,
      });
    }

    return sections.map(({ key, label, rows }) => ({ key, label, rows }));
  }, [recent, outline, t, bookKind]);

  const linkedNotes = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const bookmark of bookmarks) {
      map.set(bookmark.id, notesForBookmark(notes, bookmark.id));
    }
    return map;
  }, [bookmarks, notes]);

  const countLabel =
    bookmarks.length === 1
      ? t('bookmarks.countOne')
      : t('bookmarks.countMany', { count: bookmarks.length });
  const hasAny = bookmarks.length > 0;
  const emptyText = query.trim()
    ? t('bookmarks.emptySearch', { query: query.trim() })
    : t('bookmarks.empty');

  // The PDF page is the only anchor a PDF bookmark can carry. When neither the
  // loaded row nor the re-read has one, the primary action is disabled rather
  // than silently saving page 1.
  const pdfNeedsPage =
    status === 'ready' && hasBook && bookKind === 'pdf' && pageNumber(progress?.page) === null;

  const invalidMessageFor = useCallback(
    (bookmark: Bookmark): string | undefined => {
      if (!book?.id) return t('bookmarks.bookMissing');
      if (book.kind === 'pdf' && pageNumber(bookmark.page) === null) {
        return t('errors.bookmarkInvalid');
      }
      if (
        book.kind === 'epub' &&
        !isEpubCfi(bookmark.cfi) &&
        pageNumber(bookmark.page) === null
      ) {
        return t('errors.bookmarkInvalid');
      }
      return undefined;
    },
    [book, t],
  );

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  const addBookmark = async () => {
    if (busy !== null) return;
    if (!book?.id) {
      setError(t('bookmarks.bookMissing'));
      return;
    }

    setBusy('bookmark');
    setError(null);
    setNotice(null);
    setRowErrors({});
    setPendingDeleteId(null);

    let createdId: string | null = null;
    let persisted = false;

    try {
      const anchor = await readAnchor(book);
      const rawCfi = anchor.location.cfi;
      const cfi = book.kind === 'epub' && isEpubCfi(rawCfi) ? rawCfi.trim() : '';
      const page = book.kind === 'pdf' ? pageNumber(anchor.location.page) : null;

      if (book.kind === 'epub' && !cfi) {
        throw new Error(t('bookmarks.bookStillOpening'));
      }
      if (book.kind === 'pdf' && page === null) {
        throw new Error(t('bookmarks.pdfPageNotReady'));
      }

      const freshOutline = (await loadOutline(book.id).catch(() => null)) ?? outline;
      const chapterLabel = resolveChapterLabel(
        {
          kind: book.kind,
          cfi,
          page: page ?? undefined,
          percent: anchor.percent ?? undefined,
          outline: freshOutline,
        },
        t,
      );
      const fallbackExcerpt =
        book.kind === 'pdf'
          ? excerptFromText(
              `${book.title} · ${
                page !== null ? t('bookmarks.page', { page }) : ''
              }`,
              180,
            )
          : excerptFromText(chapterLabel, 180) || t('bookmarks.savedPosition');

      const record = makeBookmark({
        bookId: book.id,
        cfi,
        ...(page !== null ? { page } : {}),
        chapterLabel,
        excerpt: fallbackExcerpt,
      });

      createdId = record.id;
      setBookmarks((previous) => sortBookmarks([...previous, record]));
      focusScrollId.current = record.id;
      setExpandedId(record.id);
      setQuery('');

      // Persist the fallback row before the (possibly slow) chapter-text read.
      await saveBookmark(record);
      persisted = true;
      if (book?.id) {
        try {
          announceArtifactsChanged({
            bookId: book.id,
            kind: 'bookmark',
            ids: [record.id],
          });
        } catch {
          // The bookmark is saved; a listener must not turn that into an error.
        }
      }
      if (mountedRef.current) {
        setOutline(freshOutline);
        setNotice(t('bookmarks.saved', { label: chapterLabel }));
      }

      if (book.kind === 'epub') {
        const text = await readChapterText(1500);
        const excerpt = excerptFromText(text, 180);
        if (excerpt && excerpt !== record.excerpt) {
          const enriched: Bookmark = { ...record, excerpt };
          if (mountedRef.current) {
            setBookmarks((previous) =>
              sortBookmarks(previous.map((row) => (row.id === enriched.id ? enriched : row))),
            );
          }
          try {
            await saveBookmark(enriched);
          } catch {
            // The first write already made the bookmark durable. Keep the
            // stored fallback excerpt rather than deleting a saved row.
            if (mountedRef.current) {
              setBookmarks((previous) =>
                sortBookmarks(
                  previous.map((row) =>
                    row.id === enriched.id ? { ...enriched, excerpt: fallbackExcerpt } : row,
                  ),
                ),
              );
            }
          }
        }
      }
    } catch (reason) {
      if (createdId && !persisted) {
        if (mountedRef.current) {
          if (focusScrollId.current === createdId) focusScrollId.current = null;
          setBookmarks((previous) => previous.filter((row) => row.id !== createdId));
          setExpandedId((previous) => (previous === createdId ? null : previous));
        }
      }
      if (mountedRef.current) {
        setError(
          persisted
            ? t('bookmarks.savedNoPreview')
            : errorMessage(reason, t('errors.bookmarkSaveFailed')),
        );
      }
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const deleteBookmark = async (bookmark: Bookmark) => {
    if (busy !== null) return;

    setBusy('delete');
    setError(null);
    setNotice(null);

    try {
      await removeBookmark(bookmark.id);
      try {
        announceArtifactsChanged({
          bookId: bookmark.bookId,
          kind: 'bookmark',
          ids: [bookmark.id],
        });
      } catch {
        // The bookmark is gone; a listener must not turn that into an error.
      }
      if (!mountedRef.current) return;

      setBookmarks((previous) => previous.filter((row) => row.id !== bookmark.id));
      setNotes((previous) =>
        sortNotes(
          previous.map((note) => {
            const ids = note.bookmarkIds;
            if (!ids?.includes(bookmark.id)) return note;
            const remaining = normalizeBookmarkIds(ids.filter((id) => id !== bookmark.id));
            const next: Note = { ...note };
            if (remaining.length > 0) next.bookmarkIds = remaining;
            else delete next.bookmarkIds;
            return next;
          }),
        ),
      );
      setExpandedId((previous) => (previous === bookmark.id ? null : previous));
      setNotice(t('bookmarks.deleted'));
    } catch (reason) {
      if (mountedRef.current) {
        setRowErrors((previous) => ({
          ...previous,
          [bookmark.id]: errorMessage(reason, t('errors.bookmarkDeleteFailed')),
        }));
      }
    } finally {
      if (mountedRef.current) {
        setBusy(null);
        setPendingDeleteId(null);
      }
    }
  };

  const saveQuickNote = async (bookmark: Bookmark, body: string): Promise<boolean> => {
    const text = body.trim();
    if (!text || !book?.id) return false;

    try {
      const note = makeNote({
        bookId: book.id,
        ...(bookmark.cfi.trim() ? { cfi: bookmark.cfi } : {}),
        ...(bookmark.page !== undefined ? { page: bookmark.page } : {}),
        // A bookmark has no quote field; its excerpt is the anchor text.
        ...(bookmark.excerpt.trim() ? { quote: bookmark.excerpt } : {}),
        body: text,
        source: 'typed',
        bookmarkIds: [bookmark.id],
      });

      await saveNote(note);
      if (mountedRef.current) {
        setNotes((previous) =>
          sortNotes([note, ...previous.filter((row) => row.id !== note.id)]),
        );
        setNotice(t('bookmarks.quickNoteSaved'));
      }
      return true;
    } catch {
      return false;
    }
  };

  const clearRowError = (id: string) => {
    setRowErrors((previous) => {
      if (!(id in previous)) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  };

  const jumpTo = async (bookmark: Bookmark) => {
    clearRowError(bookmark.id);
    setError(null);
    setNotice(null);

    if (!book?.id) {
      setRowErrors((previous) => ({
        ...previous,
        [bookmark.id]: t('errors.bookmarkInvalid'),
      }));
      return;
    }

    if (book.kind === 'pdf') {
      const page = pageNumber(bookmark.page);
      if (page === null) {
        setRowErrors((previous) => ({
          ...previous,
          [bookmark.id]: t('errors.bookmarkInvalid'),
        }));
        return;
      }
      goToPdfPage(page);
      revealReaderOnMobile();
      return;
    }

    const rawCfi = bookmark.cfi;
    const cfi = isEpubCfi(rawCfi) ? rawCfi.trim() : '';
    const page = pageNumber(bookmark.page);
    if (!cfi && page === null) {
      setRowErrors((previous) => ({
        ...previous,
        [bookmark.id]: t('errors.bookmarkInvalid'),
      }));
      return;
    }

    const reader = handleRef.current;
    if (!reader) {
      setRowErrors((previous) => ({
        ...previous,
        [bookmark.id]: t('bookmarks.bookStillOpening'),
      }));
      return;
    }

    try {
      await reader.goTo(cfi ? { cfi } : { page: page ?? 1 });
      revealReaderOnMobile();
    } catch {
      setRowErrors((previous) => ({
        ...previous,
        [bookmark.id]: t('errors.bookmarkInvalid'),
      }));
    }
  };

  const registerRow = (id: string, element: HTMLLIElement | null) => {
    if (element) rowRefs.current.set(id, element);
    else rowRefs.current.delete(id);
  };

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  const primaryButton = (
    <button
      type="button"
      className="bookmarks__primary"
      onClick={() => void addBookmark()}
      disabled={!hasBook || busy !== null || pdfNeedsPage}
      title={pdfNeedsPage ? t('bookmarks.pdfPageNotReady') : undefined}
    >
      {busy === 'bookmark' ? t('bookmarks.adding') : t('bookmarks.add')}
    </button>
  );

  return (
    <section
      className="bookmarks"
      data-view="bookmarks"
      aria-labelledby={headingId}
      aria-busy={status === 'loading' ? true : undefined}
    >
      <header className="bookmarks__head">
        <div className="bookmarks__title-row">
          <h3 id={headingId} className="bookmarks__title">
            {t('bookmarks.title')}
          </h3>
          {status === 'ready' ? (
            <span className="bookmarks__count">{countLabel}</span>
          ) : null}
        </div>
      </header>

      {status === 'loading' ? (
        <div className="bookmarks__loading">
          <div className="bookmarks__skeleton" aria-hidden="true">
            <span className="bookmarks__skeleton-line bookmarks__skeleton-line--title" />
            <span className="bookmarks__skeleton-line bookmarks__skeleton-line--wide" />
            <span className="bookmarks__skeleton-line bookmarks__skeleton-line--short" />
          </div>
          <p className="visually-hidden" role="status">
            {t('bookmarks.loading')}
          </p>
        </div>
      ) : null}

      {status === 'error' ? (
        <div className="bookmarks__banner" role="alert">
          <p>{error || t('bookmarks.loadError')}</p>
          <button
            type="button"
            className="bookmarks__retry"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            {t('common.tryAgain')}
          </button>
        </div>
      ) : null}

      {status === 'ready' && bookMissing ? (
        <>
          <div className="bookmarks__banner">
            <p>{t('bookmarks.bookMissing')}</p>
          </div>
          {primaryButton}
        </>
      ) : null}

      {status === 'ready' && !bookMissing ? (
        <>
          {pdfNeedsPage ? (
            <p className="bookmarks__notice" role="status">
              {t('bookmarks.pdfPageNotReady')}
            </p>
          ) : null}

          {hasAny ? primaryButton : null}

          {notice ? (
            <p className="bookmarks__notice" role="status">
              {notice}
            </p>
          ) : null}

          {error ? (
            <div className="bookmarks__banner" role="alert">
              <p>{error}</p>
              <button
                type="button"
                className="bookmarks__retry"
                onClick={() => setError(null)}
              >
                {t('common.dismiss')}
              </button>
            </div>
          ) : null}

          {hasAny ? (
            <div className="bookmarks__search-wrap">
              <label className="visually-hidden" htmlFor={searchId}>
                {t('bookmarks.search')}
              </label>
              <input
                id={searchId}
                type="search"
                className="bookmarks__search"
                value={query}
                placeholder={t('bookmarks.search')}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPendingDeleteId(null);
                }}
              />
            </div>
          ) : null}

          {groups.length === 0 ? (
            hasAny ? (
              <p className="bookmarks__empty">{emptyText}</p>
            ) : (
              <div className="bookmarks__empty">
                <p className="bookmarks__empty-text">{t('bookmarks.empty')}</p>
                {primaryButton}
              </div>
            )
          ) : (
            <div className="bookmarks__list">
              {groups.map((group) => (
                <section key={group.key} className="bookmarks__group">
                  {group.label ? (
                    <h4 className="bookmarks__group-title">{group.label}</h4>
                  ) : null}

                  <ul
                    className="bookmarks__rows"
                    aria-label={group.label || t('bookmarks.listLabel')}
                  >
                    {group.rows.map((bookmark) => {
                      const linked = linkedNotes.get(bookmark.id) ?? [];
                      return (
                        <BookmarkRow
                          key={bookmark.id}
                          bookmark={bookmark}
                          label={labelFor(bookmark)}
                          meta={metaFor(bookmark)}
                          noteCount={linked.length}
                          linkedNotes={linked}
                          invalidMessage={invalidMessageFor(bookmark)}
                          error={rowErrors[bookmark.id]}
                          expanded={expandedId === bookmark.id}
                          pendingDelete={pendingDeleteId === bookmark.id}
                          deleting={busy === 'delete' && pendingDeleteId === bookmark.id}
                          disabled={busy !== null}
                          rowRef={(element) => registerRow(bookmark.id, element)}
                          onJump={() => void jumpTo(bookmark)}
                          onToggleExpand={() =>
                            setExpandedId((previous) =>
                              previous === bookmark.id ? null : bookmark.id,
                            )
                          }
                          onDeleteRequest={() => setPendingDeleteId(bookmark.id)}
                          onConfirmDelete={() => void deleteBookmark(bookmark)}
                          onCancelDelete={() => setPendingDeleteId(null)}
                          onOpenNote={(noteId) =>
                            setRailFocus({ view: 'notes', id: noteId })
                          }
                          onAsk={() =>
                            setRailFocus({
                              view: 'ask',
                              id: bookmark.id,
                              intent: 'explain-passage',
                            })
                          }
                          onQuickNote={(body) => saveQuickNote(bookmark, body)}
                        />
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
