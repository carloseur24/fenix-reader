/**
 * Tiny framework-free store for the study rail.
 *
 * It owns four things the shell needs:
 *  - which of the four study views is selected (`ask` | `notes` | `bookmarks` |
 *    `listen`),
 *  - a transient focus target for cross-feature jumps (`{ view, id?, intent?,
 *    selection? }`),
 *  - the book scope kept for the reader/shelf compatibility path,
 *  - the shelf options `Library.tsx` and `Reader.tsx` still publish.
 *
 * React reads it with `useSyncExternalStore` (see StudyRail/StudyShell); plain
 * modules can write to it without importing React.
 *
 * Only `view` and `bookId` are persisted. `focus` is deliberately transient:
 * it points at a row in a view, not at a durable preference.
 *
 * No browser API at module scope: localStorage is touched only inside
 * functions, and only behind a guard.
 */

import type { SelectionQuote } from '../../lib/contracts';

export type RailView = 'ask' | 'notes' | 'bookmarks' | 'listen';

/** Tab order used by StudyNav's roving tabindex and Home/End keys. */
export const RAIL_VIEWS: readonly RailView[] = ['ask', 'notes', 'bookmarks', 'listen'];

export interface RailFocus {
  view: RailView;
  /** Artifact id (`note_…` / `bm_…`) the target view should open. */
  id?: string;
  /** Cross-feature hint, e.g. `explain-passage` or `quiz-notes`. */
  intent?: string;
  /**
   * A transient text selection carried across islands. `notes` + `new-note`
   * opens the composer prefilled; `ask` + `selection-quote` is the Ask chip
   * hand-off. The quote is already normalised and capped by the selection
   * parser, and is never persisted with the rail state.
   */
  selection?: SelectionQuote;
}

export interface RailBookOption {
  id: string;
  title: string;
}

export interface RailState {
  view: RailView;
  /** `all` or a BookRecord id. Kept for Library/Reader compatibility. */
  bookId: string;
  books: RailBookOption[];
  /** Transient; never written to localStorage. */
  focus: RailFocus | null;
}

const STORAGE_KEY = 'rr:rail';

const DEFAULT_STATE: RailState = {
  view: 'ask',
  bookId: 'all',
  books: [],
  focus: null,
};

let state: RailState = DEFAULT_STATE;
let hydrated = false;
const listeners = new Set<() => void>();

export function getRailState(): RailState {
  return state;
}

export function subscribeRail(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(): void {
  for (const listener of listeners) listener();
}

function persist(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ view: state.view, bookId: state.bookId }));
  } catch {
    // Private mode or a full quota: the rail still works for this session.
  }
}

function isRailView(value: unknown): value is RailView {
  return value === 'ask' || value === 'notes' || value === 'bookmarks' || value === 'listen';
}

/**
 * Old builds stored a `tab` of `chat` | `listen`. A stored `chat` migrates to
 * `ask`; anything unknown falls back to the default view instead of trapping
 * the rail.
 */
function normalizeView(value: unknown): RailView {
  if (value === 'chat') return 'ask';
  return isRailView(value) ? value : 'ask';
}

/** Read the last view/scope once, on mount. Safe to call repeatedly. */
export function hydrateRail(): void {
  if (hydrated) return;
  hydrated = true;
  if (typeof localStorage === 'undefined') return;

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { view?: unknown; tab?: unknown; bookId?: unknown };
    const view = normalizeView(parsed.view ?? parsed.tab);
    const bookId = typeof parsed.bookId === 'string' && parsed.bookId ? parsed.bookId : 'all';
    if (view === state.view && bookId === state.bookId) return;
    state = { ...state, view, bookId };
    emit();
  } catch {
    // Corrupt value: fall back to defaults rather than trapping the rail.
  }
}

/** Manual navigation (tabs, Listen button): a pending focus target is stale. */
export function setRailView(view: RailView): void {
  if (state.view === view && state.focus === null) return;
  state = { ...state, view, focus: null };
  persist();
  emit();
}

/** Cross-feature jump: switch view and remember what should be opened there. */
export function setRailFocus(focus: RailFocus): void {
  state = { ...state, view: focus.view, focus };
  persist();
  emit();
}

export function clearRailFocus(): void {
  if (state.focus === null) return;
  state = { ...state, focus: null };
  emit();
}

/** Kept for `Reader.tsx` and `Library.tsx`; the rail no longer shows a picker. */
export function setRailBookId(bookId: string): void {
  if (state.bookId === bookId) return;
  state = { ...state, bookId };
  persist();
  emit();
}

/** Kept for `Reader.tsx` and `Library.tsx`; the scope outlives the selector. */
export function setRailBooks(books: RailBookOption[]): void {
  state = { ...state, books };
  if (!books.some((book) => book.id === state.bookId)) {
    state = { ...state, bookId: 'all' };
  }
  emit();
}
