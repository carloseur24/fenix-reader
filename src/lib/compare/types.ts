/**
 * The compare-mode contract.
 *
 * A compare set is the route book plus one or two companions named in
 * `?compare=`. These types are the only shared vocabulary between the URL
 * parser, the pane shell and the linked-movement store; the reader page and the
 * pane adapters code against them, not against each other.
 *
 * No browser API at module scope: this file is safe to import from SSR code.
 */

/** Two books is the smallest comparison; three is the maximum. */
export const COMPARE_MIN_BOOKS = 2;
export const COMPARE_MAX_BOOKS = 3;

/** The query parameter that carries the companion book ids. */
export const COMPARE_QUERY_PARAM = 'compare';

/** Book formats a pane can host. Markdown-derived books read as EPUB. */
export type ComparePaneKind = 'epub' | 'pdf';

/**
 * One resolved compare set.
 *
 * `primaryId` is the book in `/read/<id>`; it keeps the normal reader chrome.
 * `ids` are the companions from the query, in URL order and never including the
 * primary. A valid set has one or two companions (two or three books total).
 */
export interface CompareSet {
  primaryId: string;
  ids: string[];
}

/**
 * What a mounted pane publishes to the compare workspace.
 *
 * Progress is normalized 0–1 so an EPUB and a PDF can share one coordinate
 * system: a page in a PDF maps to the nearest percentage of an EPUB, never to
 * a matching page number. Implementations must clamp both directions and keep
 * the mapping monotonic.
 */
export interface ComparePaneHandle {
  bookId: string;
  kind: ComparePaneKind;
  /** Current normalized progress, clamped to 0–1. */
  getFraction(): number;
  /** Move to a normalized position; ignored until the pane is ready. */
  goToFraction(fraction: number): Promise<void>;
  /** Human-readable chapter/page label for the pane header. */
  getLabel(): string;
  /** True once the format engine can accept a jump. */
  isReady(): boolean;
}

/**
 * The linked-movement store state.
 *
 * `sourceId` names the pane whose user interaction produced the current
 * broadcast. `suppressUntil` is a timestamp guard: a pane that was moved by the
 * store must not echo that movement back. `lastFraction` is the last value
 * broadcast, used to catch a not-ready follower up when it becomes ready.
 */
export interface CompareSyncState {
  linked: boolean;
  sourceId: string | null;
  suppressUntil: number;
  lastFraction: number;
}

/** Linked movement starts on, per the compare spec. */
export const DEFAULT_COMPARE_SYNC_STATE: CompareSyncState = {
  linked: true,
  sourceId: null,
  suppressUntil: 0,
  lastFraction: 0,
};

/** Only the toolbar preference is persisted; the book set stays in the URL. */
export const COMPARE_LINKED_STORAGE_KEY = 'rr:compare-linked';
