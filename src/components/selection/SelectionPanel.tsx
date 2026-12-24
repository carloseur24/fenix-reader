/**
 * The selection action panel.
 *
 * One island listens to `rr:selection` (the same event EPUB and PDF dispatch),
 * keeps the quote in the Phase 1 transient store, and floats a compact toolbar
 * over the reading stage. It is deliberately not a modal: the reader can keep
 * reading around it, and every action is a plain button.
 *
 * Actions own their side effects:
 *  - Note hands the quote to Notes through the rail focus store.
 *  - Bookmark writes through the artifact store, honouring the PDF page guard.
 *  - Ask hands the quote to Ask; the chip and composer live in AskPanel.
 *  - Translate/Define run one fast model call and render the answer in the
 *    result slot: translation/meaning, examples, register note, Copy, Save as
 *    note and Open in Ask. They are never Pro-gated: every plan shares the
 *    quick daily allowance, and the gateway is the only place that spends it.
 *    A hosted 429 is that daily quota, not a transient failure: the result
 *    keeps the meter sentence and drops Retry instead of looping.
 *    The call is owned by this card and aborted when the reader selects again,
 *    dismisses the panel or hands the quote to the rail.
 *  - Copy uses the clipboard with a silent `execCommand` fallback.
 *
 * Placement is measured, not guessed: the card sits at the bottom centre of the
 * reading stage, but moves above (or to the top of) the selection when the
 * default spot would cover the words. Nothing here adds page scroll.
 */
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { PDF_HIGHLIGHT_COLORS } from '../../lib/contracts';
import type { PdfHighlightColor, PdfHighlightRect, SelectionQuote } from '../../lib/contracts';
import {
  deleteHighlight,
  errorMessage,
  excerptFromText,
  isEpubCfi,
  listHighlights,
  makeBookmark,
  makeNote,
  normalizeHighlightDraft,
  onReaderSelection,
  pageNumber,
  percentNumber,
  resolveChapterLabel,
  saveBookmark,
  saveHighlight,
  saveNote,
} from '../../lib/artifacts';
import { getAiConfig } from '../../lib/ai';
import { isByokError } from '../../lib/byok/errors';
import { get } from '../../lib/db';
import { highlightColorToken } from '../../lib/pdf/highlights';
import { runQuickAction, type QuickKind, type QuickResult } from '../../lib/quick';
import {
  captureVocabulary,
  loadVocabularySettings,
  onVocabularySettingsChanged,
  removeVocabularyCapture,
  type VocabularySettings,
} from '../../lib/vocabulary';
import UsageMeter from '../auth/UsageMeter';
import { announceArtifactsChanged } from '../chat/bridge/events';
import {
  clearActiveSelection,
  getActiveSelection,
  normalizeContext,
  selectionKey,
  setActiveSelection,
  toSelectionQuote,
  type ActiveSelection,
} from '../../lib/selection';
import { getStoredKeyStatus } from '../../lib/byok/keys';
import { loadPrefs, modelFor } from '../../lib/byok/prefs';
import { requireProvider } from '../../lib/byok/providers';
import { getRailState, setRailFocus, subscribeRail } from '../chrome/rail-store';
import { useT, type MessageKey, type Vars } from '../../i18n';
import './selection.css';

type ProviderState = 'unknown' | 'ready' | 'unavailable';
type QuickStatus = 'loading' | 'ready' | 'error' | 'setup';
type QuickLang = 'en' | 'es';
type Translate = (key: MessageKey, vars?: Vars) => string;

interface Feedback {
  tone: 'info' | 'error';
  message: string;
}

/**
 * One vocabulary capture attached to the current result card. `saved` means
 * this call created the note; `existing` means the word was already there and
 * was touched. `error` keeps the answer on screen and makes the action a retry.
 */
interface VocabularyCardState {
  status: 'idle' | 'saving' | 'saved' | 'existing' | 'error';
  noteId?: string;
  error?: string;
}

/**
 * One result slot. `targetLang` is part of the card, not the panel, so the
 * ES/EN toggle can re-run the same quote without touching the reader.
 */
interface QuickCard {
  kind: QuickKind;
  status: QuickStatus;
  result: QuickResult | null;
  /** Raw model deltas for the loading line, capped below. */
  draft: string;
  error: string | null;
  /** Machine-readable failure for test hooks; the sentence is `error`. */
  errorKind?: string;
  errorStatus?: number;
  targetLang: QuickLang;
  saved: boolean;
  /** Auto capture or the explicit Save to vocabulary action. */
  vocab: VocabularyCardState;
}

/** The loading line stops growing long before it can dominate the panel. */
const QUICK_DRAFT_LIMIT = 1_200;

/** Matches the CSS breakpoint; the sheet is the only state that traps focus. */
const SHEET_QUERY = '(max-width: 719px)';

/** Desktop default: clear the music bar that lives in the reading stage. */
const BAR_BOTTOM_OFFSET = 84;

const PAGE_TURN_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);

/** The subset the reader turns pages with; Space is left to button activation. */
const READER_TURN_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
]);

const ARROW_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End']);

/** How long the saved-highlight confirmation offers Undo. */
const HIGHLIGHT_TOAST_MS = 7_000;

/** How long the vocabulary confirmation offers Undo. */
const VOCAB_TOAST_MS = 7_000;

/**
 * Store-normalized rects are rounded, so exact equality matches `saveHighlight`
 * dedupe without re-deriving the geometry here.
 */
function sameHighlightRects(
  a: readonly PdfHighlightRect[],
  b: readonly PdfHighlightRect[],
): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (!left || !right) return false;
    if (
      left.x !== right.x ||
      left.y !== right.y ||
      left.w !== right.w ||
      left.h !== right.h
    ) {
      return false;
    }
  }
  return true;
}

function highlightIssueMessage(
  issue: ActiveSelection['highlightIssue'],
  page: number | null,
  hasRects: boolean,
  t: Translate,
): string {
  if (issue === 'cross-page') return t('selection.highlightCrossPage');
  if (issue === 'no-text-layer') return t('selection.highlightNoTextLayer');
  if (page === null) return t('selection.highlightPageLoading');
  return hasRects ? '' : t('selection.highlightUnavailable');
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

/**
 * A bookmark needs a single CFI to jump to. A selection is a range; keep its
 * start so `rendition.display()` can resolve it (epub.js parses one CFI, not a
 * range). Notes still store the full range from the quote.
 */
function pointCfi(cfi: string): string {
  const trimmed = cfi.trim();
  if (!trimmed.startsWith('epubcfi(') || !trimmed.endsWith(')')) return trimmed;
  const inner = trimmed.slice('epubcfi('.length, -1);
  const comma = inner.indexOf(',');
  if (comma < 0) return trimmed;
  const start = inner.slice(0, comma).trim();
  return start ? `epubcfi(${start})` : trimmed;
}

/**
 * One BYOK readiness check, without decrypting the key: decrypting is the
 * runner's job and a corrupt key must still fail loudly there. Here we only
 * need to know whether a setup sentence is more honest than a dead button.
 */
async function providerIsReady(): Promise<boolean> {
  // Hosted mode owns the key and model on the server; there is nothing the
  // reader must configure before Translate or Define can run.
  if (getAiConfig().mode === 'hosted') return true;
  try {
    const prefs = await loadPrefs();
    const provider = requireProvider(prefs.provider);
    if (!modelFor(prefs, provider.id).trim()) return false;
    if (provider.keyOptional) return true;
    return Boolean(await getStoredKeyStatus(provider.id));
  } catch {
    return false;
  }
}

/**
 * Clipboard first, then a hidden textarea. Both failures are silent: the
 * selected words are still on screen and the reader can copy them by hand.
 * The textarea is fixed and 1 px so it cannot add a scrollbar.
 */
async function copyText(text: string): Promise<boolean> {
  if (!text) return false;

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission denied or an insecure context: try the legacy path.
  }

  if (typeof document === 'undefined') return false;

  let area: HTMLTextAreaElement | null = null;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  try {
    area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.setAttribute('aria-hidden', 'true');
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.width = '1px';
    area.style.height = '1px';
    area.style.padding = '0';
    area.style.border = '0';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.focus({ preventScroll: true });
    area.select();
    area.setSelectionRange(0, area.value.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    if (area && document.activeElement === area) {
      active?.focus({ preventScroll: true });
    }
    area?.remove();
  }
}

/* ------------------------------------------------------------------ */
/* Fast answer formatting                                              */
/* ------------------------------------------------------------------ */

/** The line the reader came for: translation for translate, meaning for define. */
function quickPrimary(result: QuickResult): string {
  return result.kind === 'translate'
    ? (result.translation || result.meaning || '').trim()
    : (result.meaning || result.translation || '').trim();
}

/** The other field, when the model supplied a useful second reading. */
function quickSecondary(result: QuickResult): string {
  const primary = quickPrimary(result);
  const other = (result.kind === 'translate' ? result.meaning : result.translation) ?? '';
  return other.trim() && other.trim() !== primary ? other.trim() : '';
}

/** A short, locale-neutral duration for the result meta row. */
function formatLatency(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  return `${(ms / 1_000).toFixed(1)} s`;
}

/** Plain text for Copy and for the note body; no Markdown required. */
function quickPlainText(result: QuickResult, t: Translate): string {
  const blocks: string[] = [];
  const primary = quickPrimary(result);
  if (primary) blocks.push(primary);

  const secondary = quickSecondary(result);
  if (secondary) {
    blocks.push(
      `${result.kind === 'translate' ? t('selection.defineResult') : t('selection.translateResult')}: ${secondary}`,
    );
  }

  if (result.examples.length > 0) {
    blocks.push(
      [
        t('selection.examples'),
        ...result.examples
          .slice(0, 4)
          .map((example) => `- ${example.source} — ${example.target}`),
      ].join('\n'),
    );
  }

  if (result.registerNote?.trim()) {
    blocks.push(`${t('selection.registerNote')}: ${result.registerNote.trim()}`);
  }

  if (result.uncertain) blocks.push(t('selection.uncertain'));

  return blocks.join('\n\n');
}

function NoteIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M6 3h9l4 4v14H6z" strokeLinejoin="round" />
      <path d="M15 3v5h4M9 13h7M9 17h5" strokeLinecap="round" />
    </svg>
  );
}

function BookmarkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M7 3h10v18l-5-4-5 4z" strokeLinejoin="round" />
    </svg>
  );
}

function AskIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M4 5h16v11H9l-5 4z" strokeLinejoin="round" />
      <path d="M8 9h8M8 12h5" strokeLinecap="round" />
    </svg>
  );
}

function TranslateIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M4 5h9M8.5 5v2M11 5c0 4-3 7-7 8" strokeLinecap="round" />
      <path d="M6 10c1.4 2.4 3.4 4 6 5" strokeLinecap="round" />
      <path d="M13 19l3.5-8 3.5 8M14.5 16h4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DefineIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v18H6.5A2.5 2.5 0 0 1 4 18.5z" strokeLinejoin="round" />
      <path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H19M8 7h7" strokeLinecap="round" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <rect x="9" y="9" width="11" height="12" rx="1" />
      <path d="M15 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h4" strokeLinejoin="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
    </svg>
  );
}

function HighlightIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M4 20h6l9.5-9.5-6-6L4 14z" strokeLinejoin="round" />
      <path d="M13.5 4.5l6 6M4 20l1.5-6" strokeLinecap="round" />
    </svg>
  );
}

export default function SelectionPanel() {
  const { t, locale } = useT();
  const ai = getAiConfig();
  const hosted = ai.mode === 'hosted';
  const resultId = useId();
  const highlightHintId = useId();

  const [active, setActive] = useState<ActiveSelection | null>(() => getActiveSelection());
  const [isSheet, setIsSheet] = useState(false);
  const [providerState, setProviderState] = useState<ProviderState>('unknown');
  const [quick, setQuick] = useState<QuickCard | null>(null);
  const [targetLang, setTargetLang] = useState<QuickLang>(locale);
  const [resultCopied, setResultCopied] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [bookmarking, setBookmarking] = useState(false);
  const [highlightColor, setHighlightColor] = useState<PdfHighlightColor>('accent');
  const [savingHighlight, setSavingHighlight] = useState(false);
  const [highlightToast, setHighlightToast] = useState<{
    id: string;
    bookId: string;
    /** False when the identical highlight already existed: no destructive Undo. */
    canUndo: boolean;
  } | null>(null);
  const [vocabToast, setVocabToast] = useState<{
    id: string;
    bookId: string;
    canUndo: boolean;
  } | null>(null);
  /** null until the stored setting has been read; auto capture waits for it. */
  const [vocabAutoCapture, setVocabAutoCapture] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [placement, setPlacement] = useState<'bottom' | 'above' | 'top'>('bottom');
  const [aboveBottom, setAboveBottom] = useState<number | null>(null);
  const [anchors, setAnchors] = useState<{ left: number; width: number } | null>(null);

  const panelRef = useRef<HTMLElement | null>(null);
  const activeRef = useRef<ActiveSelection | null>(active);
  const quickRef = useRef<QuickCard | null>(quick);
  quickRef.current = quick;
  const isSheetRef = useRef(false);
  isSheetRef.current = isSheet;
  const tRef = useRef(t);
  tRef.current = t;
  const localeRef = useRef<QuickLang>(locale);
  localeRef.current = locale;
  const closeTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const highlightToastRef = useRef<{
    id: string;
    bookId: string;
    canUndo: boolean;
  } | null>(null);
  highlightToastRef.current = highlightToast;
  const vocabToastTimerRef = useRef<number | null>(null);
  const vocabToastRef = useRef<{
    id: string;
    bookId: string;
    canUndo: boolean;
  } | null>(null);
  vocabToastRef.current = vocabToast;
  const vocabularySettingsPromiseRef = useRef<Promise<VocabularySettings> | null>(null);
  /** Written by the load/toggle callbacks; read by a result that lands later. */
  const autoCaptureRef = useRef<boolean | null>(null);
  /** One in-flight capture per result; a double click cannot start two. */
  const vocabCaptureRef = useRef<QuickResult | null>(null);
  const saveTokenRef = useRef(0);
  const bookmarkingRef = useRef(false);
  const savingNoteRef = useRef(false);
  const savingHighlightRef = useRef(false);
  const quickAbortRef = useRef<AbortController | null>(null);
  const quickTokenRef = useRef(0);

  const activeKey = active ? selectionKey(active.quote) : null;
  const resultKind = quick?.kind ?? null;
  const quickStatus = quick?.status ?? null;

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current === null) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current === null) return;
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = null;
  }, []);

  const clearVocabToastTimer = useCallback(() => {
    if (vocabToastTimerRef.current === null) return;
    window.clearTimeout(vocabToastTimerRef.current);
    vocabToastTimerRef.current = null;
  }, []);

  /** One short confirmation after the panel closes; Undo only for a new row. */
  const showHighlightToast = useCallback(
    (toast: { id: string; bookId: string; canUndo: boolean }) => {
      clearToastTimer();
      // Only one confirmation is on screen at a time.
      clearVocabToastTimer();
      setVocabToast(null);
      setHighlightToast(toast);
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setHighlightToast(null);
      }, HIGHLIGHT_TOAST_MS);
    },
    [clearToastTimer, clearVocabToastTimer],
  );

  const hideHighlightToast = useCallback(() => {
    clearToastTimer();
    setHighlightToast(null);
  }, [clearToastTimer]);

  /** The vocabulary confirmation; the same slot is used by the highlight. */
  const showVocabToast = useCallback(
    (toast: { id: string; bookId: string; canUndo: boolean }) => {
      clearVocabToastTimer();
      clearToastTimer();
      setHighlightToast(null);
      setVocabToast(toast);
      vocabToastTimerRef.current = window.setTimeout(() => {
        vocabToastTimerRef.current = null;
        setVocabToast(null);
      }, VOCAB_TOAST_MS);
    },
    [clearToastTimer, clearVocabToastTimer],
  );

  const hideVocabToast = useCallback(() => {
    clearVocabToastTimer();
    setVocabToast(null);
  }, [clearVocabToastTimer]);

  /**
   * Stop the one in-flight fast call. Bumping the token makes every late
   * delta/catch a no-op; aborting also closes the provider stream. The card
   * keeps whatever it already rendered unless the caller clears it.
   */
  const stopQuick = useCallback(() => {
    quickTokenRef.current += 1;
    quickAbortRef.current?.abort();
    quickAbortRef.current = null;
  }, []);

  /** Update only the card that produced this result; a newer card is untouched. */
  const patchQuickVocabulary = useCallback(
    (card: QuickCard, next: VocabularyCardState) => {
      setQuick((row) =>
        row &&
        row.kind === card.kind &&
        row.status === 'ready' &&
        row.result === card.result
          ? { ...row, vocab: next }
          : row,
      );
    },
    [],
  );

  /**
   * Capture the current result as one vocabulary note. It is deliberately
   * fire-and-forget: the answer is already on screen, and a storage failure is
   * a retry in the result card, never a lost translation.
   */
  const captureVocabularyForCard = useCallback(
    async (
      current: ActiveSelection,
      card: QuickCard,
      token: number,
      mode: 'auto' | 'manual',
    ) => {
      if (quickTokenRef.current !== token) return;
      const result = card.result;
      if (!result) return;
      if (vocabCaptureRef.current === result) return;

      const quote = current.quote;
      const translation = quickPrimary(result);
      if (!quote.bookId || !quote.text.trim() || !translation) {
        if (mode === 'manual') {
          patchQuickVocabulary(card, {
            status: 'error',
            error: tRef.current('selection.vocabSaveFailed'),
          });
        }
        return;
      }

      vocabCaptureRef.current = result;
      patchQuickVocabulary(card, { status: 'saving' });

      try {
        const cfi =
          quote.source === 'epub' && isEpubCfi(quote.cfiRange)
            ? quote.cfiRange.trim()
            : '';
        const page = quote.source === 'pdf' ? pageNumber(quote.page) : null;

        const outcome = await captureVocabulary({
          bookId: quote.bookId,
          word: quote.text,
          translation,
          context: quote.context ?? '',
          chapterLabel: quote.chapterLabel ?? '',
          ...(cfi ? { cfi } : {}),
          ...(page !== null ? { page } : {}),
          lang: card.targetLang,
        });

        patchQuickVocabulary(card, {
          status: outcome.created ? 'saved' : 'existing',
          noteId: outcome.note.id,
        });

        if (outcome.created) {
          try {
            announceArtifactsChanged({
              bookId: quote.bookId,
              kind: 'note',
              ids: [outcome.note.id],
            });
          } catch {
            // The note is saved; a listener must not turn that into an error.
          }
          showVocabToast({
            id: outcome.note.id,
            bookId: quote.bookId,
            canUndo: true,
          });
        }
      } catch {
        // Keep the answer. The card's vocabulary action becomes the retry.
        patchQuickVocabulary(card, {
          status: 'error',
          error: tRef.current('selection.vocabSaveFailed'),
        });
      } finally {
        if (vocabCaptureRef.current === result) vocabCaptureRef.current = null;
      }
    },
    [patchQuickVocabulary, showVocabToast],
  );

  const dismiss = useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = null;
    stopQuick();
    saveTokenRef.current += 1;
    bookmarkingRef.current = false;
    savingNoteRef.current = false;
    savingHighlightRef.current = false;
    clearCloseTimer();
    setActive(null);
    setQuick(null);
    setResultCopied(false);
    setSavingNote(false);
    setBookmarking(false);
    setSavingHighlight(false);
    setCopied(false);
    setFeedback(null);
    clearActiveSelection();
  }, [clearCloseTimer, stopQuick]);

  const handoffToRail = useCallback(
    (view: 'notes' | 'ask', intent: string) => {
      const current = activeRef.current;
      if (!current) return;

      activeRef.current = null;
      stopQuick();
      saveTokenRef.current += 1;
      bookmarkingRef.current = false;
      savingNoteRef.current = false;
      savingHighlightRef.current = false;
      clearCloseTimer();
      setActive(null);
      setQuick(null);
      setResultCopied(false);
      setSavingNote(false);
      setBookmarking(false);
      setSavingHighlight(false);
      setCopied(false);
      setFeedback(null);

      // The transient store stays set on purpose: the target view reads it (or
      // the focus copy) and clears it exactly once. Notes opens the composer;
      // Ask's chip consumes the same quote without sending it.
      setRailFocus({ view, intent, selection: current.quote });
    },
    [clearCloseTimer, stopQuick],
  );

  /**
   * Run one fast call for the current quote. Every run owns one controller;
   * opening another action, changing the target language, selecting again,
   * dismissing the panel or leaving the island aborts it.
   */
  const runQuick = useCallback(async (kind: QuickKind, target: QuickLang) => {
    const current = activeRef.current;
    if (!current) return;

    quickTokenRef.current += 1;
    const token = quickTokenRef.current;
    quickAbortRef.current?.abort();
    const controller = new AbortController();
    quickAbortRef.current = controller;
    setResultCopied(false);
    setFeedback(null);

    const base: QuickCard = {
      kind,
      status: 'loading',
      result: null,
      draft: '',
      error: null,
      targetLang: target,
      saved: false,
      vocab: { status: 'idle' },
    };
    setQuick(base);

    try {
      const result = await runQuickAction({
        kind,
        text: current.quote.text,
        ...(current.quote.context ? { context: current.quote.context } : {}),
        targetLang: target,
        signal: controller.signal,
        onDelta: (delta) => {
          if (token !== quickTokenRef.current) return;
          setQuick((row) =>
            row && row.kind === kind && row.status === 'loading'
              ? { ...row, draft: (row.draft + delta).slice(-QUICK_DRAFT_LIMIT) }
              : row,
          );
        },
      });

      if (token !== quickTokenRef.current || activeRef.current !== current) return;
      setProviderState('ready');

      // Auto capture starts only after the answer is on screen. The card is
      // marked `saving` immediately so a double click cannot start a second
      // write; a stored "off" setting puts it back to `idle`.
      const auto = Boolean(quickPrimary(result)) && autoCaptureRef.current !== false;
      const ready: QuickCard = {
        ...base,
        status: 'ready',
        result,
        vocab: { status: auto ? 'saving' : 'idle' },
      };
      setQuick(ready);

      if (auto) {
        void (async () => {
          try {
            const pending =
              vocabularySettingsPromiseRef.current ?? loadVocabularySettings();
            vocabularySettingsPromiseRef.current = pending;
            const settings = await pending;
            // The live state wins once it is known: a Preferences toggle may
            // have landed after this promise was created.
            const enabled =
              autoCaptureRef.current === null
                ? settings.autoCapture
                : autoCaptureRef.current;
            if (!enabled) {
              patchQuickVocabulary(ready, { status: 'idle' });
              return;
            }
            if (quickTokenRef.current !== token) return;
            await captureVocabularyForCard(current, ready, token, 'auto');
          } catch {
            // The result is already on screen; the explicit action is the retry.
            patchQuickVocabulary(ready, { status: 'idle' });
          }
        })();
      }
    } catch (reason) {
      if (token !== quickTokenRef.current || controller.signal.aborted) return;
      if (isByokError(reason) && reason.kind === 'aborted') return;

      // A missing provider/model/key is a setup sentence, not a retry loop.
      // Hosted has no such setup: a config failure there is a normal error with
      // Retry, never the BYOK "add a provider" prompt. Other failures keep the
      // selection and offer Retry.
      if (
        isByokError(reason) &&
        reason.kind === 'config' &&
        getAiConfig().mode !== 'hosted'
      ) {
        setProviderState('unavailable');
        setQuick({ ...base, status: 'setup' });
        return;
      }

      const message =
        isByokError(reason) && reason.messageKey
          ? tRef.current(reason.messageKey, reason.messageVars)
          : errorMessage(reason, tRef.current('selection.quickFailed'));
      setQuick({
        ...base,
        status: 'error',
        error: message,
        ...(isByokError(reason) ? { errorKind: reason.kind } : {}),
        ...(isByokError(reason) && typeof reason.status === 'number'
          ? { errorStatus: reason.status }
          : {}),
      });
    } finally {
      if (quickAbortRef.current === controller) quickAbortRef.current = null;
    }
  }, [captureVocabularyForCard, patchQuickVocabulary]);

  /* ---------------------------------------------------------------- */
  /* The one selection subscription                                    */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    return onReaderSelection((snapshot) => {
      const quote = toSelectionQuote(snapshot);

      // PDF dispatches on both pointerup and a debounced selectionchange. The
      // second event must not reset an open result/copied state for the same
      // words; a genuinely new selection has a different key.
      if (activeRef.current && selectionKey(activeRef.current.quote) === selectionKey(quote)) {
        return;
      }

      // The frozen `rr:selection` shape carries no highlight geometry. The PDF
      // reader publishes it to the transient store immediately before the
      // event; only a matching key belongs to this quote.
      const captured = getActiveSelection();
      const highlight =
        captured && selectionKey(captured.quote) === selectionKey(quote)
          ? {
              ...(captured.highlightRects ? { rects: captured.highlightRects } : {}),
              ...(captured.highlightIssue ? { issue: captured.highlightIssue } : {}),
            }
          : undefined;

      const next: ActiveSelection = {
        quote,
        ...(snapshot.rect ? { rect: snapshot.rect } : {}),
        ...(highlight?.rects ? { highlightRects: highlight.rects } : {}),
        ...(highlight?.issue ? { highlightIssue: highlight.issue } : {}),
      };

      activeRef.current = next;
      stopQuick();
      saveTokenRef.current += 1;
      bookmarkingRef.current = false;
      savingNoteRef.current = false;
      savingHighlightRef.current = false;
      clearCloseTimer();
      hideHighlightToast();
      hideVocabToast();
      setActiveSelection(quote, snapshot.rect, highlight);
      setActive(next);
      setProviderState('unknown');
      setQuick(null);
      setTargetLang(localeRef.current);
      setResultCopied(false);
      setSavingNote(false);
      setBookmarking(false);
      setSavingHighlight(false);
      setCopied(false);
      setFeedback(null);
    });
  }, [clearCloseTimer, hideHighlightToast, hideVocabToast, stopQuick]);

  /* ---------------------------------------------------------------- */
  /* Environment: sheet breakpoint and provider readiness              */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(SHEET_QUERY);
    const sync = () => setIsSheet(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (!activeKey) {
      setProviderState('unknown');
      return undefined;
    }

    let cancelled = false;
    setProviderState('unknown');
    void providerIsReady().then((ready) => {
      if (!cancelled) setProviderState(ready ? 'ready' : 'unavailable');
    });
    return () => {
      cancelled = true;
    };
  }, [activeKey]);

  // Read `vocab:autoCapture` once and follow a Preferences toggle from another
  // island. The promise is kept so a result that lands before the read finishes
  // still honours the stored value instead of guessing.
  useEffect(() => {
    let cancelled = false;
    let settingsChanged = false;
    const pending = loadVocabularySettings();
    vocabularySettingsPromiseRef.current = pending;
    void pending.then((settings) => {
      if (cancelled || settingsChanged) return;
      autoCaptureRef.current = settings.autoCapture;
      setVocabAutoCapture(settings.autoCapture);
    });
    const unsubscribe = onVocabularySettingsChanged((settings) => {
      if (cancelled) return;
      settingsChanged = true;
      // Update the ref synchronously so a result that lands in the same tick
      // already sees the toggle, before React re-renders.
      autoCaptureRef.current = settings.autoCapture;
      setVocabAutoCapture(settings.autoCapture);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  /* ---------------------------------------------------------------- */
  /* Placement: never cover the selected words                         */
  /* ---------------------------------------------------------------- */

  useLayoutEffect(() => {
    if (!active) {
      setPlacement('bottom');
      setAboveBottom(null);
      setAnchors(null);
      return undefined;
    }

    const node = panelRef.current;
    if (!node) return undefined;

    const measure = () => {
      const height = node.getBoundingClientRect().height;
      if (!height) return;

      const viewport = window.innerHeight;
      const sheet = window.matchMedia(SHEET_QUERY).matches;
      const defaultBottom = sheet ? 0 : BAR_BOTTOM_OFFSET;
      const rect = active.rect;

      // Centre on the reading stage, not the viewport: with the desktop rail
      // open, the book's column is narrower than the window. The sheet keeps
      // its CSS full-width placement.
      const stage = document.querySelector<HTMLElement>('.reader-stage');
      const stageRect = !sheet && stage ? stage.getBoundingClientRect() : null;
      if (stageRect) {
        const left = Math.round(stageRect.left + stageRect.width / 2);
        const width = Math.round(Math.min(560, Math.max(240, stageRect.width - 32)));
        setAnchors((current) =>
          current && current.left === left && current.width === width ? current : { left, width },
        );
      } else {
        setAnchors((current) => (current === null ? current : null));
      }

      if (!rect || rect.width <= 0 || rect.height <= 0) {
        setPlacement('bottom');
        setAboveBottom(null);
        return;
      }

      const panelBottom = viewport - defaultBottom;
      const panelTop = panelBottom - height;
      const overlaps = rect.top < panelBottom + 8 && rect.top + rect.height > panelTop - 8;

      if (!overlaps) {
        setPlacement('bottom');
        setAboveBottom(null);
        return;
      }

      // Sit just above the words. If that would push the card off the top of
      // the screen (a very tall selection), fall back to the top reading edge.
      const nextBottom = Math.max(0, Math.round(viewport - rect.top + 12));
      const aboveTop = viewport - nextBottom - height;
      if (aboveTop >= 56) {
        setPlacement('above');
        setAboveBottom(nextBottom);
      } else {
        setPlacement('top');
        setAboveBottom(null);
      }
    };

    measure();
    window.addEventListener('resize', measure);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(node);
      const stage = document.querySelector<HTMLElement>('.reader-stage');
      if (stage) observer.observe(stage);
    }

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [active, activeKey, resultKind, quickStatus, copied, feedback, isSheet]);

  /* ---------------------------------------------------------------- */
  /* Dismissal: escape, outside click, page turn, scroll, rail open    */
  /* ---------------------------------------------------------------- */

  useEffect(() => {
    const isChrome = (target: EventTarget | null): boolean => {
      if (!(target instanceof Node)) return false;
      if (panelRef.current?.contains(target)) return true;
      return document.getElementById('rail')?.contains(target) ?? false;
    };

    const focusableButtons = (): HTMLButtonElement[] => {
      const root = panelRef.current;
      if (!root) return [];
      return Array.from(root.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!isChrome(event.target)) dismiss();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;

      if (event.key === 'Escape') {
        dismiss();
        return;
      }

      // The mobile sheet traps focus while it exists. The desktop card does
      // not: Tab must keep moving through the reader.
      if (event.key === 'Tab' && isSheetRef.current) {
        const buttons = focusableButtons();
        if (buttons.length === 0) return;
        const current = document.activeElement;
        const index = buttons.indexOf(current as HTMLButtonElement);
        if (index === -1) {
          event.preventDefault();
          (event.shiftKey ? buttons[buttons.length - 1] : buttons[0]).focus();
          return;
        }
        if (!event.shiftKey && index === buttons.length - 1) {
          event.preventDefault();
          buttons[0].focus();
          return;
        }
        if (event.shiftKey && index === 0) {
          event.preventDefault();
          buttons[buttons.length - 1].focus();
          return;
        }
      }

      if (isChrome(event.target) || isEditableTarget(event.target)) return;
      if (PAGE_TURN_KEYS.has(event.key)) dismiss();
    };

    const onScrollIntent = (event: Event) => {
      if (!isChrome(event.target)) dismiss();
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('scroll', onScrollIntent, true);
    window.addEventListener('scroll', onScrollIntent, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('wheel', onScrollIntent, { capture: true, passive: true });
    window.addEventListener('touchmove', onScrollIntent, { capture: true, passive: true });

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('scroll', onScrollIntent, true);
      window.removeEventListener('scroll', onScrollIntent, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('wheel', onScrollIntent, true);
      window.removeEventListener('touchmove', onScrollIntent, true);
    };
  }, [dismiss]);

  // The rail is an island of its own. A tab change, a cross-feature focus or
  // the mobile sheet's `is-open` class means the panel must get out of the way.
  useEffect(() => {
    let previousView = getRailState().view;
    const unsubscribe = subscribeRail(() => {
      const state = getRailState();
      if (state.focus || state.view !== previousView) dismiss();
      previousView = state.view;
    });

    const rail = document.getElementById('rail');
    let observer: MutationObserver | null = null;
    if (rail) {
      observer = new MutationObserver(() => {
        if (rail.classList.contains('is-open')) dismiss();
      });
      observer.observe(rail, { attributes: true, attributeFilter: ['class'] });
    }

    return () => {
      unsubscribe();
      observer?.disconnect();
    };
  }, [dismiss]);

  // EPUB selections live inside a rendition iframe, so clicks, wheel, scroll
  // and page-turn keys there never reach the parent document. Watch every
  // frame the reading stage mounts; a new section gets its own listeners.
  useEffect(() => {
    const watchedDocs = new WeakSet<Document>();
    const watchedFrames = new WeakSet<HTMLIFrameElement>();
    const cleanups: Array<() => void> = [];

    const onPointerDown = () => dismiss();
    const onKeyDown = (event: Event) => {
      const keyboard = event as KeyboardEvent;
      const key = keyboard.key;

      // The sheet traps focus even when the selection was made inside the
      // rendition iframe, so Tab must cross back into the parent toolbar.
      if (key === 'Tab' && isSheetRef.current) {
        const root = panelRef.current;
        if (!root) return;
        const buttons = Array.from(
          root.querySelectorAll<HTMLButtonElement>('button:not([disabled])'),
        );
        if (buttons.length === 0) return;
        event.preventDefault();
        (keyboard.shiftKey ? buttons[buttons.length - 1] : buttons[0]).focus();
        return;
      }

      if (key === 'Escape' || PAGE_TURN_KEYS.has(key)) dismiss();
    };
    const onScroll = () => dismiss();

    const watchDoc = (doc: Document | null | undefined) => {
      if (!doc || watchedDocs.has(doc)) return;
      watchedDocs.add(doc);
      doc.addEventListener('pointerdown', onPointerDown, true);
      doc.addEventListener('keydown', onKeyDown, true);
      doc.addEventListener('scroll', onScroll, true);
      cleanups.push(() => {
        doc.removeEventListener('pointerdown', onPointerDown, true);
        doc.removeEventListener('keydown', onKeyDown, true);
        doc.removeEventListener('scroll', onScroll, true);
      });
    };

    const watchFrame = (frame: HTMLIFrameElement) => {
      if (watchedFrames.has(frame)) return;
      watchedFrames.add(frame);
      const attach = () => {
        try {
          watchDoc(frame.contentDocument);
        } catch {
          // A cross-origin frame cannot be observed; the parent listeners
          // still cover everything outside it.
        }
      };
      attach();
      frame.addEventListener('load', attach);
      cleanups.push(() => frame.removeEventListener('load', attach));
    };

    const stage = document.querySelector('.reader-stage');

    const scan = () => {
      if (!stage) return;
      stage.querySelectorAll('iframe').forEach((frame) => {
        if (frame instanceof HTMLIFrameElement) watchFrame(frame);
      });
    };

    scan();
    let observer: MutationObserver | null = null;
    if (stage) {
      observer = new MutationObserver(scan);
      observer.observe(stage, { childList: true, subtree: true });
    }

    return () => {
      observer?.disconnect();
      for (const cleanup of cleanups) cleanup();
    };
  }, [dismiss]);

  useEffect(() => () => {
    stopQuick();
    clearCloseTimer();
    clearToastTimer();
    clearVocabToastTimer();
  }, [clearCloseTimer, clearToastTimer, clearVocabToastTimer, stopQuick]);

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  const saveBookmarkAtSelection = useCallback(async () => {
    const current = activeRef.current;
    if (!current || bookmarkingRef.current) return;

    const quote: SelectionQuote = current.quote;
    const token = ++saveTokenRef.current;
    bookmarkingRef.current = true;
    setBookmarking(true);
    setFeedback(null);
    setCopied(false);

    try {
      let cfi = quote.cfiRange?.trim() ?? '';
      let page = pageNumber(quote.page);
      let percent: number | undefined;

      if (quote.bookId) {
        const progress = await get('progress', quote.bookId).catch(() => undefined);
        if (progress) {
          percent = percentNumber(progress.percent) ?? undefined;
          if (quote.source === 'epub' && !isEpubCfi(cfi) && isEpubCfi(progress.cfi)) {
            cfi = progress.cfi.trim();
          }
          if (quote.source === 'pdf' && page === null) {
            page = pageNumber(progress.page);
          }
        }
      }

      if (!quote.bookId) throw new Error(tRef.current('selection.bookmarkFailed'));

      let bookmarkCfi = '';
      if (quote.source === 'pdf') {
        // The page is the only honest PDF anchor; never invent page 1.
        if (page === null) throw new Error(tRef.current('selection.bookmarkNoPage'));
      } else {
        if (!isEpubCfi(cfi)) throw new Error(tRef.current('selection.bookmarkNoPlace'));
        bookmarkCfi = pointCfi(cfi);
        if (!isEpubCfi(bookmarkCfi)) {
          throw new Error(tRef.current('selection.bookmarkNoPlace'));
        }
      }

      const chapterLabel =
        quote.chapterLabel?.trim() ||
        resolveChapterLabel(
          {
            kind: quote.source,
            ...(quote.source === 'epub' ? { cfi: bookmarkCfi } : {}),
            ...(page !== null ? { page } : {}),
            ...(percent !== undefined ? { percent } : {}),
          },
          tRef.current,
        );

      const bookmarkRange =
        quote.source === 'epub' && isEpubCfi(cfi) ? cfi.trim() : '';

      const bookmark = makeBookmark({
        bookId: quote.bookId,
        ...(quote.source === 'epub' ? { cfi: bookmarkCfi } : {}),
        ...(bookmarkRange ? { cfiRange: bookmarkRange } : {}),
        ...(page !== null ? { page } : {}),
        chapterLabel,
        excerpt: excerptFromText(quote.text, 180) || chapterLabel,
      });

      await saveBookmark(bookmark);
      if (quote.bookId) {
        try {
          announceArtifactsChanged({
            bookId: quote.bookId,
            kind: 'bookmark',
            ids: [bookmark.id],
          });
        } catch {
          // The bookmark is saved; a listener must not turn that into an error.
        }
      }
      if (token !== saveTokenRef.current || activeRef.current !== current) return;

      setFeedback({ tone: 'info', message: tRef.current('selection.bookmarkSaved') });
      clearCloseTimer();
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        dismiss();
      }, 1400);
    } catch (reason) {
      if (token !== saveTokenRef.current || activeRef.current !== current) return;
      setFeedback({
        tone: 'error',
        message: errorMessage(reason, tRef.current('selection.bookmarkFailed')),
      });
    } finally {
      if (token === saveTokenRef.current) {
        bookmarkingRef.current = false;
        setBookmarking(false);
      }
    }
  }, [clearCloseTimer, dismiss]);

  const copySelection = useCallback(async () => {
    const current = activeRef.current;
    if (!current) return;
    clearCloseTimer();
    const ok = await copyText(current.quote.text);
    if (!ok || activeRef.current !== current) return;
    setCopied(true);
    setFeedback(null);
  }, [clearCloseTimer]);

  /**
   * Save the captured rectangles as a `kind: 'highlight'` note with the chosen
   * tint, close the panel, and offer Undo only when this call created the row.
   *
   * `saveHighlight` dedupes identical page + quote + rects by returning the
   * pre-existing row. Deleting that row from an Undo would destroy a highlight
   * the reader made earlier, so the identical case is checked before the write
   * (and the row timestamp is checked after it, for a cross-tab race).
   */
  const saveHighlightAtSelection = useCallback(async () => {
    const current = activeRef.current;
    if (!current || savingHighlightRef.current) return;
    if (current.quote.source !== 'pdf') return;

    const quote = current.quote;
    const page = pageNumber(quote.page);
    const rects = current.highlightRects ?? [];
    if (!quote.bookId || page === null || rects.length === 0) return;

    const bookId = quote.bookId;
    const token = ++saveTokenRef.current;
    savingHighlightRef.current = true;
    setSavingHighlight(true);
    setFeedback(null);
    setCopied(false);

    try {
      const fields = normalizeHighlightDraft({
        page,
        quote: quote.text,
        rects,
        color: highlightColor,
      });
      if (!fields) throw new Error(tRef.current('selection.highlightUnavailable'));

      const existing = (await listHighlights(bookId)).find(
        (note) =>
          note.page === fields.page &&
          note.quote === fields.quote &&
          sameHighlightRects(note.rects ?? [], fields.rects),
      );

      if (existing) {
        savingHighlightRef.current = false;
        setSavingHighlight(false);
        // The row already existed, so there is nothing to Undo. Still announce
        // it: another tab may have written it after this overlay last loaded.
        try {
          announceArtifactsChanged({ bookId, kind: 'note', ids: [existing.id] });
        } catch {
          // The row is already saved; a refused listener is not an error.
        }
        if (token !== saveTokenRef.current || activeRef.current !== current) return;
        dismiss();
        showHighlightToast({ id: existing.id, bookId, canUndo: false });
        return;
      }

      const startedAt = Date.now();
      const note = await saveHighlight({
        bookId,
        page: fields.page,
        quote: fields.quote,
        rects: fields.rects,
        color: fields.color,
      });

      // A row whose timestamp predates this call came from `saveHighlight`'s
      // dedupe (another tab won the race), so it is not ours to delete.
      const created = note.createdAt >= startedAt;

      // The row exists now, even if the reader has moved on to another
      // selection. Let the PDF overlay reload before deciding whether this
      // panel still owns the result.
      if (created) {
        try {
          announceArtifactsChanged({ bookId, kind: 'note', ids: [note.id] });
        } catch {
          // The row is saved; a listener must not turn that into an error.
        }
      }

      if (token !== saveTokenRef.current || activeRef.current !== current) return;

      savingHighlightRef.current = false;
      setSavingHighlight(false);
      dismiss();
      showHighlightToast({ id: note.id, bookId, canUndo: created });
    } catch (reason) {
      if (token !== saveTokenRef.current || activeRef.current !== current) return;
      setFeedback({
        tone: 'error',
        message: errorMessage(reason, tRef.current('selection.highlightSaveFailed')),
      });
    } finally {
      if (token === saveTokenRef.current) {
        savingHighlightRef.current = false;
        setSavingHighlight(false);
      }
    }
  }, [dismiss, highlightColor, showHighlightToast]);

  /** Delete the highlight this confirmation created, then let the reader drop it. */
  const undoHighlight = useCallback(async () => {
    const toast = highlightToastRef.current;
    if (!toast || !toast.canUndo) return;

    try {
      const removed = await deleteHighlight(toast.id);
      if (!removed) {
        hideHighlightToast();
        return;
      }
      hideHighlightToast();
      try {
        announceArtifactsChanged({ bookId: toast.bookId, kind: 'note', ids: [toast.id] });
      } catch {
        // A refused listener leaves the confirmation honest: the row is gone.
      }
    } catch {
      // The highlight is still there and still painted; keep Undo available.
    }
  }, [hideHighlightToast]);

  /**
   * Delete the vocabulary capture this toast created. `removeVocabularyCapture`
   * refuses an edited row, so Undo can never erase the reader's own writing.
   */
  const undoVocabulary = useCallback(async () => {
    const toast = vocabToastRef.current;
    if (!toast || !toast.canUndo) return;

    try {
      const removed = await removeVocabularyCapture(toast.id);
      hideVocabToast();
      if (!removed) return;
      try {
        announceArtifactsChanged({ bookId: toast.bookId, kind: 'note', ids: [toast.id] });
      } catch {
        // The row is gone; a refused listener cannot restore it.
      }
    } catch {
      // The capture is still there; keep Undo available.
    }
  }, [hideVocabToast]);

  const openQuickResult = useCallback(
    (kind: QuickKind) => {
      if (!activeRef.current) return;
      // Re-clicking a finished action is a no-op; Retry owns a failed/setup
      // answer and the target toggle owns a language change.
      if (
        quick &&
        quick.kind === kind &&
        (quick.status === 'ready' || quick.status === 'loading')
      ) {
        return;
      }
      clearCloseTimer();
      setCopied(false);
      setResultCopied(false);
      setSavingNote(false);
      setFeedback(null);
      void runQuick(kind, targetLang);
    },
    [clearCloseTimer, quick, runQuick, targetLang],
  );

  const changeQuickTarget = (next: QuickLang) => {
    if (!quick) {
      setTargetLang(next);
      return;
    }
    if (quick.targetLang === next && quick.status !== 'error') return;
    setTargetLang(next);
    void runQuick(quick.kind, next);
  };

  const copyQuickResult = async () => {
    const card = quick;
    if (!card || !card.result) return;
    const ok = await copyText(quickPlainText(card.result, tRef.current));
    if (!ok || quickRef.current !== card) return;
    setResultCopied(true);
    setFeedback(null);
  };

  const saveQuickAsNote = async () => {
    const current = activeRef.current;
    const card = quick;
    if (!current || !card || !card.result || card.saved || savingNoteRef.current) return;

    const quote = current.quote;
    savingNoteRef.current = true;
    setSavingNote(true);
    setFeedback(null);

    try {
      if (!quote.bookId) throw new Error(tRef.current('selection.saveNoteFailed'));

      const cfi =
        quote.source === 'epub' && isEpubCfi(quote.cfiRange) ? quote.cfiRange.trim() : '';
      const page = quote.source === 'pdf' ? pageNumber(quote.page) : null;

      const note = makeNote({
        bookId: quote.bookId,
        ...(cfi ? { cfi } : {}),
        ...(page !== null ? { page } : {}),
        quote: quote.text,
        body: quickPlainText(card.result, tRef.current),
        source: 'typed',
      });
      await saveNote(note);

      if (activeRef.current !== current || quickRef.current !== card) return;
      setQuick((row) => (row === card ? { ...row, saved: true } : row));
      setFeedback({ tone: 'info', message: tRef.current('selection.savedToNotes') });
      try {
        announceArtifactsChanged({ bookId: quote.bookId, kind: 'note', ids: [note.id] });
      } catch {
        // The note is saved; a listener must not turn that into an error.
      }
    } catch (reason) {
      if (activeRef.current !== current || quickRef.current !== card) return;
      setFeedback({
        tone: 'error',
        message: errorMessage(reason, tRef.current('selection.saveNoteFailed')),
      });
    } finally {
      savingNoteRef.current = false;
      if (activeRef.current === current) setSavingNote(false);
    }
  };

  /**
   * The explicit vocabulary action. It exists even when auto capture is off,
   * and it is also the retry after a failed automatic write.
   */
  const saveQuickToVocabulary = () => {
    const current = activeRef.current;
    const card = quick;
    if (!current || !card || !card.result) return;
    if (
      card.vocab.status === 'saving' ||
      card.vocab.status === 'saved' ||
      card.vocab.status === 'existing'
    ) {
      return;
    }
    if (!quickPrimary(card.result)) return;
    void captureVocabularyForCard(current, card, quickTokenRef.current, 'manual');
  };

  const onToolbarKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;

    // Focus is in the toolbar: page-turn keys belong to the buttons, not to
    // the rendition underneath. Space is deliberately absent so it can still
    // activate the focused button.
    if (READER_TURN_KEYS.has(event.key)) {
      event.preventDefault();
      event.stopPropagation();
    }

    if (!ARROW_KEYS.has(event.key)) return;

    const root = panelRef.current;
    if (!root) return;
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    if (buttons.length === 0) return;

    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;

    let next = index;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = buttons.length - 1;
    else if (event.key === 'ArrowRight') next = (index + 1) % buttons.length;
    else next = (index - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  const highlightColorName = (color: PdfHighlightColor): string => {
    if (color === 'amber') return t('selection.colorAmber');
    if (color === 'teal') return t('selection.colorTeal');
    return t('selection.colorAccent');
  };

  const highlightToastNode = highlightToast ? (
    <div
      className="selection-panel__toast"
      data-selection-highlight-toast="true"
      data-selection-highlight-toast-state={highlightToast.canUndo ? 'saved' : 'existing'}
    >
      <span className="selection-panel__toast-text" role="status">
        {highlightToast.canUndo
          ? t('selection.highlightSaved')
          : t('selection.highlightAlready')}
      </span>
      {highlightToast.canUndo ? (
        <button
          type="button"
          className="selection-panel__toast-action"
          onClick={() => void undoHighlight()}
          data-selection-highlight-undo="true"
        >
          {t('selection.highlightUndo')}
        </button>
      ) : null}
    </div>
  ) : null;

  const vocabToastNode = vocabToast ? (
    <div
      className="selection-panel__toast"
      data-selection-vocab-toast="true"
      data-selection-vocab-toast-state={vocabToast.canUndo ? 'saved' : 'existing'}
    >
      <span className="selection-panel__toast-text" role="status">
        {vocabToast.canUndo ? t('selection.vocabSaved') : t('selection.vocabAlready')}
      </span>
      {vocabToast.canUndo ? (
        <button
          type="button"
          className="selection-panel__toast-action"
          onClick={() => void undoVocabulary()}
          data-selection-vocab-undo="true"
        >
          {t('selection.vocabUndo')}
        </button>
      ) : null}
    </div>
  ) : null;

  if (!active || !active.quote.text) {
    return (
      <>
        {vocabToastNode}
        {highlightToastNode}
      </>
    );
  }

  const quote = active.quote;
  const quotePreview = normalizeContext(quote.text, 220);
  const quickResult = quick?.result ?? null;
  const primary = quickResult ? quickPrimary(quickResult) : '';
  const secondary = quickResult ? quickSecondary(quickResult) : '';

  // Highlight is PDF-only in this plan. The reader captured the rectangles at
  // selection time; an issue or a missing page disables the action with one
  // sentence instead of saving a lie.
  const pdfSelection = quote.source === 'pdf';
  const highlightPage = pageNumber(quote.page);
  const highlightRects = active.highlightRects ?? [];
  const canHighlight = pdfSelection && highlightPage !== null && highlightRects.length > 0;
  const highlightHint =
    pdfSelection && !canHighlight
      ? highlightIssueMessage(active.highlightIssue, highlightPage, highlightRects.length > 0, t)
      : '';

  return (
    <>
      {vocabToastNode}
      {highlightToastNode}
      <section
        ref={panelRef}
        className="selection-panel"
        role="toolbar"
        aria-label={t('a11y.selectionToolbar')}
        aria-orientation="horizontal"
        data-selection-panel="true"
        data-ai-mode={ai.mode}
        data-selection-hosted={hosted ? 'true' : 'false'}
        data-sheet={isSheet ? 'true' : 'false'}
        data-selection-sheet={isSheet ? 'true' : 'false'}
        data-placement={placement}
        data-selection-placement={placement}
        data-selection-source={quote.source}
        data-selection-provider={providerState}
        data-selection-page={quote.page !== undefined ? String(quote.page) : undefined}
        data-selection-copied={copied ? 'true' : 'false'}
        data-selection-busy={bookmarking ? 'true' : 'false'}
        data-selection-result-open={resultKind ? 'true' : 'false'}
        style={{
          ...(placement === 'above' && aboveBottom !== null
            ? { bottom: `${aboveBottom}px` }
            : {}),
          ...(anchors && !isSheet
            ? { left: `${anchors.left}px`, width: `${anchors.width}px` }
            : {}),
        }}
        onKeyDown={onToolbarKeyDown}
      >
      <div className="selection-panel__head">
        <p className="selection-panel__quote" title={quotePreview} dir="auto">
          <span className="visually-hidden">{t('selection.selectedText')}: </span>
          {quotePreview}
        </p>
        <button
          type="button"
          className="selection-panel__close"
          onClick={dismiss}
          aria-label={t('a11y.closeSelectionPanel')}
          title={t('a11y.closeSelectionPanel')}
          data-selection-close="true"
        >
          <CloseIcon />
        </button>
      </div>

      {pdfSelection && canHighlight ? (
        <div className="selection-panel__highlight-bar">
          <span className="selection-panel__section" id={`${resultId}-highlight-colour`}>
            {t('selection.highlightColor')}
          </span>
          <div
            className="selection-panel__swatches"
            role="group"
            aria-labelledby={`${resultId}-highlight-colour`}
          >
            {PDF_HIGHLIGHT_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className="selection-panel__swatch"
                style={{ '--swatch-color': highlightColorToken(color) } as CSSProperties}
                aria-pressed={highlightColor === color}
                aria-label={highlightColorName(color)}
                title={highlightColorName(color)}
                onClick={() => setHighlightColor(color)}
                data-selection-swatch={color}
              />
            ))}
          </div>
        </div>
      ) : null}

      <p className="visually-hidden" role="status">
        {t('selection.announce', { text: normalizeContext(quote.text, 160) })}
      </p>

      {quick ? (
        <div
          className="selection-panel__result"
          id={resultId}
          role="group"
          aria-label={t('a11y.selectionResult')}
          aria-busy={quick.status === 'loading' || undefined}
          data-selection-result="true"
          data-selection-result-kind={quick.kind}
          data-selection-result-state={quick.status}
          data-state={quick.status}
          data-selection-result-error-kind={quick.errorKind}
          data-selection-result-error-status={quick.errorStatus}
          data-selection-target-lang={quick.targetLang}
          data-selection-result-cached={
            quick.status === 'ready' && quick.result?.cached ? 'true' : 'false'
          }
          data-selection-vocab-status={quick.vocab.status}
          data-selection-vocab-auto={
            vocabAutoCapture === null ? 'unknown' : vocabAutoCapture ? 'true' : 'false'
          }
        >
          <div className="selection-panel__result-head">
            <p className="selection-panel__result-title">
              {quick.kind === 'translate'
                ? t('selection.translateResult')
                : t('selection.defineResult')}
            </p>
            <div
              className="selection-panel__langs"
              role="group"
              aria-label={t('selection.targetLanguage')}
            >
              <button
                type="button"
                className="selection-panel__lang"
                onClick={() => changeQuickTarget('en')}
                aria-pressed={quick.targetLang === 'en'}
                data-active={quick.targetLang === 'en' ? 'true' : 'false'}
                data-selection-target-option="en"
              >
                {t('selection.langEnglish')}
              </button>
              <button
                type="button"
                className="selection-panel__lang"
                onClick={() => changeQuickTarget('es')}
                aria-pressed={quick.targetLang === 'es'}
                data-active={quick.targetLang === 'es' ? 'true' : 'false'}
                data-selection-target-option="es"
              >
                {t('selection.langSpanish')}
              </button>
            </div>
          </div>

          {quick.status === 'loading' ? (
            <>
              <p className="selection-panel__result-body" role="status">
                {t('selection.quickLoading')}
              </p>
              {quick.draft ? (
                <p className="selection-panel__draft" dir="auto" aria-hidden="true">
                  {quick.draft}
                </p>
              ) : null}
            </>
          ) : null}

          {quick.status === 'setup' ? (
            <>
              <p className="selection-panel__result-body" role="status">
                {t('selection.providerSetup')}
              </p>
              <div className="selection-panel__result-actions">
                <button
                  type="button"
                  className="selection-panel__result-button"
                  onClick={() => void runQuick(quick.kind, quick.targetLang)}
                  data-selection-result-action="retry"
                >
                  {t('selection.retry')}
                </button>
              </div>
            </>
          ) : null}

          {quick.status === 'error' ? (
            <>
              <p
                className="selection-panel__result-body selection-panel__result-body--error"
                role="alert"
              >
                {quick.error || t('selection.quickFailed')}
              </p>
              {hosted && quick.errorStatus === 429 ? null : (
                <div className="selection-panel__result-actions">
                  <button
                    type="button"
                    className="selection-panel__result-button"
                    onClick={() => void runQuick(quick.kind, quick.targetLang)}
                    data-selection-result-action="retry"
                  >
                    {t('selection.retry')}
                  </button>
                </div>
              )}
            </>
          ) : null}

          {quick.status === 'ready' && quickResult ? (
            <>
              <p className="selection-panel__answer" dir="auto">
                {primary || t('selection.emptyAnswer')}
              </p>

              {secondary ? (
                <p className="selection-panel__secondary" dir="auto">
                  <span className="selection-panel__section">
                    {quick.kind === 'translate'
                      ? t('selection.defineResult')
                      : t('selection.translateResult')}
                  </span>{' '}
                  {secondary}
                </p>
              ) : null}

              {quickResult.examples.length > 0 ? (
                <div className="selection-panel__examples-block">
                  <p className="selection-panel__section">{t('selection.examples')}</p>
                  <ul className="selection-panel__examples">
                    {quickResult.examples.slice(0, 4).map((example, index) => (
                      <li key={`${index}:${example.source}`} dir="auto">
                        <span>{example.source}</span>
                        <span aria-hidden="true"> → </span>
                        <span>{example.target}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {quickResult.registerNote?.trim() ? (
                <p className="selection-panel__note" dir="auto">
                  <span className="selection-panel__section">{t('selection.registerNote')}</span>{' '}
                  {quickResult.registerNote}
                </p>
              ) : null}

              {quickResult.uncertain ? (
                <p className="selection-panel__uncertain" role="note">
                  {t('selection.uncertain')}
                </p>
              ) : null}

              <p className="selection-panel__result-meta">
                <span
                  className="selection-panel__fast"
                  title={t('selection.fastTitle')}
                  data-selection-result-fast="true"
                >
                  {t('selection.fast')}
                </span>
                <span title={t('selection.latencyTitle')}>
                  {formatLatency(quickResult.latencyMs)}
                </span>
                {quickResult.cached ? <span>{t('selection.cached')}</span> : null}
              </p>

              {hosted ? (
                <div className="selection-panel__usage">
                  <UsageMeter kind="quick" variant="selection" />
                </div>
              ) : null}

              <div className="selection-panel__result-actions">
                <button
                  type="button"
                  className="selection-panel__result-button"
                  onClick={() => void copyQuickResult()}
                  data-selection-result-action="copy"
                  data-copied={resultCopied ? 'true' : 'false'}
                >
                  {resultCopied ? t('selection.copied') : t('selection.copy')}
                </button>
                <button
                  type="button"
                  className="selection-panel__result-button"
                  onClick={() => void saveQuickAsNote()}
                  disabled={savingNote || quick.saved}
                  data-selection-result-action="save"
                  data-saved={quick.saved ? 'true' : 'false'}
                >
                  {quick.saved
                    ? t('selection.savedToNotes')
                    : savingNote
                      ? t('common.saving')
                      : t('selection.saveAsNote')}
                </button>
                <button
                  type="button"
                  className="selection-panel__result-button"
                  onClick={saveQuickToVocabulary}
                  disabled={
                    !primary ||
                    quick.vocab.status === 'saving' ||
                    quick.vocab.status === 'saved' ||
                    quick.vocab.status === 'existing'
                  }
                  data-selection-result-action="vocabulary"
                  data-selection-vocab-state={quick.vocab.status}
                >
                  {quick.vocab.status === 'saving'
                    ? t('selection.vocabSaving')
                    : quick.vocab.status === 'saved'
                      ? t('selection.vocabSaved')
                      : quick.vocab.status === 'existing'
                        ? t('selection.vocabAlready')
                        : t('selection.saveVocabulary')}
                </button>
                <button
                  type="button"
                  className="selection-panel__result-button"
                  onClick={() => handoffToRail('ask', 'selection-quote-ask')}
                  data-selection-result-action="ask"
                >
                  {t('selection.openInAsk')}
                </button>
              </div>

              {quick.vocab.status === 'error' && quick.vocab.error ? (
                <p
                  className="selection-panel__result-body selection-panel__result-body--error"
                  role="status"
                  data-selection-vocab-error="true"
                >
                  {quick.vocab.error}
                </p>
              ) : null}
            </>
          ) : quick.status === 'error' || quick.status === 'setup' ? (
            <div className="selection-panel__result-actions">
              <button
                type="button"
                className="selection-panel__result-button"
                onClick={() => handoffToRail('ask', 'selection-quote-ask')}
                data-selection-result-action="ask"
              >
                {t('selection.openInAsk')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="selection-panel__actions">
        <button
          type="button"
          className="selection-panel__action"
          onClick={() => handoffToRail('notes', 'new-note')}
          data-selection-action="note"
        >
          <span className="selection-panel__icon" aria-hidden="true">
            <NoteIcon />
          </span>
          <span className="selection-panel__label">{t('selection.note')}</span>
        </button>

        {pdfSelection ? (
          <button
            type="button"
            className="selection-panel__action"
            onClick={() => void saveHighlightAtSelection()}
            disabled={!canHighlight || savingHighlight}
            aria-busy={savingHighlight || undefined}
            aria-describedby={!canHighlight ? highlightHintId : undefined}
            data-selection-action="highlight"
            data-busy={savingHighlight ? 'true' : 'false'}
          >
            <span className="selection-panel__icon" aria-hidden="true">
              <HighlightIcon />
            </span>
            <span className="selection-panel__label">
              {savingHighlight ? t('selection.highlightSaving') : t('selection.highlight')}
            </span>
          </button>
        ) : null}

        <button
          type="button"
          className="selection-panel__action"
          onClick={() => void saveBookmarkAtSelection()}
          disabled={bookmarking}
          aria-busy={bookmarking || undefined}
          data-selection-action="bookmark"
          data-busy={bookmarking ? 'true' : 'false'}
        >
          <span className="selection-panel__icon" aria-hidden="true">
            <BookmarkIcon />
          </span>
          <span className="selection-panel__label">
            {bookmarking ? t('selection.bookmarking') : t('selection.bookmark')}
          </span>
        </button>

        <button
          type="button"
          className="selection-panel__action"
          onClick={() => handoffToRail('ask', 'selection-quote')}
          data-selection-action="ask"
        >
          <span className="selection-panel__icon" aria-hidden="true">
            <AskIcon />
          </span>
          <span className="selection-panel__label">{t('selection.ask')}</span>
        </button>

        <button
          type="button"
          className="selection-panel__action"
          onClick={() => openQuickResult('translate')}
          aria-expanded={resultKind === 'translate'}
          aria-controls={resultKind === 'translate' ? resultId : undefined}
          data-selection-action="translate"
          data-active={resultKind === 'translate' ? 'true' : undefined}
        >
          <span className="selection-panel__icon" aria-hidden="true">
            <TranslateIcon />
          </span>
          <span className="selection-panel__label">{t('selection.translate')}</span>
        </button>

        <button
          type="button"
          className="selection-panel__action"
          onClick={() => openQuickResult('define')}
          aria-expanded={resultKind === 'define'}
          aria-controls={resultKind === 'define' ? resultId : undefined}
          data-selection-action="define"
          data-active={resultKind === 'define' ? 'true' : undefined}
        >
          <span className="selection-panel__icon" aria-hidden="true">
            <DefineIcon />
          </span>
          <span className="selection-panel__label">{t('selection.define')}</span>
        </button>

        <button
          type="button"
          className="selection-panel__action"
          onClick={() => void copySelection()}
          data-selection-action="copy"
          data-copied={copied ? 'true' : 'false'}
        >
          <span className="selection-panel__icon" aria-hidden="true">
            <CopyIcon />
          </span>
          <span className="selection-panel__label">
            {copied ? t('selection.copied') : t('selection.copy')}
          </span>
        </button>
      </div>

      {pdfSelection && !canHighlight && highlightHint ? (
        <p
          className="selection-panel__hint"
          id={highlightHintId}
          data-selection-highlight-hint="true"
        >
          {highlightHint}
        </p>
      ) : null}

      {feedback ? (
        <p
          className={`selection-panel__feedback selection-panel__feedback--${feedback.tone}`}
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          data-selection-feedback={feedback.tone}
        >
          {feedback.message}
        </p>
      ) : null}

      {copied ? (
        <p className="visually-hidden" role="status">
          {t('a11y.selectionCopied')}
        </p>
      ) : null}
      </section>
    </>
  );
}
