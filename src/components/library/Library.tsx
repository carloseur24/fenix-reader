import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent as ReactDragEvent } from 'react';
import {
  ACCEPTED_FILE_TYPES,
  IngestError,
  ingestFile,
  isIngestCancelled,
  isSupportedFile,
  type ConflictDecision,
  type ImportConflict,
  type ImportResult,
  type IngestPhase,
} from '../../lib/epub/ingest';
import {
  deleteBookCascade,
  describeError,
  downloadBookSource,
  listShelf,
  readMarkdownSourceForEdit,
  withTimeout,
  type ShelfEntry,
} from '../../lib/storage';
import { loadEpubEngine } from '../../lib/epub/engine';
import type { BookRecord } from '../../lib/contracts';
import type { WebImportResult } from '../../lib/web/build';
import type { CleanArticleResult } from '../../lib/web/clean';
import { useT, type MessageKey } from '../../i18n';
import {
  COMPARE_MAX_BOOKS,
  COMPARE_MIN_BOOKS,
  COMPARE_QUERY_PARAM,
} from '../../lib/compare/types';
import {
  SHARE_ERROR_KEYS,
  SHARE_MAX_FILES,
  clearShareParams,
  parseShareLaunch,
  takeSharedFiles,
} from '../../lib/android/share';
import { hasLaunchQueue, listenForLaunchedFiles } from '../../lib/android/launch-queue';
import {
  TWA_UPGRADE_PARAM,
  clearUpgradeParam,
  markTwaDocument,
} from '../../lib/android/twa';
import { EntitlementProvider } from '../../lib/auth/entitlement';
import { isPlayBillingAvailable } from '../../lib/billing';
import { PLAN_BY_ID, type PlanId } from '../../lib/plans/catalog';
import { setRailBooks } from '../chrome/rail-store';
import UpgradeSheet from '../billing/UpgradeSheet';
import BookCard from './BookCard';
import ComparePicker from './ComparePicker';
import ContinueHero from './ContinueHero';
import CoverStudio from './CoverStudio';
import EmptyShelf from './EmptyShelf';
import ImportConflictDialog from './ImportConflictDialog';
import StoragePanel from './StoragePanel';
import WebImportDialog from '../web/WebImportDialog';
import MvhStatus from '../mvh/MvhStatus';
import TranslationStudio from '../translation/TranslationStudio';
import { formatBytes, readUrl } from './format';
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

type ShareStatus = 'idle' | 'reading' | 'pending' | 'error';

/**
 * The share prompt is driven by query parameters. Once the bytes are in
 * memory, remove them so a reload does not resurrect an old share and the TWA
 * back stack does not gain a duplicate shelf entry.
 */
function clearShareUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    window.history.replaceState(null, '', clearShareParams(window.location.href));
  } catch {
    // A sandboxed frame may refuse history writes; the prompt still works.
  }
}

function dragHasFiles(event: ReactDragEvent<HTMLElement>): boolean {
  const types = event.dataTransfer?.types;
  return types ? Array.from(types).includes('Files') : false;
}

export default function Library() {
  const { t } = useT();
  const [shelf, setShelf] = useState<ShelfEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editableMarkdown, setEditableMarkdown] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const [reloadToken, setReloadToken] = useState(0);
  const [storageToken, setStorageToken] = useState(0);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [importJob, setImportJob] = useState<ImportJob | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ShelfEntry | null>(null);
  const [coverTarget, setCoverTarget] = useState<ShelfEntry | null>(null);
  const [translateTarget, setTranslateTarget] = useState<ShelfEntry | null>(null);
  const [conflict, setConflict] = useState<ImportConflict | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [webOpen, setWebOpen] = useState(false);
  const [webBusy, setWebBusy] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  /** Book ids in pick order; the first becomes the primary reader pane. */
  const [compareIds, setCompareIds] = useState<string[]>([]);

  /* Android handoff: files waiting behind the import prompt. They are never
     imported on arrival. */
  const [sharedFiles, setSharedFiles] = useState<File[]>([]);
  const [shareSource, setShareSource] = useState<'share' | 'open' | null>(null);
  const [shareStatus, setShareStatus] = useState<ShareStatus>('idle');
  const [fileHandling, setFileHandling] = useState<boolean>(() => hasLaunchQueue());
  /** The web landing's paid CTAs link to /library?upgrade=…; in the TWA this
      becomes a policy notice instead of any purchase surface. */
  const [twaBilling, setTwaBilling] = useState(false);
  /** The paid plan that opened the billing sheet. */
  const [upgradePlan, setUpgradePlan] = useState<PlanId | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const compareButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dragDepth = useRef(0);
  const importLock = useRef(false);
  const noticeSeq = useRef(0);
  const conflictResolve = useRef<((decision: ConflictDecision) => void) | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  /** The cache-backed share prompt is bootstrapped once per page load. */
  const shareBootstrap = useRef(false);

  const pushNotice = useCallback((kind: NoticeKind, text: string) => {
    noticeSeq.current += 1;
    const id = noticeSeq.current;
    setNotices((previous) => [...previous.slice(-3), { id, kind, text }]);
  }, []);

  const dismissNotice = useCallback((id: number) => {
    setNotices((previous) => previous.filter((notice) => notice.id !== id));
  }, []);

  const closeUpgrade = useCallback(() => {
    setUpgradePlan(null);
    if (typeof window === 'undefined') return;
    try {
      window.history.replaceState(null, '', clearUpgradeParam(window.location.href));
    } catch {
      // The sheet is already closed; a refused history write is harmless.
    }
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

  /**
   * "Edit Markdown" is offered only when the original source is actually
   * recoverable. Doing that check once per Markdown card here keeps the
   * BookCard render synchronous and avoids opening the same archive twice.
   */
  useEffect(() => {
    if (!shelf || shelf.length === 0) {
      setEditableMarkdown(new Set<string>());
      return;
    }

    // Web imports keep `source.md` for provenance but are read-only; only
    // native Markdown books (`sourceFormat === 'md'`) are editable.
    const markdown = shelf.filter((entry) => entry.book.sourceFormat === 'md');
    if (markdown.length === 0) {
      setEditableMarkdown(new Set<string>());
      return;
    }

    let alive = true;
    void Promise.all(
      markdown.map(async (entry) => {
        try {
          const source = await withTimeout(
            readMarkdownSourceForEdit(entry.book),
            15000,
            'editor.loadTimeout',
          );
          return source !== null ? entry.book.id : null;
        } catch {
          return null;
        }
      }),
    ).then((ids) => {
      if (!alive) return;
      setEditableMarkdown(new Set(ids.filter((id): id is string => Boolean(id))));
    });

    return () => {
      alive = false;
    };
  }, [shelf]);

  /* ---------------------------------------------------------------- */
  /* Import                                                            */
  /* ---------------------------------------------------------------- */

  /**
   * The promise `ingestFile` awaits while the modal is open.
   *
   * Exactly one conflict can be pending: imports run in one sequential loop and
   * the dialog is modal. Keeping the resolver in a ref means a decision can be
   * settled without putting a side effect inside a state updater.
   */
  const requestConflict = useCallback(
    (next: ImportConflict) =>
      new Promise<ConflictDecision>((resolve) => {
        conflictResolve.current = resolve;
        setConflict(next);
      }),
    [],
  );

  const settleConflict = useCallback((decision: ConflictDecision) => {
    const resolve = conflictResolve.current;
    // A stale Escape/backdrop from the previous dialog must not answer the
    // next one; only a pending import can be settled.
    if (!resolve) return;
    conflictResolve.current = null;
    setConflict(null);
    resolve(decision);
  }, []);

  // A shelf unmounted mid-decision would otherwise leave the import loop (and
  // `importLock`) waiting forever. Resolve the safe answer instead.
  useEffect(
    () => () => {
      conflictResolve.current?.('cancel');
      conflictResolve.current = null;
    },
    [],
  );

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
      const cancelled: string[] = [];

      try {
        for (let index = 0; index < files.length; index += 1) {
          const file = files[index];
          const onPhase = (phase: IngestPhase) =>
            setImportJob({ done: index, total: files.length, name: file.name, phase });

          setImportJob({
            done: index,
            total: files.length,
            name: file.name,
            phase: 'reading',
          });

          try {
            added.push(
              await ingestFile(file, { onPhase, onConflict: requestConflict }),
            );
          } catch (error) {
            // A dismissed dialog is a decision, not a failure: no error toast.
            if (isIngestCancelled(error)) {
              cancelled.push(file.name);
              continue;
            }
            const reason = describeError(error) as MessageKey;
            const vars = error instanceof IngestError ? error.vars : undefined;
            failures.push(`${file.name} — ${t(reason, vars)}`);
          }
        }
      } finally {
        importLock.current = false;
        setImportJob(null);
        // Defensive: if the loop is unwinding while the dialog is up, release
        // the awaited import instead of leaving it pending.
        const pending = conflictResolve.current;
        conflictResolve.current = null;
        setConflict(null);
        pending?.('cancel');
      }

      for (const result of added) {
        if (result.duplicate) {
          pushNotice('info', t('shelf.duplicate', { title: result.book.title }));
          continue;
        }

        if (result.resolution === 'replace') {
          pushNotice('ok', t('shelf.replaced', { title: result.book.title }));
        } else if (result.resolution === 'rename') {
          pushNotice('ok', t('shelf.renamed', { title: result.book.title }));
        } else {
          const chapters = result.chapterCount
            ? t('shelf.addedChapters', {
                count: result.chapterCount,
                chapters: t(
                  result.chapterCount === 1 ? 'shelf.chapterSingular' : 'shelf.chapterPlural',
                ),
              })
            : '';
          pushNotice('ok', t('shelf.added', { title: result.book.title, chapters }));
        }

        for (const warning of result.warnings) {
          pushNotice('info', `${result.book.title}: ${t(warning)}`);
        }
      }

      for (const name of cancelled) {
        pushNotice('info', t('shelf.importCancelled', { name }));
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
    [pushNotice, requestConflict, t],
  );

  /* ---------------------------------------------------------------- */
  /* Android share/open handoff                                       */
  /* ---------------------------------------------------------------- */

  /**
   * "Open with" arrives through `window.launchQueue`. Chrome queues the launch
   * until this consumer exists, so a cold start on `/library` still gets it.
   * Registration is separate from the share-target query read: the two paths
   * must not disable each other.
   */
  useEffect(() => {
    const supported = listenForLaunchedFiles(
      (files) => {
        const usable = files.filter(isSupportedFile);
        const skipped = files.length - usable.length;
        if (skipped > 0) {
          pushNotice(
            'error',
            tRef.current('shelf.importSkipped', {
              count: skipped,
              files: tRef.current(
                skipped === 1 ? 'shelf.fileSingular' : 'shelf.filePlural',
              ),
            }),
          );
        }
        if (usable.length === 0) return;
        setSharedFiles(usable.slice(0, SHARE_MAX_FILES));
        setShareSource('open');
        setShareStatus('pending');
      },
      () => {
        setShareStatus('error');
        pushNotice('error', tRef.current('shelf.shareUnreadable'));
      },
    );

    setFileHandling(supported);
  }, [pushNotice]);

  /**
   * Paid-CTA entry point: `/library?upgrade=llama|fenix` opens the billing
   * sheet on the web. In the TWA the same URL must not expose a manual payment
   * link; Play Billing may open only when its flag and product ids are present,
   * otherwise the reader sees the link-free policy notice.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const twa = markTwaDocument();
    const params = new URLSearchParams(window.location.search);
    const requested = params.get(TWA_UPGRADE_PARAM);
    if (!requested) return;

    const plan = PLAN_BY_ID[requested as PlanId];
    if (!plan || plan.cta.kind !== 'paid') return;

    if (twa && !isPlayBillingAvailable()) {
      setTwaBilling(true);
      try {
        window.history.replaceState(null, '', clearUpgradeParam(window.location.href));
      } catch {
        // The notice is already on screen; a refused history write is harmless.
      }
      return;
    }

    setUpgradePlan(plan.id);

    if (twa) {
      // Play owns the purchase; drop the web intent so a reload cannot reopen
      // a stale checkout.
      try {
        window.history.replaceState(null, '', clearUpgradeParam(window.location.href));
      } catch {
        // A sandboxed frame may refuse history writes; the sheet still works.
      }
    }
  }, []);

  /**
   * A Web Share Target POST was answered with `303 /library?shared=<keys>`.
   * Read the cached bytes once, then strip the parameters and wait for the
   * reader to choose Import. No file is imported here.
   */
  useEffect(() => {
    if (typeof window === 'undefined' || shareBootstrap.current) return;
    shareBootstrap.current = true;

    const launch = parseShareLaunch(window.location.search);
    if (launch.error) {
      setShareStatus('error');
      pushNotice('error', tRef.current(SHARE_ERROR_KEYS[launch.error]));
      clearShareUrl();
    }
    if (launch.skipped > 0) {
      pushNotice('info', tRef.current('shelf.shareSomeSkipped'));
    }
    if (launch.ids.length === 0) return;

    setShareStatus('reading');
    void takeSharedFiles(launch.ids)
      .then(({ files, missing }) => {
        clearShareUrl();
        if (missing > 0) {
          pushNotice(
            'info',
            tRef.current(
              files.length > 0 ? 'shelf.shareMissingSome' : 'shelf.shareExpired',
            ),
          );
        }
        if (files.length === 0) {
          setShareStatus('error');
          return;
        }
        setSharedFiles(files);
        setShareSource('share');
        setShareStatus('pending');
      })
      .catch(() => {
        clearShareUrl();
        setShareStatus('error');
        pushNotice('error', tRef.current('shelf.shareUnreadable'));
      });
  }, [pushNotice]);

  const acceptShared = useCallback(() => {
    if (sharedFiles.length === 0) return;
    const files = sharedFiles;
    setSharedFiles([]);
    setShareSource(null);
    setShareStatus('idle');
    void importFiles(files);
  }, [importFiles, sharedFiles]);

  const dismissShared = useCallback(() => {
    if (sharedFiles.length === 0) return;
    setSharedFiles([]);
    setShareSource(null);
    setShareStatus('idle');
    pushNotice('info', t('shelf.shareDismissed'));
  }, [pushNotice, sharedFiles, t]);

  const openPicker = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const openWebImport = useCallback(() => setWebOpen(true), []);

  const closeWebImport = useCallback(() => setWebOpen(false), []);

  /**
   * A URL import is a normal shelf import: the same conflict decision, the same
   * notices, the same reload. The only extra note is the honest AI fallback.
   */
  const handleWebImported = useCallback(
    (result: WebImportResult, cleanup: CleanArticleResult | null) => {
      setReloadToken((token) => token + 1);
      setStorageToken((token) => token + 1);

      if (result.duplicate) {
        pushNotice('info', t('shelf.duplicate', { title: result.book.title }));
      } else if (result.resolution === 'replace') {
        pushNotice('ok', t('shelf.replaced', { title: result.book.title }));
      } else if (result.resolution === 'rename') {
        pushNotice('ok', t('shelf.renamed', { title: result.book.title }));
      } else {
        pushNotice('ok', t('web.imported', { title: result.book.title }));
      }

      for (const warning of result.warnings) {
        pushNotice('info', `${result.book.title}: ${t(warning)}`);
      }

      if (cleanup && !cleanup.usedAi && cleanup.fallbackReason) {
        pushNotice('info', t('web.errorAi'));
      }
    },
    [pushNotice, t],
  );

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

  const downloadBook = useCallback(
    async (entry: ShelfEntry) => {
      let downloaded = false;
      try {
        downloaded = (await downloadBookSource(entry.book)) !== null;
      } catch {
        // Fall through to the same notice as an unavailable source.
      }
      if (!downloaded) {
        pushNotice('error', t('shelf.downloadFailed', { title: entry.book.title }));
      }
    },
    [pushNotice, t],
  );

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
  /* Translation studio                                                */
  /* ---------------------------------------------------------------- */

  const openTranslationStudio = useCallback((entry: ShelfEntry) => {
    setTranslateTarget(entry);
  }, []);

  const closeTranslationStudio = useCallback(() => {
    const bookId = translateTarget?.book.id ?? null;
    setTranslateTarget(null);
    if (!bookId) return;

    // The derived book may have just appeared; focusing the card action again
    // keeps the keyboard path stable after the top layer closes.
    window.requestAnimationFrame(() => {
      const card = Array.from(
        document.querySelectorAll<HTMLElement>('[data-book-id]'),
      ).find((element) => element.dataset.bookId === bookId);
      card?.querySelector<HTMLElement>('.lib-card__menu-trigger')?.focus();
    });
  }, [translateTarget]);

  const handleTranslatedBook = useCallback(() => {
    // The studio has already told the reader the book is ready; the shelf just
    // needs to repaint with the new row.
    setReloadToken((token) => token + 1);
    setStorageToken((token) => token + 1);
  }, []);

  /* ---------------------------------------------------------------- */
  /* Compare selection                                                 */
  /* ---------------------------------------------------------------- */

  /** Selected entries in pick order, resolved against the current shelf. */
  const compareEntries = useMemo(() => {
    if (!shelf) return [];
    const byId = new Map(shelf.map((entry) => [entry.book.id, entry]));
    return compareIds.flatMap((id) => {
      const entry = byId.get(id);
      return entry ? [entry] : [];
    });
  }, [compareIds, shelf]);

  // A delete, replace or reload can remove a selected book. Drop it instead of
  // opening a compare URL that names a book the shelf no longer has.
  useEffect(() => {
    if (!shelf) return;
    const live = new Set(shelf.map((entry) => entry.book.id));
    setCompareIds((previous) => {
      const next = previous.filter((id) => live.has(id));
      return next.length === previous.length ? previous : next;
    });
  }, [shelf]);

  const closeCompare = useCallback(() => {
    setCompareMode(false);
    setCompareIds([]);
    // The card buttons became links again; return the keyboard user to the
    // action that started the mode instead of dropping focus on the body.
    window.requestAnimationFrame(() => compareButtonRef.current?.focus());
  }, []);

  const focusComparePicker = useCallback(() => {
    // The picker is sticky but it may be above the card the user acted on.
    // Focusing it (tabIndex -1) scrolls it into view and reads the count.
    window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>('[data-compare-picker]')
        ?.focus();
    });
  }, []);

  const startCompareMode = useCallback(() => {
    setCompareIds([]);
    setCompareMode(true);
    focusComparePicker();
  }, [focusComparePicker]);

  const toggleCompareBook = useCallback(
    (entry: ShelfEntry) => {
      const id = entry.book.id;

      if (compareIds.includes(id)) {
        setCompareIds(compareIds.filter((value) => value !== id));
        return;
      }
      if (compareIds.length >= COMPARE_MAX_BOOKS) {
        pushNotice('info', t('shelf.compareLimit'));
        return;
      }
      setCompareIds([...compareIds, id]);
    },
    [compareIds, pushNotice, t],
  );

  /** The card action seeds a comparison with that book as the primary pane. */
  const addBookToCompare = useCallback(
    (entry: ShelfEntry) => {
      setCompareIds([entry.book.id]);
      setCompareMode(true);
      focusComparePicker();
    },
    [focusComparePicker],
  );

  const openCompare = useCallback(() => {
    if (compareEntries.length < COMPARE_MIN_BOOKS) return;

    const [first, ...rest] = compareEntries;
    const companions = rest
      .map((entry) => encodeURIComponent(entry.book.id))
      .join(',');
    window.location.assign(
      `${readUrl(first.book.id)}?${COMPARE_QUERY_PARAM}=${companions}`,
    );
  }, [compareEntries]);

  // Escape leaves the mode without touching the shelf. A native dialog open on
  // top owns its own Escape, so the picker does not close behind it.
  useEffect(() => {
    if (!compareMode) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      closeCompare();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeCompare, compareMode]);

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
      data-compare-mode={compareMode ? 'true' : undefined}
      data-share-status={shareStatus}
      data-file-handling={fileHandling ? 'true' : undefined}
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
        <MvhStatus className="lib__mvh" />
        {/* The empty state owns the "choose files" call to action. The URL
            import is always available, including on an empty shelf. */}
        <div className="lib__actions">
          {shelf && shelf.length === 1 ? (
            <span id="lib-compare-needs-two" className="visually-hidden">
              {t('shelf.compareNeedsTwo')}
            </span>
          ) : null}
          {shelf && shelf.length > 0 && !compareMode ? (
            <button
              type="button"
              className="lib-btn"
              onClick={startCompareMode}
              ref={compareButtonRef}
              disabled={
                shelf.length < COMPARE_MIN_BOOKS || importJob !== null || webBusy
              }
              aria-describedby={
                shelf.length < COMPARE_MIN_BOOKS ? 'lib-compare-needs-two' : undefined
              }
              title={
                shelf.length < COMPARE_MIN_BOOKS
                  ? t('shelf.compareNeedsTwo')
                  : undefined
              }
              data-compare-start=""
            >
              {t('shelf.compare')}
            </button>
          ) : null}
          <button
            type="button"
            className="lib-btn"
            onClick={openWebImport}
            disabled={compareMode || importJob !== null || webBusy}
          >
            {t('web.importFromUrl')}
          </button>
          {shelf && shelf.length > 0 ? (
            <button
              type="button"
              className="lib-btn lib-btn--primary"
              onClick={openPicker}
              disabled={compareMode || importJob !== null || webBusy}
            >
              {importJob ? t('shelf.importing') : t('shelf.addBooks')}
            </button>
          ) : null}
        </div>
      </header>

      {shareStatus === 'reading' ? (
        <p className="lib-import" role="status" data-share-reading="">
          {t('shelf.shareReading')}
        </p>
      ) : null}

      {sharedFiles.length > 0 ? (
        <section
          className="lib-share"
          aria-labelledby="lib-share-title"
          data-share-prompt="pending"
          data-share-source={shareSource ?? 'share'}
          data-share-count={sharedFiles.length}
        >
          <div className="lib-share__head">
            <p className="smallcaps">
              {shareSource === 'open' ? t('shelf.openKicker') : t('shelf.shareKicker')}
            </p>
            <h2 className="lib-share__title" id="lib-share-title">
              {sharedFiles.length === 1
                ? t('shelf.sharePromptTitle')
                : t('shelf.sharePromptTitleMany', { count: sharedFiles.length })}
            </h2>
          </div>
          <p className="lib-share__body">{t('shelf.sharePromptBody')}</p>
          <ul className="lib-share__files">
            {sharedFiles.map((file, index) => (
              <li
                key={`${file.name}-${file.size}-${index}`}
                className="lib-share__file"
                data-share-file={file.name}
              >
                <span className="lib-share__name">{file.name}</span>
                <span className="lib-share__size muted">{formatBytes(file.size)}</span>
              </li>
            ))}
          </ul>
          <div className="lib-share__actions">
            <button
              type="button"
              className="lib-btn lib-btn--primary"
              onClick={acceptShared}
              disabled={importJob !== null || webBusy}
              data-share-accept=""
            >
              {sharedFiles.length === 1
                ? t('shelf.sharePromptImport')
                : t('shelf.sharePromptImportMany', { count: sharedFiles.length })}
            </button>
            <button
              type="button"
              className="lib-btn"
              onClick={dismissShared}
              disabled={importJob !== null}
              data-share-dismiss=""
            >
              {t('shelf.sharePromptDismiss')}
            </button>
          </div>
        </section>
      ) : null}

      {twaBilling ? (
        <section
          className="lib-share lib-share--policy"
          role="note"
          aria-labelledby="lib-twa-billing-title"
          data-twa-billing-notice=""
        >
          <div className="lib-share__head">
            <p className="smallcaps">{t('shelf.twaBillingKicker')}</p>
            <h2 className="lib-share__title" id="lib-twa-billing-title">
              {t('shelf.twaBillingTitle')}
            </h2>
          </div>
          <p className="lib-share__body">{t('shelf.twaBillingBody')}</p>
        </section>
      ) : null}

      {upgradePlan ? (
        <EntitlementProvider>
          <UpgradeSheet initialPlan={upgradePlan} onClose={closeUpgrade} />
        </EntitlementProvider>
      ) : null}

      {compareMode ? (
        <ComparePicker
          entries={compareEntries}
          onRemove={toggleCompareBook}
          onStart={openCompare}
          onCancel={closeCompare}
        />
      ) : null}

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
          {hero && !compareMode ? (
            <ContinueHero
              entry={hero}
              canEditMarkdown={editableMarkdown.has(hero.book.id)}
              onDelete={setPendingDelete}
              onEditCover={openCoverStudio}
              onDownload={downloadBook}
            />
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
                    canEditMarkdown={editableMarkdown.has(entry.book.id)}
                    onDelete={setPendingDelete}
                    onEditCover={openCoverStudio}
                    onDownload={downloadBook}
                    compareMode={compareMode}
                    compareIndex={
                      compareEntries.findIndex(
                        (selected) => selected.book.id === entry.book.id,
                      ) + 1
                    }
                    canCompare={shelf.length >= COMPARE_MIN_BOOKS}
                    onToggleCompare={toggleCompareBook}
                    onCompare={addBookToCompare}
                    onTranslate={openTranslationStudio}
                  />
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <StoragePanel bookCount={shelf?.length ?? 0} refreshToken={storageToken} />

      <CoverStudio entry={coverTarget} onClose={closeCoverStudio} onSaved={saveCover} />

      <TranslationStudio
        open={translateTarget !== null}
        bookId={translateTarget?.book.id ?? ''}
        onClose={closeTranslationStudio}
        onTranslatedBook={handleTranslatedBook}
      />

      <ImportConflictDialog conflict={conflict} onChoose={settleConflict} />

      <WebImportDialog
        open={webOpen}
        onClose={closeWebImport}
        onConflict={requestConflict}
        onImported={handleWebImported}
        onBusyChange={setWebBusy}
      />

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
