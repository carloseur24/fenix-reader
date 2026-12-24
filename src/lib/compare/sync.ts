/**
 * Linked movement for the compare workspace.
 *
 * The reader contract has no progress event: a pane publishes a
 * `ComparePaneHandle`, and the stage samples it on a short interval. A changed
 * fraction makes that pane the source; every other pane whose Follow flag is on
 * receives one `goToFraction`. The store keeps all the policy here so the
 * component stays a renderer:
 *
 *   - any pane can be the source; Follow only controls which panes receive;
 *   - fractions are clamped to 0–1 at the store boundary;
 *   - a pane the store moved is silent until it reaches the target or the
 *     timestamp guard expires, so A → B can never echo back to A;
 *   - the mapping is monotonic (a larger fraction never maps to an earlier
 *     position) and jumps are serialized per pane, so a later broadcast cannot
 *     be overtaken by an earlier one;
 *   - a follower that is not ready keeps only the last fraction and catches up
 *     on the next tick.
 *
 * Only the toolbar preference is persisted, under `rr:compare-linked`. Book
 * positions stay in each book's existing progress row, and this module never
 * writes one: a linked jump is a view change, not a reading choice in the
 * follower.
 *
 * No browser API at module scope: this file is safe to import from SSR code.
 */
import type { ComparePaneHandle, CompareSyncState } from './types';
import {
  COMPARE_LINKED_STORAGE_KEY,
  DEFAULT_COMPARE_SYNC_STATE,
} from './types';

/** How often the stage samples panes; also the resolver for not-ready panes. */
export const COMPARE_SYNC_TICK_MS = 250;

/**
 * 0.05% of a book: below this a sample is noise, not a page movement. Small
 * enough that one page of a 1,000-page PDF (0.1%) still counts as a move.
 */
const FRACTION_EPSILON = 0.0005;

/** How long a store-driven jump keeps its pane from reporting back. */
const DEFAULT_GUARD_MS = 2500;

/** The pane topology as the stage knows it. */
export interface CompareSyncPane {
  id: string;
  /** Whether this pane receives movement from the source. */
  follow: boolean;
}

export interface CompareSyncStoreOptions {
  /** Defaults to on, per the compare spec. */
  linked?: boolean;
  /** Injected clock; unit tests use a fake one. */
  now?: () => number;
  /** Timestamp guard for a store-driven jump. */
  guardMs?: number;
}

interface MovedPane {
  target: number;
  until: number;
}

/** Clamp any input to a usable fraction. NaN is the start of the book. */
export function clampSyncFraction(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * The sync policy and its tiny state machine.
 *
 * It owns no React state and no DOM listener: `CompareStage` calls `report`
 * from a sampling tick and re-renders the toolbar from `sourceId`. Unit tests
 * drive the same methods with mocked handles and a fake clock.
 */
export class CompareSyncStore {
  private state: CompareSyncState;
  private readonly now: () => number;
  private readonly guardMs: number;
  private panes: CompareSyncPane[] = [];
  private handles = new Map<string, ComparePaneHandle>();
  private follows = new Map<string, boolean>();
  /** Last reported fraction per pane; the baseline for "it moved". */
  private lastSeen = new Map<string, number>();
  /** Panes the store is currently moving, and when the guard expires. */
  private moved = new Map<string, MovedPane>();
  /** Latest fraction waiting for a pane that is not ready or still jumping. */
  private pending = new Map<string, number>();
  private jumping = new Set<string>();
  private listeners = new Set<(state: CompareSyncState) => void>();

  constructor(options: CompareSyncStoreOptions = {}) {
    this.state = {
      ...DEFAULT_COMPARE_SYNC_STATE,
      linked: options.linked ?? DEFAULT_COMPARE_SYNC_STATE.linked,
    };
    this.now = options.now ?? (() => Date.now());
    this.guardMs = options.guardMs ?? DEFAULT_GUARD_MS;
  }

  /** A copy, so a caller cannot mutate the guard window or the source. */
  getState(): CompareSyncState {
    return { ...this.state };
  }

  subscribe(listener: (state: CompareSyncState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Replace the pane topology. Handles for removed panes are dropped so a
   * removed book can never receive a queued jump. Called on every tick; it
   * never emits, because a topology refresh is not a movement.
   */
  setPanes(panes: readonly CompareSyncPane[]): void {
    const ids = new Set<string>();
    this.panes = panes.map((pane) => ({
      id: pane.id,
      follow: pane.follow !== false,
    }));
    for (const pane of this.panes) {
      ids.add(pane.id);
      this.follows.set(pane.id, pane.follow);
    }

    for (const id of [...this.follows.keys()]) {
      if (!ids.has(id)) this.follows.delete(id);
    }
    for (const id of [...this.handles.keys()]) {
      if (!ids.has(id)) this.handles.delete(id);
    }
    for (const id of [...this.lastSeen.keys()]) {
      if (!ids.has(id)) this.lastSeen.delete(id);
    }
    for (const id of [...this.moved.keys()]) {
      if (!ids.has(id)) this.moved.delete(id);
    }
    for (const id of [...this.pending.keys()]) {
      if (!ids.has(id)) this.pending.delete(id);
    }

    if (this.state.sourceId && !ids.has(this.state.sourceId)) {
      this.state.sourceId = null;
      this.state.lastFraction = 0;
    }
  }

  /** Attach or detach one pane's live handle. */
  setHandle(bookId: string, handle: ComparePaneHandle | null): void {
    if (!handle || handle.bookId !== bookId) {
      this.handles.delete(bookId);
      return;
    }
    this.handles.set(bookId, handle);
  }

  /**
   * Sample one pane.
   *
   * Returns the fraction that was broadcast, or null when the sample was a
   * seed (first observation), an echo of a store-driven jump, noise, or linked
   * movement was off. A user movement still records the source while linked is
   * off, so re-enabling the switch snaps to the pane the reader last used.
   */
  report(bookId: string, fraction?: number): number | null {
    const handle = this.handles.get(bookId);
    if (!handle) return null;

    let ready = false;
    try {
      ready = handle.isReady();
    } catch {
      ready = false;
    }
    if (!ready) return null;

    let value: number;
    if (typeof fraction === 'number') {
      value = clampSyncFraction(fraction);
    } else {
      try {
        value = clampSyncFraction(handle.getFraction());
      } catch {
        return null;
      }
    }

    const previous = this.lastSeen.get(bookId);
    this.lastSeen.set(bookId, value);

    // A pane the store moved is silent until it reaches the target or the
    // timestamp guard expires. A slow display (large text at 200% zoom) can
    // outlast that guard, so an in-flight jump (`jumping`) must gate this too:
    // otherwise the mid-jump fraction looks like a fresh user move and the
    // panes ping-pong for a second before they settle.
    const moved = this.moved.get(bookId);
    const jumping = this.jumping.has(bookId);
    if (moved || jumping) {
      if (
        moved &&
        !jumping &&
        (Math.abs(value - moved.target) <= FRACTION_EPSILON ||
          this.now() >= moved.until)
      ) {
        this.moved.delete(bookId);
      }
      return null;
    }

    if (previous === undefined) return null;
    if (Math.abs(value - previous) < FRACTION_EPSILON) return null;

    this.state.sourceId = bookId;

    if (!this.state.linked) {
      this.emit();
      return null;
    }

    this.broadcast(bookId, value);
    return value;
  }

  /**
   * Followers whose engine became ready catch up to the last broadcast. The
   * source is sampled too: with no progress event, this tick is the only
   * interaction signal.
   */
  tick(): void {
    const now = this.now();

    // Sample first: a fresh source movement replaces a queued target before a
    // slow follower is woken, so it never trails one beat behind.
    for (const pane of this.panes) this.report(pane.id);

    for (const [bookId, fraction] of [...this.pending]) {
      const handle = this.handles.get(bookId);
      if (!handle || this.jumping.has(bookId)) continue;

      let ready = false;
      try {
        ready = handle.isReady();
      } catch {
        ready = false;
      }
      if (!ready) continue;

      this.pending.delete(bookId);
      this.applyTo(bookId, fraction, now);
    }

    for (const [bookId, moved] of [...this.moved]) {
      if (now >= moved.until) this.moved.delete(bookId);
    }
  }

  /**
   * Turn linked movement on or off. Off keeps every position and drops queued
   * jumps; on snaps every follower to the source once. The fallback source is
   * the primary pane for a workspace that has not broadcast yet.
   */
  setLinked(linked: boolean, fallbackSourceId?: string): void {
    if (this.state.linked === linked) return;
    this.state.linked = linked;

    if (!linked) {
      this.pending.clear();
      this.state.suppressUntil = 0;
      this.emit();
      return;
    }

    const sourceId =
      (this.state.sourceId && this.hasPane(this.state.sourceId)
        ? this.state.sourceId
        : null) ??
      (fallbackSourceId && this.hasPane(fallbackSourceId)
        ? fallbackSourceId
        : null) ??
      this.panes[0]?.id ??
      null;

    if (!sourceId) {
      this.emit();
      return;
    }

    const fraction = this.currentFraction(sourceId);
    if (fraction === null) {
      this.emit();
      return;
    }

    this.broadcast(sourceId, fraction);
  }

  /**
   * Flip one pane's Follow flag. Off stops receiving immediately. On snaps
   * that follower to the current source once.
   */
  setFollow(bookId: string, follow: boolean): void {
    this.follows.set(bookId, follow);
    const pane = this.panes.find((entry) => entry.id === bookId);
    if (pane) pane.follow = follow;

    if (!follow) {
      this.pending.delete(bookId);
      this.emit();
      return;
    }

    if (!this.state.linked) {
      this.emit();
      return;
    }

    const sourceId = this.state.sourceId ?? this.panes[0]?.id ?? null;
    if (!sourceId || sourceId === bookId) {
      this.emit();
      return;
    }

    const fraction = this.currentFraction(sourceId);
    if (fraction === null) {
      this.emit();
      return;
    }

    this.applyTo(bookId, fraction);
    this.emit();
  }

  private broadcast(sourceId: string, fraction: number): void {
    const value = clampSyncFraction(fraction);
    const now = this.now();

    this.state.sourceId = sourceId;
    this.state.lastFraction = value;
    // The state keeps the latest guard for the contract; enforcement is per
    // pane (`moved`), so grabbing a follower is never frozen by another pane.
    this.state.suppressUntil = now + this.guardMs;

    for (const pane of this.panes) {
      if (pane.id === sourceId) continue;
      if (!(this.follows.get(pane.id) ?? pane.follow)) {
        this.pending.delete(pane.id);
        continue;
      }
      this.applyTo(pane.id, value, now);
    }

    this.emit();
  }

  /**
   * Queue or start one follower jump. Jumps are serialized per pane: while a
   * display is in flight the latest target waits in `pending`, so a slow EPUB
   * cannot run two `display()` calls at once and cannot land out of order.
   */
  private applyTo(bookId: string, fraction: number, now = this.now()): void {
    const value = clampSyncFraction(fraction);
    const handle = this.handles.get(bookId);

    let ready = false;
    if (handle) {
      try {
        ready = handle.isReady();
      } catch {
        ready = false;
      }
    }
    if (!handle || !ready) {
      this.pending.set(bookId, value);
      return;
    }

    // An in-flight jump has already committed its CFI/page. Queue the newer
    // target even when the pane currently reads close to it: the current
    // fraction may be on its way somewhere else.
    if (this.jumping.has(bookId)) {
      this.pending.set(bookId, value);
      return;
    }

    try {
      if (
        Math.abs(clampSyncFraction(handle.getFraction()) - value) <=
        FRACTION_EPSILON
      ) {
        this.pending.delete(bookId);
        return;
      }
    } catch {
      this.pending.set(bookId, value);
      return;
    }

    this.pending.delete(bookId);
    this.moved.set(bookId, { target: value, until: now + this.guardMs });
    this.jumping.add(bookId);

    const settle = (): void => {
      this.jumping.delete(bookId);
      const queued = this.pending.get(bookId);
      if (queued !== undefined) {
        this.pending.delete(bookId);
        if (this.state.linked) this.applyTo(bookId, queued);
      }
      this.emit();
    };

    try {
      const result = handle.goToFraction(value);
      if (result && typeof result.then === 'function') {
        void result.then(settle, settle);
      } else {
        settle();
      }
    } catch {
      this.moved.delete(bookId);
      settle();
    }
  }

  private currentFraction(bookId: string): number | null {
    const handle = this.handles.get(bookId);
    if (handle) {
      try {
        if (handle.isReady()) return clampSyncFraction(handle.getFraction());
      } catch {
        return null;
      }
    }

    const seen = this.lastSeen.get(bookId);
    return seen === undefined ? null : seen;
  }

  private hasPane(bookId: string): boolean {
    return this.panes.some((pane) => pane.id === bookId);
  }

  private emit(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(snapshot);
      } catch {
        // A throwing subscriber cannot stop the others or the sync loop.
      }
    }
  }
}

/** `localStorage` behind the guards every other preference already uses. */
function linkedStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * The only persisted compare preference, `rr:compare-linked`.
 *
 * Returns null when nothing was stored or storage is unavailable, so the
 * caller can keep the spec default (on).
 */
export function readStoredLinked(
  storage: Storage | null = linkedStorage(),
): boolean | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(COMPARE_LINKED_STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // Private mode: fall back to the default.
  }
  return null;
}

/** Persist the toolbar preference; failure is cosmetic, never blocking. */
export function writeStoredLinked(
  linked: boolean,
  storage: Storage | null = linkedStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(COMPARE_LINKED_STORAGE_KEY, linked ? 'true' : 'false');
  } catch {
    // A full quota or a blocked partition must not break compare.
  }
}
