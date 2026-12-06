import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent as ReactDragEvent } from 'react';
import {
  ACCEPTED_FILE_TYPES,
  IngestError,
  ingestFile,
  isSupportedFile,
  type ImportResult,
  type IngestPhase,
} from '../../lib/epub/ingest';
import {
  deleteBookCascade,
  describeError,
  listShelf,
  withTimeout,
  type ShelfEntry,
} from '../../lib/storage';
import { loadEpubEngine } from '../../lib/epub/engine';
import type { BookRecord } from '../../lib/contracts';
import { useT, type MessageKey } from '../../i18n';
import { setRailBooks } from '../chrome/rail-store';
import BookCard from './BookCard';
import ContinueHero from './ContinueHero';
import CoverStudio from './CoverStudio';
import EmptyShelf from './EmptyShelf';
import StoragePanel from './StoragePanel';
import { formatBytes } from './format';
import './library.css';

type NoticeKind = 'ok' | 'info' | 'error';

interface Notice {
  id: number;
  kind: NoticeKind;
  text: string;
}

interface ImportJob {
  /** Files finished so far. */
  done: number;
  total: number;
  name: string;
  phase: IngestPhase;
}

const PHASE_KEY: Record<IngestPhase, MessageKey> = {
  reading: 'shelf.phaseReading',
  parsing: 'shelf.phaseParsing',
  saving: 'shelf.phaseSaving',
};

const LOAD_TIMEOUT_MS = 8_000;
const NOTICE_TTL_MS = 7_000;

function dragHasFiles(event: ReactDragEvent<HTMLElement>): boolean {
  const types = event.dataTransfer?.types;
  return types ? Array.from(types).includes('Files') : false;
}

export default function Library() {
  const { t } = useT();
  const [shelf, setShelf] = useState<ShelfEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [storageToken, setStorageToken] = useState(0);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [importJob, setImportJob] = useState<ImportJob | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ShelfEntry | null>(null);
  const [coverTarget, setCoverTarget] = useState<ShelfEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dragDepth = useRef(0);
  const importLock = useRef(false);
  const noticeSeq = useRef(0);

  const pushNotice = useCallback((kind: NoticeKind, text: string) => {
    noticeSeq.current += 1;
    const id = noticeSeq.current;
    setNotices((previous) => [...previous.slice(-3), { id, kind, text }]);
  }, []);

  const dismissNotice = useCallback((id: number) => {
    setNotices((previous) => previous.filter((notice) => notice.id !== id));
  }, []);

  /* ---------------------------------------------------------------- */
  /* Warm the EPUB engine                                              */
  /* ---------------------------------------------------------------- */

  // The engine is the one heavyweight dependency of an import. Fetching it
  // while the reader browses the shelf removes the network step from the drop,
  // and a failure here is retried by `ingestFile` instead of surfacing a toast
  // before the user has done anything.
  useEffect(() => {
    void loadEpubEngine().catch(() => {
      // Import owns the user-facing error; a failed warm-up stays silent.
    });
  }, []);

  /* ---------------------------------------------------------------- */
  /* Load the shelf                                                    */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    let alive = true;
    setLoadError(null);

    withTimeout(
      listShelf(),
      LOAD_TIMEOUT_MS,
      t('errors.libraryTimeout'),
    )
      .then((entries) => {
        if (alive) setShelf(entries);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setShelf([]);
        setLoadError(describeError(error));
      });

    return () => {
      alive = false;
    };
  }, [reloadToken]);

  /** The rail's `All Books` selector is only honest if it is fed the shelf. */
  useEffect(() => {
    if (!shelf) return;
    setRailBooks(shelf.map(({ book }) => ({ id: book.id, title: book.title })));
  }, [shelf]);

  /* ---------------------------------------------------------------- */
  /* Import                                                            */
  /* ---------------------------------------------------------------- */

  const importFiles = useCallback(
    async (incoming: File[]) => {
      if (importLock.current) {
        pushNotice('info', t('shelf.importAlreadyRunning'));
        return;
      }

      const files = incoming.filter(isSupportedFile);
      const skipped = incoming.length - files.length;
      if (skipped > 0) {
        pushNotice(
          'error',
          t('shelf.importSkipped', {
            count: skipped,
            files: t(skipped === 1 ? 'shelf.fileSingular' : 'shelf.filePlural'),
          }),
        );
      }
      if (files.length === 0) return;

      importLock.current = true;
      const added: ImportResult[] = [];
      const failures: string[] = [];

      try {
        for (let index = 0; index < files.length; index += 1) {
          const file = files[index];
          setImportJob({ done: index, total: files.length, name: file.name, phase: 'reading' });
          try {
            added.push(
              await ingestFile(file, {
                onPhase: (phase) =>
                  setImportJob({ done: index, total: files.length, name: file.name, phase }),
              }),
            );
          } catch (error) {
            const reason = describeError(error) as MessageKey;
            const vars = error instanceof IngestError ? error.vars : undefined;
            failures.push(`${file.name} — ${t(reason, vars)}`);
          }
        }
      } finally {
        importLock.current = false;
        setImportJob(null);
      }

      for (const result of added) {
        if (result.duplicate) {
          pushNotice('info', t('shelf.duplicate', { title: result.book.title }));
          continue;
        }
        const chapters = result.chapterCount
          ? t('shelf.addedChapters', {
              count: result.chapterCount,
              chapters: t(
                result.chapterCount === 1 ? 'shelf.chapterSingular' : 'shelf.chapterPlural',
              ),
            })
          : '';
        pushNotice('ok', t('shelf.added', { title: result.book.title, chapters }));
        for (const warning of result.warnings) {
          pushNotice('info', `${result.book.title}: ${t(warning)}`);
        }
      }

      for (const failure of failures.slice(0, 3)) {
        pushNotice('error', failure);
      }
      if (failures.length > 3) {
        pushNotice('error', t('shelf.importMoreFailed', { count: failures.length - 3 }));
      }

      if (added.length > 0) {
        setReloadToken((token) => token + 1);
        setStorageToken((token) => token + 1);
      }
    },
    [pushNotice, t],
  );

  const openPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const list = event.target.files;
    // Copy the FileList before resetting the input: clearing `value` empties
    // the input's live FileList in some browsers. Resetting first also lets the
    // same filename fire `change` again.
    const files: File[] = list ? Array.from(list) : [];
    event.target.value = '';
    if (files.length > 0) void importFiles(files);
  };

  /* ---------------------------------------------------------------- */
  /* Drag and drop anywhere                                            */
  /* ---------------------------------------------------------------- */

  const handleDragEnter = (event: ReactDragEvent<HTMLElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragActive(true);
  };

  const handleDragOver = (event: ReactDragEvent<HTMLElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = () => {
    // Do not gate this on `types`: some browsers report an empty list on
    // dragleave, which would leave the overlay stuck after leaving the window.
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  };

  const handleDrop = (event: ReactDragEvent<HTMLElement>) => {
    if (!dragHasFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);

    const list = event.dataTransfer?.files;
    const files: File[] = list ? Array.from(list) : [];
    if (files.length > 0) void importFiles(files);
  };

  /**
   * A drop that misses the shelf would otherwise navigate the tab to the file.
   * Prevent that everywhere, and treat a drop on the rail as an import too —
   * the reader should not have to aim.
   */
  useEffect(() => {
    const isFileDrag = (event: DragEvent): boolean => {
      const types = event.dataTransfer?.types;
      return types ? Array.from(types).includes('Files') : false;
    };

    const onDragOver = (event: DragEvent) => {
      if (isFileDrag(event)) event.preventDefault();
    };

    const onDrop = (event: DragEvent) => {
      if (!isFileDrag(event) || event.defaultPrevented) return;
      event.preventDefault();

      const list = event.dataTransfer?.files;
      const files: File[] = list ? Array.from(list) : [];
      if (files.length > 0 && !importLock.current) void importFiles(files);
    };

    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [importFiles]);

  /* ---------------------------------------------------------------- */
  /* Delete                                                            */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (pendingDelete && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        // Already open (a second click before the state settled).
      }
    } else if (!pendingDelete && dialog.open) {
      dialog.close();
    }
  }, [pendingDelete]);

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;

    setDeleting(true);
    const entry = pendingDelete;

    try {
      const summary = await withTimeout(
        deleteBookCascade(entry.book.id),
        15_000,
        t('errors.deleteTimeout'),
      );

      // Drop the card immediately: the shelf must not need a reload to be
      // honest about a book that is already gone from IndexedDB.
      setShelf((previous) =>
        previous ? previous.filter((item) => item.book.id !== entry.book.id) : previous,
      );
      setStorageToken((token) => token + 1);

      if (summary.artifacts > 0) {
        pushNotice(
          'ok',
          t('shelf.removedWithItems', {
            title: entry.book.title,
            count: summary.artifacts,
            items: t(summary.artifacts === 1 ? 'shelf.itemSingular' : 'shelf.itemPlural'),
          }),
        );
      } else {
        pushNotice('ok', t('shelf.removed', { title: entry.book.title }));
      }
    } catch (error) {
      pushNotice('error', t('shelf.removeFailed', { title: entry.book.title, reason: describeError(error) }));
      // A partial cascade is repaired by reading the database again.
      setReloadToken((token) => token + 1);
    } finally {
      setDeleting(false);
      setPendingDelete(null);
    }
  };

  /* ---------------------------------------------------------------- */
  /* Covers                                                            */
  /* ---------------------------------------------------------------- */

  const openCoverStudio = useCallback((entry: ShelfEntry) => {
    setCoverTarget(entry);
  }, []);

  const saveCover = useCallback(
    (book: BookRecord) => {
      // Replace only the book: progress, stats and the derived percentage stay
      // attached to the same shelf entry.
      setShelf((previous) =>
        previous
          ? previous.map((entry) => (entry.book.id === book.id ? { ...entry, book } : entry))
          : previous,
      );
      setStorageToken((token) => token + 1);
      pushNotice('ok', t('cover.saved'));
    },
    [pushNotice, t],
  );

  const closeCoverStudio = useCallback(() => {
    const bookId = coverTarget?.book.id ?? null;
    setCoverTarget(null);
    if (!bookId) return;

    // The studio closes the dialog before this runs, so focus can leave the
    // top layer on the next frame. The shelf owns the focus return.
    window.requestAnimationFrame(() => {
      const button = Array.from(
        document.querySelectorAll<HTMLElement>('[data-cover-edit]'),
      ).find((element) => element.dataset.coverEdit === bookId);
      button?.focus();
    });
  }, [coverTarget]);

  /* ---------------------------------------------------------------- */
  /* Transient notices                                                 */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (notices.length === 0) return;

    const timers = notices
      .filter((notice) => notice.kind !== 'error')
      .map((notice) =>
        window.setTimeout(() => {
          setNotices((previous) => previous.filter((item) => item.id !== notice.id));
        }, NOTICE_TTL_MS),
      );

    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [notices]);

  /* ---------------------------------------------------------------- */
  /* Derived                                                           */
  /* ---------------------------------------------------------------- */

  const hero = useMemo(() => {
    if (!shelf || shelf.length === 0) return null;
    const unfinished = shelf
      .filter((entry) => entry.percent > 0 && entry.percent < 0.995)
      .sort((a, b) => (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0));
    return unfinished.length > 0 ? unfinished[0] : shelf[0];
  }, [shelf]);

  const totalBytes = useMemo(
    () => (shelf ?? []).reduce((sum, entry) => sum + entry.book.size, 0),
    [shelf],
  );

  const summary = loadError
    ? t('shelf.unavailable')
    : shelf === null
      ? t('shelf.opening')
      : shelf.length === 0
        ? t('shelf.noBooksYet')
        : totalBytes > 0
          ? t('shelf.bookCountSize', {
              count: shelf.length,
              books: t(shelf.length === 1 ? 'shelf.bookSingular' : 'shelf.bookPlural'),
              size: formatBytes(totalBytes),
            })
          : t('shelf.bookCount', {
              count: shelf.length,
              books: t(shelf.length === 1 ? 'shelf.bookSingular' : 'shelf.bookPlural'),
            });

  const latestNotice = notices.length > 0 ? notices[notices.length - 1] : null;

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div
      className="lib"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <header className="lib__head">
        <div>
          <h1 className="page-title">{t('shelf.title')}</h1>
          <p className="lib__count muted">{summary}</p>
        </div>
        {/* The empty state owns the "choose files" call to action; a second
            "add books" button in the header would just be a duplicate. */}
        {shelf && shelf.length > 0 ? (
          <div className="lib__actions">
            <button
              type="button"
              className="lib-btn lib-btn--primary"
              onClick={openPicker}
              disabled={importJob !== null}
            >
              {importJob ? t('shelf.importing') : t('shelf.addBooks')}
            </button>
          </div>
        ) : null}
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_FILE_TYPES}
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="visually-hidden"
        onChange={handleInputChange}
      />

      <p className="visually-hidden" role="status" aria-live="polite">
        {latestNotice?.text ?? ''}
      </p>

      {importJob ? (
        <p className="lib-import" role="status">
          {t('shelf.importingProgress', {
            current: Math.min(importJob.done + 1, importJob.total),
            total: importJob.total,
            phase: t(PHASE_KEY[importJob.phase]),
            name: importJob.name,
          })}
        </p>
      ) : null}

      {notices.length > 0 ? (
        <ul className="lib-notices">
          {notices.map((notice) => (
            <li key={notice.id} className={`lib-notice lib-notice--${notice.kind}`}>
              <span>{notice.text}</span>
              <button
                type="button"
                className="lib-notice__close"
                onClick={() => dismissNotice(notice.id)}
                aria-label={t('common.dismiss')}
              >
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {loadError ? (
        <section className="lib-error" role="alert">
          <p className="smallcaps">{t('shelf.unavailable')}</p>
          <h2 className="lib-error__title">{t('shelf.unavailableTitle')}</h2>
          <p className="lib-error__text">{loadError}</p>
          <button
            type="button"
            className="lib-btn"
            onClick={() => setReloadToken((token) => token + 1)}
          >
            {t('common.tryAgain')}
          </button>
        </section>
      ) : shelf === null ? (
        <p className="lib-loading muted">{t('shelf.opening')}</p>
      ) : shelf.length === 0 ? (
        <EmptyShelf onPick={openPicker} busy={importJob !== null} />
      ) : (
        <>
          {hero ? (
            <ContinueHero entry={hero} onDelete={setPendingDelete} onEditCover={openCoverStudio} />
          ) : null}

          <section className="lib-shelf" aria-labelledby="lib-all-books">
            <div className="lib-shelf__head">
              <h2 className="smallcaps" id="lib-all-books">
                {t('shelf.allBooks')}
              </h2>
              <p className="lib-shelf__count">
                {t('shelf.titleCount', {
                  count: shelf.length,
                  titles: t(shelf.length === 1 ? 'shelf.titleSingular' : 'shelf.titlePlural'),
                })}
              </p>
            </div>

            <ul className="lib-grid">
              {shelf.map((entry) => (
                <li key={entry.book.id}>
                  <BookCard
                    entry={entry}
                    onDelete={setPendingDelete}
                    onEditCover={openCoverStudio}
                  />
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <StoragePanel bookCount={shelf?.length ?? 0} refreshToken={storageToken} />

      <CoverStudio entry={coverTarget} onClose={closeCoverStudio} onSaved={saveCover} />

      {dragActive ? (
        <div className="lib-drop" aria-hidden="true">
          <p className="lib-drop__panel">
            {t('shelf.dropToAdd')}
            <span>{t('shelf.acceptedFormats')}</span>
          </p>
        </div>
      ) : null}

      <dialog
        ref={dialogRef}
        className="lib-dialog"
        aria-labelledby="lib-delete-title"
        onClose={() => setPendingDelete(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setPendingDelete(null);
        }}
      >
        {pendingDelete ? (
          <div className="lib-dialog__body">
            <p className="smallcaps">{t('shelf.removeBook')}</p>
            <h2 className="lib-dialog__title" id="lib-delete-title">
              {t('shelf.removeConfirmTitle', { title: pendingDelete.book.title })}
            </h2>
            <p className="lib-dialog__text">{t('shelf.removeConfirmBody')}</p>
            <div className="lib-dialog__actions">
              <button
                type="button"
                className="lib-btn"
                onClick={() => setPendingDelete(null)}
                autoFocus
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="lib-btn lib-btn--primary"
                onClick={() => void confirmDelete()}
                disabled={deleting}
              >
                {deleting ? t('shelf.removing') : t('shelf.remove')}
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}
