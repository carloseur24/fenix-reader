/**
 * Translation studio — the reader-facing surface for the BYOB pipeline.
 *
 * One modal `<dialog>` owns the whole flow: language pair, the prepared
 * chapter count and cost estimate, the voice/glossary preview, Start, the
 * per-chapter progress, pause/resume/cancel and the finished derived book.
 * The panel is mounted on both the shelf and the reader route by its parent;
 * the translation itself lives in the module-level runner, so closing this
 * dialog (or navigating away and reopening it) never stops a job. The runner
 * persists after every chapter and `resumeJobs()` is how a new page picks a
 * running job back up.
 *
 * Boundaries:
 *  - The source book is read locally; nothing is uploaded except the requested
 *    text batches through the AI transport.
 *  - The derived book is a normal private `BookRecord` saved by
 *    `saveTranslatedBook()`; the source is never touched.
 *  - The pro gate is `canUseTranslation()` with the authoritative entitlement:
 *    Pro unlocks the whole book, production otherwise allows the first chapter
 *    as a labelled daily sample, and a dev build keeps its full-studio preview.
 *  - Upgrade from the sample gate links to `/library?upgrade=llama`, where the
 *    billing sheet opens. The studio never invents a checkout URL.
 *
 * Escape is deliberately not "close": while a job is running it asks whether
 * to pause or to close without stopping. The close button never pauses a job.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { getAiConfig } from '../../lib/ai';
import { EntitlementProvider, useEntitlement } from '../../lib/auth/entitlement';
import { useAuth } from '../../lib/auth/use-auth';
import type { BookRecord } from '../../lib/contracts';
import { useT, type Locale, type MessageKey } from '../../i18n';
import { canUseTranslation } from '../../lib/plans/gates';
import {
  getBook,
  newId,
  saveTranslatedBook,
} from '../../lib/storage';
import { sourceUnits } from '../../lib/translation/chunk';
import {
  checkTranslationBudget,
  estimateTranslationCost,
} from '../../lib/translation/cost';
import type { TranslationEngineConnection } from '../../lib/translation/engine';
import {
  activeJobForBook,
  cancelJob,
  createTranslationConnection,
  pauseJob,
  prepareJobChapters,
  resumeJob,
  startJob,
  subscribe,
  TranslationRunnerError,
} from '../../lib/translation/runner';
import {
  loadChapters,
  loadJob,
  listJobs,
  resumeJobs,
  saveJob,
} from '../../lib/translation/store';
import { applyStyleCache, runStylePass } from '../../lib/translation/style';
import type {
  TranslationChapter,
  TranslationJob,
  TranslationJobStatus,
} from '../../lib/translation/types';
import { useUsage } from '../../lib/usage';
import UsageMeter from '../auth/UsageMeter';
import { readUrl } from '../library/format';
import './translation.css';

export interface TranslationStudioProps {
  open: boolean;
  /** The source book. Empty while the dialog is closed on a route with no book. */
  bookId: string;
  onClose: () => void;
  /** The shelf refreshes when the derived book is saved. */
  onTranslatedBook?: (book: BookRecord) => void;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Codes the prompt module understands; names come from `Intl.DisplayNames`. */
const TRANSLATION_LANGUAGES = [
  'en',
  'es',
  'fr',
  'de',
  'pt',
  'it',
  'nl',
  'ru',
  'ja',
  'zh',
  'ko',
  'ar',
  'hi',
  'tr',
  'pl',
  'sv',
  'da',
  'no',
  'fi',
  'cs',
  'el',
  'he',
  'uk',
  'ro',
  'hu',
  'id',
] as const;

/** One request is ~700 words; a readable wall-clock guess for the estimate. */
const WORDS_PER_MINUTE = 1_100;

const STATUS_KEYS: Record<TranslationJobStatus, MessageKey> = {
  draft: 'translate.statusPreparing',
  ready: 'translate.statusReady',
  running: 'translate.statusRunning',
  paused: 'translate.statusPaused',
  done: 'translate.statusDone',
  error: 'translate.statusError',
  cancelled: 'translate.statusCancelled',
};

const RUNNER_ERROR_KEYS: Record<string, MessageKey> = {
  busy: 'translate.errorBusy',
  'missing-job': 'translate.errorMissingJob',
  'missing-book': 'translate.bookMissing',
  'empty-book': 'translate.errorEmptyBook',
  config: 'translate.errorConfig',
  storage: 'translate.errorStorage',
};

/** One auto-resume request per module load; StrictMode must not double it. */
let autoResumeRequested = false;

function defaultPair(locale: Locale): { source: string; target: string } {
  // Target is the interface language. The opposite default keeps English and
  // Spanish UIs from starting with the same language on both sides.
  return locale === 'es' ? { source: 'en', target: 'es' } : { source: 'es', target: 'en' };
}

function failureKey(error: unknown, fallback: MessageKey): MessageKey {
  if (error instanceof TranslationRunnerError) {
    return RUNNER_ERROR_KEYS[error.code] ?? fallback;
  }
  return fallback;
}

function createDraftJob(
  bookId: string,
  sourceLang: string,
  targetLang: string,
): TranslationJob {
  const stamp = Date.now();
  return {
    id: newId('tj'),
    sourceBookId: bookId,
    sourceLang,
    targetLang,
    status: 'draft',
    chapterCount: 0,
    doneChapters: 0,
    tokensIn: 0,
    tokensOut: 0,
    estimatedCostUsd: 0,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

function totalWords(rows: readonly TranslationChapter[]): {
  total: number;
  byIndex: Map<number, number>;
} {
  const byIndex = new Map<number, number>();
  let total = 0;
  for (const row of rows) {
    const count = row.pairs.reduce((sum, pair) => sum + sourceUnits(pair.original), 0);
    byIndex.set(row.index, count);
    total += count;
  }
  return { total, byIndex };
}

/** Human language labels without shipping 26 translated names. */
interface DisplayNamesLike {
  of(code: string): string | undefined;
}

function languageOptions(locale: Locale): { code: string; label: string }[] {
  let names: DisplayNamesLike | null = null;
  const Ctor = (
    Intl as unknown as {
      DisplayNames?: new (
        locales: string[],
        options: { type: string },
      ) => DisplayNamesLike;
    }
  ).DisplayNames;

  if (Ctor) {
    try {
      names = new Ctor([locale === 'es' ? 'es' : 'en'], { type: 'language' });
    } catch {
      names = null;
    }
  }

  return TRANSLATION_LANGUAGES.map((code) => ({
    code,
    label: names?.of(code) || code.toUpperCase(),
  }));
}

function TranslationStudioDialog({
  open,
  bookId,
  onClose,
  onTranslatedBook,
}: TranslationStudioProps) {
  const { t, locale } = useT();
  const auth = useAuth();
  const { isPro, loading: entitlementLoading } = useEntitlement();
  const hosted = getAiConfig().mode === 'hosted';
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const subtitleId = `${baseId}-subtitle`;
  const escapeTitleId = `${baseId}-escape-title`;

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const escapeButtonRef = useRef<HTMLButtonElement>(null);
  const escapeSectionRef = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const jobRef = useRef<TranslationJob | null>(null);
  const bookRef = useRef<BookRecord | null>(null);
  const loadToken = useRef(0);
  const finalizing = useRef(false);
  const finalized = useRef<Set<string>>(new Set());
  const abandonStart = useRef(false);
  const wordCounts = useRef<Map<number, number>>(new Map());
  const finalizeRef = useRef<(job: TranslationJob) => Promise<void>>(
    async () => undefined,
  );

  const gate = useMemo(
    () => canUseTranslation({ entitled: isPro, loading: entitlementLoading }),
    [entitlementLoading, isPro],
  );
  const sampleOnly = gate.source === 'sample';
  const planGatePending = gate.source === 'loading';
  const sampleAvailable = gate.allowed || gate.sampleChapters > 0;
  const usage = useUsage('translate');
  const dailyExhausted = hosted && usage.ready && usage.remaining === 0;
  const needsAccount = hosted && auth.configured && !auth.loading && !auth.user;

  const [book, setBook] = useState<BookRecord | null>(null);
  const [job, setJob] = useState<TranslationJob | null>(null);
  const [chapters, setChapters] = useState<TranslationChapter[]>([]);
  const [words, setWords] = useState(0);
  const [hasWork, setHasWork] = useState(false);
  const [sourceLang, setSourceLang] = useState('en');
  const [targetLang, setTargetLang] = useState('es');
  const [loading, setLoading] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<MessageKey | null>(null);
  const [starting, setStarting] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<MessageKey | null>(null);
  const [derivedId, setDerivedId] = useState<string | null>(null);
  const [activeChapter, setActiveChapter] = useState<number | null>(null);
  const [styleBusy, setStyleBusy] = useState(false);
  const [styleDegraded, setStyleDegraded] = useState(false);
  const [styleError, setStyleError] = useState<MessageKey | null>(null);
  const [runError, setRunError] = useState<MessageKey | null>(null);
  const [escapeAsk, setEscapeAsk] = useState(false);

  const numberFormat = useMemo(
    () => new Intl.NumberFormat(locale === 'es' ? 'es' : 'en'),
    [locale],
  );
  const currencyFormat = useMemo(
    () =>
      new Intl.NumberFormat(locale === 'es' ? 'es-ES' : 'en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
      }),
    [locale],
  );
  const languages = useMemo(() => languageOptions(locale), [locale]);

  /* ---------------------------------------------------------------- */
  /* Derived values                                                    */
  /* ---------------------------------------------------------------- */

  const scopeWords =
    sampleOnly || planGatePending
      ? (wordCounts.current.get(0) ?? 0)
      : words;
  const estimate = useMemo(
    () => estimateTranslationCost({ words: scopeWords }),
    [scopeWords],
  );
  const budget = useMemo(() => checkTranslationBudget(estimate), [estimate]);
  const minutes =
    estimate.words > 0 ? Math.max(1, Math.ceil(estimate.words / WORDS_PER_MINUTE) + 1) : 0;

  const total = job?.chapterCount ?? 0;
  const done = job?.doneChapters ?? 0;
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const running = job?.status === 'running';
  const paused = job?.status === 'paused';
  const errored = job?.status === 'error';
  const retrying = errored || (paused && Boolean(job?.error));
  const cancelled = job?.status === 'cancelled';
  const sameLanguage = Boolean(sourceLang) && sourceLang === targetLang;
  const sampleComplete = sampleOnly && paused && done > 0;
  const completed = job?.status === 'done' || sampleComplete;
  const pickersLocked =
    !job ||
    loading ||
    preparing ||
    starting ||
    styleBusy ||
    running ||
    job.status === 'done' ||
    job.status === 'cancelled' ||
    job.doneChapters > 0 ||
    hasWork;

  // Hide a stale bible as soon as either picker changes; the next preview or
  // Start syncs the language pair and clears the old cache in the job.
  const pairMatchesJob =
    Boolean(job) && job?.sourceLang === sourceLang && job?.targetLang === targetLang;
  const bible = pairMatchesJob ? job?.styleBible : undefined;
  const glossary = pairMatchesJob ? (job?.glossary ?? []) : [];

  const startDisabled =
    !job ||
    loading ||
    preparing ||
    starting ||
    styleBusy ||
    running ||
    completed ||
    cancelled ||
    total === 0 ||
    sameLanguage ||
    !sampleAvailable ||
    planGatePending ||
    needsAccount ||
    dailyExhausted ||
    !budget.allowed;

  /* ---------------------------------------------------------------- */
  /* Row helpers                                                       */
  /* ---------------------------------------------------------------- */

  const applyRows = useCallback((rows: TranslationChapter[]) => {
    const sorted = [...rows].sort((left, right) => left.index - right.index);
    const counted = totalWords(sorted);
    wordCounts.current = counted.byIndex;
    setChapters(sorted);
    setWords(counted.total);
    setHasWork(
      sorted.some((chapter) =>
        chapter.pairs.some((pair) => pair.translation.trim().length > 0),
      ),
    );
  }, []);

  const mergeChapter = useCallback((row: TranslationChapter) => {
    setChapters((previous) => {
      const byIndex = new Map(previous.map((chapter) => [chapter.index, chapter]));
      byIndex.set(row.index, row);
      return [...byIndex.values()].sort((left, right) => left.index - right.index);
    });

    if (row.pairs.some((pair) => pair.translation.trim().length > 0)) {
      setHasWork(true);
    }

    const count = row.pairs.reduce((sum, pair) => sum + sourceUnits(pair.original), 0);
    wordCounts.current.set(row.index, count);
    let next = 0;
    for (const value of wordCounts.current.values()) next += value;
    setWords(next);
  }, []);

  /* ---------------------------------------------------------------- */
  /* Finalising the derived EPUB                                       */
  /* ---------------------------------------------------------------- */

  const finalize = useCallback(
    async (target: TranslationJob) => {
      if (target.derivedBookId || finalized.current.has(target.id)) return;
      // Reserve the job synchronously: two done/load paths can call this in the
      // same tick and must not build two identical books.
      finalized.current.add(target.id);
      if (finalizing.current) {
        finalized.current.delete(target.id);
        return;
      }
      finalizing.current = true;

      let sourceBook = bookRef.current;
      if (!sourceBook || sourceBook.id !== target.sourceBookId) {
        sourceBook = (await getBook(target.sourceBookId).catch(() => undefined)) ?? null;
      }
      if (!sourceBook) {
        finalized.current.delete(target.id);
        finalizing.current = false;
        return;
      }
      const source = sourceBook;

      const isCurrent = jobRef.current?.id === target.id;
      if (isCurrent) {
        setBuilding(true);
        setBuildError(null);
      }

      try {
        const rows = (await loadChapters(target.id)).filter(
          (chapter) =>
            chapter.status === 'done' &&
            chapter.pairs.some((pair) => pair.translation.trim().length > 0),
        );
        if (rows.length === 0) throw new Error('no translated chapters');

        const { buildTranslatedEpub } = await import(
          '../../lib/translation/build-epub'
        );
        const built = await buildTranslatedEpub({
          source: {
            title: sampleOnly
              ? `${source.title}${t('translate.sampleSuffix')}`
              : source.title,
            author: source.author,
          },
          job: target,
          chapters: rows,
          fallbackTitle: t('translate.untitled'),
        });
        const stored = await saveTranslatedBook({
          source,
          title: built.title,
          fileBlob: built.blob,
          translation: {
            jobId: target.id,
            sourceBookId: source.id,
            sourceLang: target.sourceLang,
            targetLang: target.targetLang,
          },
        });
        const saved = await saveJob({
          ...target,
          derivedBookId: stored.id,
          updatedAt: Date.now(),
        });
        // A different book may have been opened while the build ran; never
        // clobber that studio session's job with this one.
        if (jobRef.current?.id === saved.id) {
          jobRef.current = saved;
          setJob(saved);
          setDerivedId(stored.id);
        }
        try {
          onTranslatedBook?.(stored);
        } catch {
          // The book is already saved; a broken shelf callback must not turn
          // a successful build into a build error.
        }
      } catch {
        finalized.current.delete(target.id);
        if (jobRef.current?.id === target.id) {
          setBuildError('translate.buildError');
        }
      } finally {
        finalizing.current = false;
        if (jobRef.current?.id === target.id) setBuilding(false);
      }
    },
    [onTranslatedBook, sampleOnly, t],
  );

  useEffect(() => {
    finalizeRef.current = finalize;
  }, [finalize]);

  /* ---------------------------------------------------------------- */
  /* Runner subscription                                               */
  /* ---------------------------------------------------------------- */

  useEffect(
    () =>
      subscribe((event) => {
        const current = jobRef.current;
        const isCurrent = Boolean(current && event.job.id === current.id);

        if (isCurrent) {
          jobRef.current = event.job;
          setJob(event.job);

          if (event.chapter) mergeChapter(event.chapter);
          if (event.chapterIndex !== undefined) setActiveChapter(event.chapterIndex);

          if (
            event.type === 'done' ||
            event.type === 'paused' ||
            event.type === 'cancelled' ||
            event.type === 'error'
          ) {
            setActiveChapter(null);
          }
        }

        // Finalisation is not limited to the open studio: a job resumed in the
        // background still produces its derived book and refreshes the shelf.
        if (event.type === 'done') {
          void finalizeRef.current(event.job);
        } else if (
          event.type === 'paused' &&
          sampleOnly &&
          event.job.doneChapters > 0
        ) {
          void finalizeRef.current(event.job);
        }
      }),
    [mergeChapter, sampleOnly],
  );

  /* ---------------------------------------------------------------- */
  /* Auto-resume after navigation                                      */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (autoResumeRequested) return;
    autoResumeRequested = true;

    void (async () => {
      const pending = await resumeJobs().catch(() => []);
      const interrupted = pending.filter((entry) => entry.status === 'running');
      if (interrupted.length === 0) return;

      let connection: TranslationEngineConnection;
      try {
        connection = await createTranslationConnection();
      } catch {
        // Without a provider the persisted rows must not look like they are
        // still running: pause them so the studio offers a retry.
        for (const entry of interrupted) void pauseJob(entry.id).catch(() => undefined);
        return;
      }

      for (const entry of interrupted) {
        if (!gate.allowed && entry.doneChapters >= gate.sampleChapters) {
          // A sample that had already finished its allowed chapter must not
          // resume into the rest of the book after a navigation.
          void pauseJob(entry.id).catch(() => undefined);
          continue;
        }

        const stop = sampleOnly
          ? subscribe((event) => {
              if (event.job.id !== entry.id) return;
              if (
                event.type === 'chapter' &&
                event.chapterIndex !== undefined &&
                event.chapterIndex >= gate.sampleChapters
              ) {
                void pauseJob(entry.id).catch(() => undefined);
              }
            })
          : null;

        void resumeJob(entry.id, { connection })
          .catch(() => undefined)
          .finally(() => stop?.());
      }
    })();
  }, [gate.allowed, gate.sampleChapters, sampleOnly]);

  /* ---------------------------------------------------------------- */
  /* Dialog open / close                                               */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        returnFocus.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        try {
          dialog.showModal();
        } catch {
          // A second request before the browser settled: already open.
        }
        window.setTimeout(() => titleRef.current?.focus(), 0);
      }
    } else if (dialog.open) {
      dialog.close();
      const target = returnFocus.current;
      returnFocus.current = null;
      target?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  useEffect(() => {
    if (escapeAsk) escapeButtonRef.current?.focus();
  }, [escapeAsk]);

  const close = useCallback(() => {
    // Closing before the runner starts abandons the pending Start; there is no
    // active job to keep alive and an invisible translation would be a surprise.
    if (starting && jobRef.current?.status !== 'running') {
      abandonStart.current = true;
    }
    setEscapeAsk(false);
    onClose();
  }, [onClose, starting]);

  const requestEscape = useCallback(() => {
    if (escapeAsk) {
      setEscapeAsk(false);
      window.requestAnimationFrame(() => closeButtonRef.current?.focus());
      return;
    }
    if (job?.status === 'running') {
      setEscapeAsk(true);
      return;
    }
    close();
  }, [close, escapeAsk, job?.status]);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDialogElement>) => {
    // The reader listens for arrow keys on document/window. A key aimed at the
    // studio is the studio's; never turn a page behind an open dialog.
    event.stopPropagation();

    if (event.key === 'Escape') {
      event.preventDefault();
      requestEscape();
      return;
    }
    if (event.key !== 'Tab') return;

    const dialog = dialogRef.current;
    if (!dialog) return;
    const escapeSection = escapeSectionRef.current;
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLElement>(FOCUSABLE),
    ).filter(
      (element) =>
        !escapeAsk || !escapeSection || escapeSection.contains(element),
    );
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;

    const active = document.activeElement;
    const inside =
      active instanceof HTMLElement && active !== dialog && dialog.contains(active);

    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault();
        last.focus();
      }
    } else if (!inside || active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const pauseAndClose = useCallback(async () => {
    const current = jobRef.current;
    if (current && current.status !== 'running') {
      // The style pass may still be running; there is no active job to pause.
      abandonStart.current = true;
    }
    if (current) {
      try {
        await pauseJob(current.id);
      } catch {
        // Closing is still the reader's request; the persisted row survives.
      }
    }
    setEscapeAsk(false);
    onClose();
  }, [onClose]);

  /* ---------------------------------------------------------------- */
  /* Language + style                                                  */
  /* ---------------------------------------------------------------- */

  const syncLanguages = useCallback(
    async (current: TranslationJob): Promise<TranslationJob> => {
      const source = sourceLang.trim();
      const target = targetLang.trim();
      if (!source || !target || source === target) return current;
      if (current.sourceLang === source && current.targetLang === target) return current;
      if (
        hasWork ||
        current.doneChapters > 0 ||
        current.status === 'running' ||
        current.status === 'done'
      ) {
        // Work already exists in the job's language pair; never let the
        // pickers drift from the rows that pair source and translation.
        setSourceLang(current.sourceLang);
        setTargetLang(current.targetLang);
        return current;
      }

      const next: TranslationJob = {
        ...current,
        sourceLang: source,
        targetLang: target,
        status: current.status === 'cancelled' ? current.status : 'ready',
        updatedAt: Date.now(),
      };
      delete next.styleBible;
      delete next.glossary;
      delete next.error;
      delete next.finishedAt;

      const saved = await saveJob(next);
      if (jobRef.current?.id === saved.id) {
        jobRef.current = saved;
        setJob(saved);
      }
      return saved;
    },
    [hasWork, sourceLang, targetLang],
  );

  const readStyle = useCallback(
    async (
      current: TranslationJob,
      connection: TranslationEngineConnection,
    ): Promise<TranslationJob> => {
      const sourceBook = bookRef.current;
      if (!sourceBook) return current;

      const rows = await loadChapters(current.id);
      const texts = rows.map((chapter) =>
        chapter.pairs.map((pair) => pair.original).join('\n\n'),
      );
      const result = await runStylePass(
        {
          chapters: texts,
          sourceLang: current.sourceLang,
          targetLang: current.targetLang,
          bookHash: sourceBook.hash,
        },
        { connection, job: current },
      );

      if (result.degraded) {
        setStyleDegraded(true);
        return current;
      }

      const next = applyStyleCache(current, result);
      const saved = await saveJob({ ...next, updatedAt: Date.now() });
      if (jobRef.current?.id === saved.id) {
        jobRef.current = saved;
        setJob(saved);
        setStyleDegraded(false);
      }
      return saved;
    },
    [],
  );

  const analyzeStyle = useCallback(async () => {
    const current = jobRef.current;
    if (!current || styleBusy || current.status === 'running') return;
    // The voice preview is an extra AI call and part of the full studio: a
    // sample reader has no style pass and must not spend the one daily sample.
    if (!gate.allowed || planGatePending || needsAccount || dailyExhausted) return;

    setStyleBusy(true);
    setStyleError(null);
    setStyleDegraded(false);

    try {
      const synced = await syncLanguages(current);
      const connection = await createTranslationConnection();
      await readStyle(synced, connection);
    } catch (error) {
      setStyleError(failureKey(error, 'translate.styleFailed'));
      setStyleDegraded(true);
    } finally {
      setStyleBusy(false);
    }
  }, [
    dailyExhausted,
    gate.allowed,
    needsAccount,
    planGatePending,
    readStyle,
    styleBusy,
    syncLanguages,
  ]);

  /* ---------------------------------------------------------------- */
  /* Load one studio session                                           */
  /* ---------------------------------------------------------------- */

  const loadStudio = useCallback(async () => {
    const token = ++loadToken.current;

    setLoading(true);
    setPreparing(false);
    setStarting(false);
    setPausing(false);
    setCancelling(false);
    setBuilding(false);
    setStyleBusy(false);
    setPrepareError(null);
    setRunError(null);
    setBuildError(null);
    setStyleDegraded(false);
    setStyleError(null);
    setEscapeAsk(false);
    setDerivedId(null);
    setJob(null);
    jobRef.current = null;
    setBook(null);
    bookRef.current = null;
    setChapters([]);
    setWords(0);
    setHasWork(false);
    wordCounts.current = new Map();
    setActiveChapter(null);

    if (!bookId) {
      setPrepareError('translate.bookMissing');
      setLoading(false);
      return;
    }

    try {
      const sourceBook = await getBook(bookId);
      if (token !== loadToken.current) return;
      if (!sourceBook) {
        setPrepareError('translate.bookMissing');
        return;
      }

      bookRef.current = sourceBook;
      setBook(sourceBook);

      const activeId = activeJobForBook(bookId);
      const history = await listJobs(bookId);
      if (token !== loadToken.current) return;

      let current = activeId ? history.find((entry) => entry.id === activeId) : history[0];
      if (activeId && !current) {
        current = await loadJob(activeId);
      }
      if (token !== loadToken.current) return;

      if (!current) {
        const pair = defaultPair(locale);
        current = await saveJob(createDraftJob(bookId, pair.source, pair.target));
        if (token !== loadToken.current) return;
      }

      jobRef.current = current;
      setJob(current);
      setSourceLang(current.sourceLang);
      setTargetLang(current.targetLang);

      const needsPrepare =
        current.status === 'draft' ||
        current.status === 'ready' ||
        (current.chapterCount === 0 &&
          current.status !== 'running' &&
          current.status !== 'done' &&
          current.status !== 'cancelled');

      if (needsPrepare) {
        setPreparing(true);
        try {
          const prepared = await prepareJobChapters(current, { book: sourceBook });
          if (token !== loadToken.current) return;
          const next = await saveJob({
            ...prepared,
            status: prepared.status === 'draft' ? 'ready' : prepared.status,
            updatedAt: Date.now(),
          });
          if (token !== loadToken.current) return;
          current = next;
          jobRef.current = current;
          setJob(current);
        } catch (error) {
          if (token === loadToken.current) {
            setPrepareError(failureKey(error, 'translate.prepareFailed'));
          }
          return;
        } finally {
          if (token === loadToken.current) setPreparing(false);
        }
      }

      const rows = await loadChapters(current.id);
      if (token !== loadToken.current) return;
      applyRows(rows);

      // A run can finish between the history read and the chapter load; the
      // last persisted row is the honest state and may already say `done`.
      const latest = await loadJob(current.id);
      if (token !== loadToken.current) return;
      if (latest && (!jobRef.current || latest.updatedAt >= jobRef.current.updatedAt)) {
        current = latest;
        jobRef.current = current;
        setJob(current);
      }

      if (current.derivedBookId) {
        const stored = await getBook(current.derivedBookId);
        if (token !== loadToken.current) return;
        setDerivedId(stored?.id ?? null);
      }

      if (
        !current.derivedBookId &&
        (current.status === 'done' ||
          (sampleOnly && current.status === 'paused' && current.doneChapters > 0))
      ) {
        void finalizeRef.current(current);
      }
    } catch (error) {
      if (token === loadToken.current) {
        setPrepareError(failureKey(error, 'translate.errorStorage'));
      }
    } finally {
      if (token === loadToken.current) {
        setLoading(false);
        setPreparing(false);
      }
    }
  }, [applyRows, bookId, locale, sampleOnly]);

  useEffect(() => {
    if (!open) return;
    void loadStudio();
  }, [bookId, loadStudio, open]);

  /* ---------------------------------------------------------------- */
  /* Start / pause / cancel                                            */
  /* ---------------------------------------------------------------- */

  const runTranslation = useCallback(
    async (target: TranslationJob) => {
      if (starting) return;
      if (!gate.allowed && gate.sampleChapters <= 0) return;
      if (planGatePending || needsAccount || dailyExhausted) return;

      setStarting(true);
      setRunError(null);
      setBuildError(null);
      setStyleError(null);
      setStyleDegraded(false);
      abandonStart.current = false;

      try {
        let current = await syncLanguages(target);

        let connection: TranslationEngineConnection;
        try {
          connection = await createTranslationConnection();
        } catch (error) {
          setRunError(failureKey(error, 'translate.errorConfig'));
          return;
        }

        // The style pass runs once per language pair for a full studio job. A
        // free sample skips it: the preview is part of Pro and its extra AI
        // request would spend the one daily sample before the chapter starts.
        // A failure degrades to an empty bible and never blocks the translation.
        if (gate.allowed && (!current.styleBible || !pairMatchesJob)) {
          try {
            current = await readStyle(current, connection);
          } catch {
            setStyleDegraded(true);
          }
        }

        if (abandonStart.current) {
          abandonStart.current = false;
          return;
        }

        const stop =
          sampleOnly && gate.sampleChapters > 0
            ? subscribe((event) => {
                if (event.job.id !== current.id) return;
                if (
                  event.type === 'chapter' &&
                  event.chapterIndex !== undefined &&
                  event.chapterIndex >= gate.sampleChapters
                ) {
                  void pauseJob(current.id).catch(() => undefined);
                }
              })
            : null;

        let final: TranslationJob;
        try {
          final = await startJob(current.id, { connection });
        } finally {
          stop?.();
        }

        if (
          final.status === 'done' ||
          (sampleOnly && final.doneChapters > 0)
        ) {
          await finalizeRef.current(final);
        }
      } catch (error) {
        setRunError(failureKey(error, 'translate.errorUnexpected'));
      } finally {
        setStarting(false);
      }
    },
    [
      dailyExhausted,
      gate.allowed,
      gate.sampleChapters,
      needsAccount,
      pairMatchesJob,
      planGatePending,
      readStyle,
      sampleOnly,
      starting,
      syncLanguages,
    ],
  );

  const handleStart = useCallback(() => {
    const current = jobRef.current;
    if (!current) return;
    void runTranslation(current);
  }, [runTranslation]);

  const handleStartOver = useCallback(async () => {
    const sourceBook = bookRef.current;
    if (!sourceBook || starting) return;

    setStarting(true);
    setPreparing(true);
    setRunError(null);
    setBuildError(null);
    setPrepareError(null);
    setDerivedId(null);
    setActiveChapter(null);
    setStyleDegraded(false);
    setStyleError(null);
    jobRef.current = null;
    setJob(null);
    setChapters([]);
    setWords(0);
    setHasWork(false);
    wordCounts.current = new Map();

    try {
      let current = await saveJob(
        createDraftJob(bookId, sourceLang.trim(), targetLang.trim()),
      );
      current = await prepareJobChapters(current, { book: sourceBook });
      current = await saveJob({
        ...current,
        status: current.status === 'draft' ? 'ready' : current.status,
        updatedAt: Date.now(),
      });
      jobRef.current = current;
      setJob(current);
      applyRows(await loadChapters(current.id));
    } catch (error) {
      setPrepareError(failureKey(error, 'translate.prepareFailed'));
    } finally {
      setPreparing(false);
      setStarting(false);
    }
  }, [applyRows, bookId, sourceLang, starting, targetLang]);

  const handlePause = useCallback(async () => {
    const current = jobRef.current;
    if (!current || pausing) return;
    setPausing(true);
    try {
      const saved = await pauseJob(current.id);
      if (saved) {
        jobRef.current = saved;
        setJob(saved);
      }
    } catch {
      setRunError('translate.errorUnexpected');
    } finally {
      setPausing(false);
    }
  }, [pausing]);

  const handleCancel = useCallback(async () => {
    const current = jobRef.current;
    if (!current || cancelling) return;
    setCancelling(true);
    try {
      const saved = await cancelJob(current.id);
      if (saved) {
        jobRef.current = saved;
        setJob(saved);
      }
    } catch {
      setRunError('translate.errorUnexpected');
    } finally {
      setCancelling(false);
    }
  }, [cancelling]);

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  const statusKey = STATUS_KEYS[job?.status ?? 'draft'];
  const progressStatusKey: MessageKey =
    paused && job?.error ? 'translate.statusError' : statusKey;
  const openHref = derivedId ? readUrl(derivedId) : null;
  const showProgress = job !== null && job.chapterCount > 0;
  const chapterList = chapters.length > 0 ? chapters : [];

  const glossaryPreview =
    glossary.length > 0 ? (
      <div className="tx-style__block">
        <p className="tx-label">{t('translate.glossary')}</p>
        <ul className="tx-glossary">
          {glossary.slice(0, 8).map((entry) => (
            <li key={`${entry.source}|${entry.target}`}>
              <span>{entry.source}</span>
              <span aria-hidden="true">→</span>
              <strong>{entry.target}</strong>
            </li>
          ))}
        </ul>
        {glossary.length > 8 ? (
          <p className="tx-note">
            {t('translate.glossaryMore', { count: glossary.length - 8 })}
          </p>
        ) : null}
      </div>
    ) : null;

  return (
    <dialog
      ref={dialogRef}
      className="tx-studio"
      aria-labelledby={titleId}
      aria-describedby={subtitleId}
      aria-modal="true"
      aria-busy={loading || preparing || building}
      data-translate-gate={gate.source}
      data-translate-sample={sampleOnly ? 'true' : 'false'}
      onCancel={(event) => {
        event.preventDefault();
        requestEscape();
      }}
      onClose={() => {
        // A browser-initiated close (for example an uncaught Escape) must not
        // leave the parent believing the studio is still open.
        if (open) close();
      }}
      onKeyDown={handleKeyDown}
      onDragEnter={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        // A scrollbar click also targets the dialog; only a click outside its
        // box is a backdrop click.
        const rect = event.currentTarget.getBoundingClientRect();
        const inside =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;
        if (!inside) close();
      }}
    >
      <div className="tx-shell">
        <header className="tx-head">
          <div className="tx-heading">
            <p className="tx-kicker">{t('translate.title')}</p>
            <h2 className="tx-title" id={titleId} ref={titleRef} tabIndex={-1}>
              {book?.title || t('translate.title')}
            </h2>
            <p className="tx-sub" id={subtitleId}>
              {t('translate.subtitle')}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="tx-close"
            aria-label={t('translate.close')}
            title={t('translate.closeHint')}
            onClick={close}
          >
            <span aria-hidden="true">×</span>
          </button>
        </header>

        <div className="tx-body">
          {loading || (preparing && !job?.chapterCount) ? (
            <section className="tx-loading" role="status">
              <p className="tx-loading__title">{t('translate.preparingTitle')}</p>
              <p className="tx-hint">{t('translate.preparingBody')}</p>
            </section>
          ) : prepareError ? (
            <section className="tx-card" role="alert">
              <p className="tx-error">{t(prepareError)}</p>
              <div className="tx-actions">
                <button type="button" className="tx-btn" onClick={() => void loadStudio()}>
                  {t('translate.retryPrepare')}
                </button>
              </div>
            </section>
          ) : job ? (
            <>
              {completed ? (
                <section className="tx-card tx-review">
                  <p className="tx-kicker">
                    {sampleOnly ? t('translate.gateSampleLabel') : t('translate.statusDone')}
                  </p>
                  <h3 className="tx-card__title">
                    {sampleOnly
                      ? t('translate.sampleDoneTitle')
                      : t('translate.doneTitle')}
                  </h3>
                  <p className="tx-hint">
                    {sampleOnly ? t('translate.sampleDoneBody') : t('translate.doneBody')}
                  </p>

                  {sampleOnly ? (
                    <>
                      <p className="tx-gate tx-gate--sample">
                        {t('translate.gateUpgrade')}
                      </p>
                      <a
                        className="tx-btn"
                        href="/library?upgrade=llama"
                        data-upgrade="llama"
                      >
                        {t('translate.gateUpgradeCta')}
                      </a>
                    </>
                  ) : null}

                  {building ? <p className="tx-note">{t('translate.building')}</p> : null}
                  {buildError ? (
                    <p className="tx-error" role="alert">
                      {t(buildError)}
                    </p>
                  ) : null}

                  <div className="tx-actions">
                    {openHref ? (
                      <a className="tx-btn tx-btn--primary" href={openHref}>
                        {t('translate.openBook')}
                      </a>
                    ) : !building && !job.derivedBookId ? (
                      <button
                        type="button"
                        className="tx-btn tx-btn--primary"
                        onClick={() => {
                          if (job) void finalizeRef.current(job);
                        }}
                      >
                        {buildError ? t('translate.buildRetry') : t('translate.buildBook')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="tx-btn"
                      onClick={() => void handleStartOver()}
                      disabled={starting || preparing}
                    >
                      {t('translate.startOver')}
                    </button>
                  </div>
                </section>
              ) : cancelled ? (
                <section className="tx-card">
                  <h3 className="tx-card__title">{t('translate.statusCancelled')}</h3>
                  <p className="tx-hint">{t('translate.cancelledBody')}</p>
                  <div className="tx-actions">
                    <button
                      type="button"
                      className="tx-btn tx-btn--primary"
                      onClick={() => void handleStartOver()}
                      disabled={starting || preparing}
                    >
                      {t('translate.startOver')}
                    </button>
                  </div>
                </section>
              ) : (
                <>
                  <section className="tx-card">
                    <div className="tx-langs">
                      <label className="tx-field">
                        <span className="tx-label">{t('translate.sourceLanguage')}</span>
                        <select
                          className="tx-select"
                          value={sourceLang}
                          onChange={(event) => {
                            setSourceLang(event.target.value);
                            setStyleDegraded(false);
                            setStyleError(null);
                          }}
                          disabled={pickersLocked}
                        >
                          {languages.map((language) => (
                            <option key={language.code} value={language.code}>
                              {language.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="tx-field">
                        <span className="tx-label">{t('translate.targetLanguage')}</span>
                        <select
                          className="tx-select"
                          value={targetLang}
                          onChange={(event) => {
                            setTargetLang(event.target.value);
                            setStyleDegraded(false);
                            setStyleError(null);
                          }}
                          disabled={pickersLocked}
                        >
                          {languages.map((language) => (
                            <option key={language.code} value={language.code}>
                              {language.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {sameLanguage ? (
                      <p className="tx-warn" role="alert">
                        {t('translate.sameLanguage')}
                      </p>
                    ) : null}

                    {book?.kind === 'pdf' ? (
                      <p className="tx-note">{t('translate.pdfNote')}</p>
                    ) : null}

                    <dl className="tx-stats">
                      <div className="tx-stat">
                        <dt>{t('translate.chapterCountLabel')}</dt>
                        <dd>{numberFormat.format(job.chapterCount)}</dd>
                      </div>
                      <div className="tx-stat">
                        <dt>{t('translate.wordCountLabel')}</dt>
                        <dd>{numberFormat.format(words)}</dd>
                      </div>
                      <div className="tx-stat">
                        <dt>{t('translate.estimatedCost')}</dt>
                        <dd>{currencyFormat.format(estimate.usd)}</dd>
                      </div>
                      <div className="tx-stat">
                        <dt>{t('translate.estimatedTime')}</dt>
                        <dd>
                          {minutes > 0
                            ? t('translate.timeEstimate', { minutes })
                            : '—'}
                        </dd>
                      </div>
                    </dl>

                    <p className="tx-note">{t('translate.costNote')}</p>

                    {hosted && open ? (
                      <UsageMeter kind="translate" variant="ask" />
                    ) : null}

                    {!budget.allowed ? (
                      <p className="tx-warn" role="alert">
                        {t('translate.costOverCap', {
                          limit: currencyFormat.format(budget.maxUsd),
                        })}
                      </p>
                    ) : null}

                    <section className="tx-style" aria-labelledby={`${baseId}-style`}>
                      <h3 className="tx-card__title" id={`${baseId}-style`}>
                        {t('translate.styleTitle')}
                      </h3>
                      <p className="tx-hint">
                        {planGatePending
                          ? t('plans.loading')
                          : sampleOnly
                            ? t('plans.stylePro')
                            : t('translate.styleHint')}
                      </p>

                      {sampleOnly ? null : (
                        <>
                          {bible ? (
                        <div className="tx-style__preview">
                          <dl className="tx-style__dl">
                            {bible.tone ? (
                              <div>
                                <dt>{t('translate.tone')}</dt>
                                <dd>{bible.tone}</dd>
                              </div>
                            ) : null}
                            {bible.register ? (
                              <div>
                                <dt>{t('translate.register')}</dt>
                                <dd>{bible.register}</dd>
                              </div>
                            ) : null}
                            {bible.sentenceLength ? (
                              <div>
                                <dt>{t('translate.sentenceLength')}</dt>
                                <dd>{bible.sentenceLength}</dd>
                              </div>
                            ) : null}
                            {bible.regionalVariant ? (
                              <div>
                                <dt>{t('translate.regionalVariant')}</dt>
                                <dd>{bible.regionalVariant}</dd>
                              </div>
                            ) : null}
                          </dl>

                          {bible.catchphrases.length > 0 ? (
                            <div className="tx-style__block">
                              <p className="tx-label">{t('translate.catchphrases')}</p>
                              <ul className="tx-chips">
                                {bible.catchphrases.map((phrase, index) => (
                                  <li key={`${phrase}-${index}`} className="tx-chip">
                                    {phrase}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}

                          {glossaryPreview}
                        </div>
                      ) : (
                        <>
                          {glossaryPreview}
                          <div className="tx-actions">
                            <button
                              type="button"
                              className="tx-btn"
                              onClick={() => void analyzeStyle()}
                              disabled={
                                styleBusy ||
                                starting ||
                                running ||
                                sameLanguage ||
                                planGatePending ||
                                needsAccount ||
                                dailyExhausted ||
                                !gate.allowed
                              }
                            >
                              {styleBusy
                                ? t('translate.styleAnalyzing')
                                : t('translate.styleAnalyze')}
                            </button>
                          </div>
                        </>
                      )}

                      {styleDegraded && !bible ? (
                        <p className="tx-note" role="status">
                          {styleError ? t(styleError) : t('translate.styleDegraded')}
                        </p>
                      ) : null}
                        </>
                      )}
                    </section>

                    <section className="tx-legal">
                      <h3 className="tx-legal__title">{t('translate.legalTitle')}</h3>
                      <ul>
                        <li>{t('translate.legalPersonal')}</li>
                        <li>{t('translate.legalNoDistribution')}</li>
                        <li>{t('translate.legalNoCatalog')}</li>
                      </ul>
                    </section>

                    {planGatePending ? (
                      <p className="tx-gate tx-gate--dev" role="status">
                        {t('plans.loading')}
                      </p>
                    ) : sampleOnly ? (
                      <section
                        className="tx-gate tx-gate--sample"
                        data-translate-sample-gate="true"
                      >
                        <p className="tx-badge">{t('translate.gateSampleLabel')}</p>
                        <p>{t('translate.gateSample')}</p>
                        {hosted ? <p>{t('plans.samplePerDay')}</p> : null}
                        <a
                          className="tx-btn"
                          href="/library?upgrade=llama"
                          data-upgrade="llama"
                        >
                          {t('translate.gateUpgradeCta')}
                        </a>
                      </section>
                    ) : gate.source === 'dev' ? (
                      <p className="tx-gate tx-gate--dev">{t('translate.gateDev')}</p>
                    ) : gate.source === 'plan' ? (
                      <p className="tx-gate tx-gate--dev" role="status">
                        {t('plans.proStudio')}
                      </p>
                    ) : null}

                    {needsAccount ? (
                      <p className="tx-note" data-translate-signin="true">
                        {t('plans.translateSignIn')}
                      </p>
                    ) : null}

                    {dailyExhausted ? (
                      <p
                        className="tx-note"
                        role="status"
                        data-translate-daily-limit="true"
                      >
                        {t('plans.dailyLimitReached')}
                      </p>
                    ) : null}

                    {runError ? (
                      <p className="tx-error" role="alert">
                        {t(runError)}
                      </p>
                    ) : null}

                    <div className="tx-actions tx-actions--start">
                      {running ? (
                        <>
                          <button
                            type="button"
                            className="tx-btn"
                            onClick={() => void handlePause()}
                            disabled={pausing}
                          >
                            {pausing ? t('translate.pausing') : t('translate.pause')}
                          </button>
                          <button
                            type="button"
                            className="tx-btn tx-btn--quiet"
                            onClick={() => void handleCancel()}
                            disabled={cancelling}
                          >
                            {cancelling ? t('translate.cancelling') : t('translate.cancel')}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="tx-btn tx-btn--primary"
                            onClick={handleStart}
                            disabled={startDisabled}
                          >
                            {starting
                              ? t('translate.starting')
                              : retrying
                                ? t('translate.retry')
                                : paused
                                  ? t('translate.resume')
                                  : sampleOnly
                                    ? t('translate.startSample')
                                    : t('translate.start')}
                          </button>

                          {paused || errored ? (
                            <button
                              type="button"
                              className="tx-btn tx-btn--quiet"
                              onClick={() => void handleCancel()}
                              disabled={cancelling}
                            >
                              {cancelling
                                ? t('translate.cancelling')
                                : t('translate.cancel')}
                            </button>
                          ) : null}
                        </>
                      )}
                    </div>

                    {paused || errored ? (
                      <p className="tx-note">
                        {job.error ? t('translate.errorStopped') : t('translate.pausedHint')}
                      </p>
                    ) : running ? (
                      <p className="tx-note">{t('translate.cancelHint')}</p>
                    ) : null}
                  </section>

                  {showProgress ? (
                    <section className="tx-progress-card">
                      <div className="tx-progress-head">
                        <h3 className="tx-card__title">{t(progressStatusKey)}</h3>
                        <span className="tx-progress-count" aria-live="polite">
                          {t('translate.progressOf', { done, total })}
                        </span>
                      </div>

                      <div
                        className="tx-progress"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                        aria-label={t('translate.progress')}
                      >
                        <span
                          className="tx-progress__fill"
                          style={{ width: `${percent}%` }}
                        />
                      </div>

                      {job.error && (paused || errored) ? (
                        <div className="tx-warn" role="alert">
                          {t('translate.errorStopped')}
                          {import.meta.env.DEV ? (
                            <details className="tx-detail">
                              <summary>{t('translate.errorDetails')}</summary>
                              <p>{job.error}</p>
                            </details>
                          ) : null}
                        </div>
                      ) : null}

                      {chapterList.length > 0 ? (
                        <ol className="tx-chapters" aria-label={t('translate.chaptersLabel')}>
                          {chapterList.map((chapter) => {
                            const isActive =
                              running && activeChapter === chapter.index;
                            const stateKey =
                              chapter.status === 'done'
                                ? 'translate.chapterDone'
                                : chapter.status === 'error'
                                  ? 'translate.chapterError'
                                  : isActive
                                    ? 'translate.chapterRunning'
                                    : 'translate.chapterWaiting';
                            const state =
                              chapter.status === 'done'
                                ? 'done'
                                : chapter.status === 'error'
                                  ? 'error'
                                  : isActive
                                    ? 'active'
                                    : 'waiting';

                            return (
                              <li
                                key={chapter.index}
                                className="tx-chapter"
                                data-state={state}
                                data-active={isActive ? 'true' : undefined}
                              >
                                <span className="tx-chapter__index" aria-hidden="true">
                                  {chapter.index + 1}
                                </span>
                                <span className="tx-chapter__label">
                                  {chapter.label ||
                                    t('translate.chapterFallback', {
                                      number: chapter.index + 1,
                                    })}
                                </span>
                                <span className="tx-chapter__state">
                                  {t(stateKey)}
                                </span>
                              </li>
                            );
                          })}
                        </ol>
                      ) : null}
                    </section>
                  ) : null}

                  {building ? (
                    <p className="tx-note" role="status">
                      {t('translate.building')}
                    </p>
                  ) : null}
                  {buildError ? (
                    <p className="tx-error" role="alert">
                      {t(buildError)}
                    </p>
                  ) : null}
                </>
              )}
            </>
          ) : null}
        </div>

        {escapeAsk ? (
          <section
            ref={escapeSectionRef}
            className="tx-escape"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={escapeTitleId}
          >
            <h3 className="tx-card__title" id={escapeTitleId}>
              {t('translate.escapeTitle')}
            </h3>
            <p className="tx-hint">{t('translate.escapeBody')}</p>
            <div className="tx-actions tx-actions--stack">
              <button
                ref={escapeButtonRef}
                type="button"
                className="tx-btn tx-btn--primary"
                onClick={() => void pauseAndClose()}
              >
                {t('translate.escapePause')}
              </button>
              <button
                type="button"
                className="tx-btn"
                onClick={() => {
                  setEscapeAsk(false);
                  window.requestAnimationFrame(() => closeButtonRef.current?.focus());
                }}
              >
                {t('translate.escapeKeep')}
              </button>
              <button
                type="button"
                className="tx-btn tx-btn--quiet"
                onClick={close}
              >
                {t('translate.escapeClose')}
              </button>
            </div>
          </section>
        ) : null}
      </div>
    </dialog>
  );
}

/**
 * The island wrapper. Entitlement is scoped to the studio's React root because
 * the shelf and reader are separate islands from the header's provider. The
 * provider renders its children immediately, so the dialog never waits on the
 * RPC; only the gate's start button does.
 */
export default function TranslationStudio(props: TranslationStudioProps) {
  return (
    <EntitlementProvider>
      <TranslationStudioDialog {...props} />
    </EntitlementProvider>
  );
}
