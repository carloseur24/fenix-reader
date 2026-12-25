/**
 * Local MVH store backed by the existing IndexedDB `settings` store.
 *
 * One state row at `mvh:state` holds the profile, today's ledger, streak and
 * per-book high-water marks. Reads and writes are serialized in memory so a
 * rapid page-turn burst cannot lose a delta to an out-of-order IndexedDB put.
 *
 * This module is intentionally local-first:
 * - no auth or network call is made;
 * - a storage failure only logs a warning and keeps the session working;
 * - `window` is touched only behind `typeof window` guards for milestone UI.
 */
import { get, put } from '../db';
import {
  applyProgress,
  createMvhState,
  normalizeMvhState,
  normalizeProfile,
  summarizeMvh,
} from './habit';
import type {
  MvhMilestoneDetail,
  MvhProfile,
  MvhProgressEvent,
  MvhProgressResult,
  MvhSnapshot,
  MvhState,
  MvhSummary,
} from './types';

export const MVH_STATE_KEY = 'mvh:state';
export const MVH_CHANGED_EVENT = 'fenix:mvh-changed';
export const MVH_MILESTONE_EVENT = 'fenix:mvh-milestone';
export const MVH_EDIT_EVENT = 'fenix:mvh-edit';

const listeners = new Set<(snapshot: MvhSnapshot) => void>();
let loadPromise: Promise<MvhSnapshot> | null = null;
let writeChain: Promise<unknown> = Promise.resolve();
let snapshot: MvhSnapshot = {
  loaded: false,
  state: createMvhState(),
};

/** Static server snapshot for `useSyncExternalStore` hydration. */
export const SERVER_MVH_SNAPSHOT: MvhSnapshot = Object.freeze({
  loaded: false,
  state: Object.freeze(createMvhState(0)) as MvhState,
});

function isSnapshot(value: unknown): value is MvhSnapshot {
  return value !== null && typeof value === 'object' && 'state' in value;
}

function emit(snapshotToEmit: MvhSnapshot): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(snapshotToEmit);
    } catch {
      // A broken subscriber must not stop the store or other subscribers.
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent<MvhSnapshot>(MVH_CHANGED_EVENT, { detail: snapshotToEmit }),
      );
    } catch {
      // Cross-island notifications are best-effort.
    }
  }
}

function setSnapshot(next: MvhSnapshot, notify = true): MvhSnapshot {
  snapshot = next;
  if (notify) emit(next);
  return snapshot;
}

export function getMvhSnapshot(): MvhSnapshot {
  return snapshot;
}

export function getMvhState(): MvhState {
  return snapshot.state;
}

export function subscribeMvh(listener: (snapshot: MvhSnapshot) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Subscribe to another island's state copy; harmless when the module is shared. */
function onWindowChanged(event: Event): void {
  const detail = (event as CustomEvent<unknown>).detail;
  if (!isSnapshot(detail)) return;
  if (detail.state === snapshot.state) return;
  snapshot = detail;
  emit(snapshot);
}

if (typeof window !== 'undefined') {
  window.addEventListener(MVH_CHANGED_EVENT, onWindowChanged);
}

async function persistState(state: MvhState): Promise<void> {
  try {
    await put('settings', {
      key: MVH_STATE_KEY,
      value: state,
      updatedAt: state.updatedAt,
    });
  } catch (error) {
    // A full quota or private mode must never stop the reader from turning a
    // page; the in-memory session still tracks today's habit.
    console.warn('[mvh] Could not save the local reading habit state.', error);
  }
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = writeChain.then(task, task);
  writeChain = run.catch(() => undefined);
  return run;
}

/** Load once from IndexedDB, normalize and roll the local day if needed. */
export function loadMvh(): Promise<MvhSnapshot> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let raw: unknown;
    try {
      const row = await get('settings', MVH_STATE_KEY);
      raw = row?.value;
    } catch (error) {
      console.warn('[mvh] Could not read the local reading habit state.', error);
    }
    const state = normalizeMvhState(raw, Date.now());
    return setSnapshot({ loaded: true, state });
  })().catch((error: unknown) => {
    console.warn('[mvh] Could not initialize the local reading habit state.', error);
    return setSnapshot({ loaded: true, state: createMvhState() });
  });
  return loadPromise;
}

function notifyMilestone(detail: MvhMilestoneDetail): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent<MvhMilestoneDetail>(MVH_MILESTONE_EVENT, { detail }),
    );
  } catch {
    // A missing custom-event support must not fail the page turn.
  }
}

export function onMvhMilestone(
  handler: (detail: MvhMilestoneDetail) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<MvhMilestoneDetail>).detail;
    if (detail && (detail.kind === 'floor' || detail.kind === 'target')) {
      handler(detail);
    }
  };
  window.addEventListener(MVH_MILESTONE_EVENT, listener);
  return () => window.removeEventListener(MVH_MILESTONE_EVENT, listener);
}

/** Request the profile sheet from any island (status chip → host). */
export function requestMvhEdit(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(MVH_EDIT_EVENT));
}

export function onMvhEditRequest(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(MVH_EDIT_EVENT, handler);
  return () => window.removeEventListener(MVH_EDIT_EVENT, handler);
}

/** Save floor/target/reminder from onboarding or the edit sheet. */
export function saveMvhProfile(partial: Partial<MvhProfile>): Promise<MvhSnapshot> {
  return loadMvh().then(() =>
    enqueue(async () => {
      const now = Date.now();
      const current = normalizeMvhState(snapshot.state, now);
      const profile = normalizeProfile({ ...current.profile, ...partial });
      const state: MvhState = {
        ...current,
        profile,
        updatedAt: now,
      };
      setSnapshot({ loaded: true, state });
      await persistState(state);
      return snapshot;
    }),
  );
}

/**
 * Record one reader progress report. Never rejects into the reader; a failed
 * write still leaves the in-memory state and milestone event usable.
 */
export function recordMvhProgress(event: MvhProgressEvent): Promise<MvhProgressResult | null> {
  return loadMvh()
    .then(() =>
      enqueue(async () => {
        const now = event.at ?? Date.now();
        const result = applyProgress(snapshot.state, event, now);
        setSnapshot({ loaded: true, state: result.state });
        await persistState(result.state);

        const summary = summarizeMvh(result.state, now);
        if (result.floorUnlocked) {
          notifyMilestone({
            kind: 'floor',
            dayKey: summary.dayKey,
            pagesRead: summary.pagesToday,
            floorPages: summary.floorPages,
            targetPages: summary.targetPages,
            streak: summary.streak,
          });
        }
        if (result.targetUnlocked) {
          notifyMilestone({
            kind: 'target',
            dayKey: summary.dayKey,
            pagesRead: summary.pagesToday,
            floorPages: summary.floorPages,
            targetPages: summary.targetPages,
            streak: summary.streak,
          });
        }
        return result;
      }),
    )
    .catch((error: unknown) => {
      console.warn('[mvh] Could not record reading progress.', error);
      return null;
    });
}

/** Convenience selector used by components/hooks. */
export function getMvhSummary(now: number = Date.now()): MvhSummary {
  return summarizeMvh(snapshot.state, now);
}

/**
 * Reset module state for unit tests. Production code never calls this.
 */
export async function resetMvhStoreForTests(): Promise<void> {
  loadPromise = null;
  writeChain = Promise.resolve();
  snapshot = { loaded: false, state: createMvhState() };
  listeners.clear();
}
