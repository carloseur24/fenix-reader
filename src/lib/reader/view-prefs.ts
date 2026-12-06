/**
 * Reader layout preferences shared by every format.
 *
 * The reader offers three independent choices:
 *
 *   direction — the swipe/scroll gesture that turns a page
 *   flow      — fixed pages or continuous scrolling
 *   spread    — one page or two pages at a time
 *
 * They live in the same `settings` store as appearance and progress, under
 * `settings['reader:view']`, so a reload restores them exactly like the theme.
 * The module deliberately owns the type: `ReaderHandle`, `Appearance` and the
 * schema stay untouched. Adding these fields to a frozen record would be a
 * contract bump for a display preference.
 *
 * The stored shape changed when flow and direction became independent. Old
 * rows used `flow: 'horizontal' | 'vertical'` to mean both. `normalize` reads
 * that shape and maps it to the new one, so an upgrade keeps the reader's
 * previous choice instead of silently resetting it.
 *
 * One in-memory snapshot plus an emitter keeps the shell panel and every live
 * reader from diverging: `saveViewPrefs()` writes IDB and notifies every
 * subscriber, and each reader rebuilds or repaints around its current page on
 * that signal. No browser API touches module scope; Astro imports this during
 * the build.
 */
import { get, put } from '../db';

export const VIEW_PREFS_KEY = 'reader:view';

export type ReaderDirection = 'horizontal' | 'vertical';
export type ReaderFlow = 'fixed' | 'continuous';
export type ReaderSpread = 1 | 2;

export interface ViewPrefs {
  direction: ReaderDirection;
  flow: ReaderFlow;
  spread: ReaderSpread;
}

export const DEFAULT_VIEW_PREFS: ViewPrefs = {
  direction: 'horizontal',
  flow: 'fixed',
  spread: 1,
};

/** Narrower than this, a "two page" spread silently becomes one page. */
export const TWO_PAGE_MIN_WIDTH = 900;

let current: ViewPrefs = { ...DEFAULT_VIEW_PREFS };
/** Guards a slow load from overwriting a newer save in the same session. */
let revision = 0;
const listeners = new Set<(prefs: ViewPrefs) => void>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read either the current shape or the legacy `{ flow: 'horizontal' |
 * 'vertical', spread }` row. Unknown fields and broken JSON fall back to the
 * defaults, never to a partial object.
 */
export function normalizeViewPrefs(raw: unknown): ViewPrefs {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return { ...DEFAULT_VIEW_PREFS };
    }
  }
  if (!isRecord(value)) return { ...DEFAULT_VIEW_PREFS };

  // Legacy rows used the flow field for the layout axis.
  const legacyDirection: ReaderDirection | null =
    value.flow === 'vertical' ? 'vertical' : value.flow === 'horizontal' ? 'horizontal' : null;

  const flow: ReaderFlow =
    value.flow === 'continuous' || value.flow === 'fixed'
      ? value.flow
      : legacyDirection === 'vertical'
        ? 'continuous'
        : legacyDirection === 'horizontal'
          ? 'fixed'
          : DEFAULT_VIEW_PREFS.flow;

  const direction: ReaderDirection =
    value.direction === 'vertical' || value.direction === 'horizontal'
      ? value.direction
      : (legacyDirection ?? DEFAULT_VIEW_PREFS.direction);

  const spread: ReaderSpread = value.spread === 2 || value.spread === '2' ? 2 : 1;

  return { direction, flow, spread };
}

function same(a: ViewPrefs, b: ViewPrefs | null): boolean {
  return (
    b !== null &&
    a.direction === b.direction &&
    a.flow === b.flow &&
    a.spread === b.spread
  );
}

function emit(next: ViewPrefs): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(next);
    } catch {
      // A broken subscriber must not stop the others or the write.
    }
  }
}

/** Synchronous snapshot for first paint and for a reader's boot path. */
export function getViewPrefs(): ViewPrefs {
  return current;
}

export function subscribeViewPrefs(listener: (prefs: ViewPrefs) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Last persisted layout, or the defaults when nothing valid is stored. */
export async function loadViewPrefs(): Promise<ViewPrefs> {
  const startedAt = revision;
  try {
    const row = await get('settings', VIEW_PREFS_KEY);
    if (revision !== startedAt) return current;
    const next = normalizeViewPrefs(row?.value);
    if (!same(next, current)) {
      current = next;
      emit(next);
    }
  } catch {
    // Missing or unreadable storage: the session still works with defaults.
  }
  return current;
}

/**
 * Merge and persist one or more fields. The snapshot updates before the write
 * so every reader and panel reacts in the same turn; a failed IndexedDB write
 * leaves the current session working (the next save retries).
 */
export async function saveViewPrefs(partial: Partial<ViewPrefs>): Promise<ViewPrefs> {
  const next = normalizeViewPrefs({ ...current, ...partial });
  if (!same(next, current)) {
    revision += 1;
    current = next;
    emit(next);
  }
  try {
    await put('settings', {
      key: VIEW_PREFS_KEY,
      value: next,
      updatedAt: Date.now(),
    });
  } catch {
    // Private mode or a full quota: keep the in-memory preference.
  }
  return current;
}
