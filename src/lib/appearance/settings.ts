/**
 * Appearance persistence: one global default, one optional per-book override.
 *
 * Rows live in the `settings` store, keyed by `key` (see db/schema.ts):
 *   settings['appearance']             → global default
 *   settings['appearance:<bookId>']    → override for one book
 *
 * Resolution on open: per-book override wins, else the global default, else
 * DEFAULT_APPEARANCE. A per-book row is only written when the panel is changed
 * while a book is open; "Use for all books" writes the global row and removes
 * the override.
 *
 * A localStorage mirror (`rr:appearance[:<id>]`) makes the first paint
 * synchronous; IndexedDB remains the source of truth (see below).
 *
 * No browser APIs at module scope: `db/index.ts` opens IndexedDB lazily.
 */
import type { Appearance } from '../contracts';
import { del, get, put, type SettingRecord } from '../db';
import { defaultAppearanceForViewport, normalizeAppearance } from './resolve';

export const GLOBAL_APPEARANCE_KEY = 'appearance';

export type AppearanceSource = 'book' | 'global' | 'default';

export interface ResolvedAppearance {
  appearance: Appearance;
  source: AppearanceSource;
}

/** Every write, so a second controller (the top-bar scale) stays in step. */
export interface AppearanceChange {
  key: string;
  /** Null when a per-book override was removed. */
  appearance: Appearance | null;
}

const appearanceListeners = new Set<(change: AppearanceChange) => void>();

export function subscribeAppearance(
  listener: (change: AppearanceChange) => void,
): () => void {
  appearanceListeners.add(listener);
  return () => {
    appearanceListeners.delete(listener);
  };
}

function emitAppearance(change: AppearanceChange): void {
  for (const listener of Array.from(appearanceListeners)) {
    try {
      listener(change);
    } catch {
      // A broken subscriber must not stop the write or the other listeners.
    }
  }
}

/** `appearance:<id>` for a book, or the global key when no book is open. */
export function appearanceKey(bookId?: string | null): string {
  return bookId ? `${GLOBAL_APPEARANCE_KEY}:${bookId}` : GLOBAL_APPEARANCE_KEY;
}

/* ------------------------------------------------------------------ */
/* Synchronous mirror                                                  */
/* ------------------------------------------------------------------ */

/**
 * IndexedDB is async, so a first render that waits for it shows nothing (or,
 * worse, a default). Every successful read/write also mirrors the appearance in
 * localStorage, which lets `useAppearance` paint the last persisted value
 * synchronously and reconcile with IDB a moment later. IndexedDB stays the
 * source of truth: the cache is only a hint and is overwritten on every load.
 */
const CACHE_PREFIX = 'rr:';

function cacheKeyFor(settingKey: string): string {
  return `${CACHE_PREFIX}${settingKey}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCache(key: string): Appearance | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(cacheKeyFor(key));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? normalizeAppearance(parsed) : null;
  } catch {
    return null;
  }
}

function writeCache(key: string, appearance: Appearance): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(cacheKeyFor(key), JSON.stringify(appearance));
  } catch {
    // Private mode or quota: the IDB row is still authoritative.
  }
}

function clearCache(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(cacheKeyFor(key));
  } catch {
    // Nothing to release.
  }
}

/** Last persisted appearance for a synchronous first paint, if any. */
export function readCachedAppearance(bookId?: string | null): ResolvedAppearance | null {
  if (bookId) {
    const book = readCache(appearanceKey(bookId));
    if (book) return { appearance: book, source: 'book' };
  }

  const global = readCache(GLOBAL_APPEARANCE_KEY);
  if (global) return { appearance: global, source: 'global' };

  return null;
}

async function readAppearance(key: string): Promise<Appearance | null> {
  try {
    const row = await get('settings', key);
    if (!row || !isRecord(row.value)) return null;
    const normalized = normalizeAppearance(row.value);
    writeCache(key, normalized);
    return normalized;
  } catch (error) {
    // Storage can be unavailable (private mode, blocked IDB). The panel still
    // renders and applies defaults; saving reports the failure separately.
    console.warn(`[reading-room] Could not read settings['${key}'].`, error);
    return null;
  }
}

export function loadGlobalAppearance(): Promise<Appearance | null> {
  return readAppearance(GLOBAL_APPEARANCE_KEY);
}

export function loadBookAppearance(bookId: string): Promise<Appearance | null> {
  if (!bookId) return Promise.resolve(null);
  return readAppearance(appearanceKey(bookId));
}

/**
 * Resolve what the reader should use for this book. Never throws: a broken row
 * degrades to the next source instead of blanking the panel.
 */
export async function resolveAppearance(bookId?: string | null): Promise<ResolvedAppearance> {
  if (bookId) {
    const book = await loadBookAppearance(bookId);
    if (book) return { appearance: book, source: 'book' };
  }

  const global = await loadGlobalAppearance();
  if (global) return { appearance: global, source: 'global' };

  return { appearance: defaultAppearanceForViewport(), source: 'default' };
}

async function writeAppearance(key: string, appearance: Appearance): Promise<void> {
  const normalized = normalizeAppearance(appearance);
  const row: SettingRecord<Appearance> = {
    key,
    value: normalized,
    updatedAt: Date.now(),
  };
  await put('settings', row);
  writeCache(key, normalized);
  emitAppearance({ key, appearance: normalized });
}

/** Write the global default. Throws if IndexedDB refuses the write. */
export function saveGlobalAppearance(appearance: Appearance): Promise<void> {
  return writeAppearance(GLOBAL_APPEARANCE_KEY, appearance);
}

/** Write the override for one book. Throws if IndexedDB refuses the write. */
export function saveBookAppearance(bookId: string, appearance: Appearance): Promise<void> {
  if (!bookId) return Promise.reject(new Error('A book id is required for a per-book override.'));
  return writeAppearance(appearanceKey(bookId), appearance);
}

/**
 * Drop the per-book override, so the book falls back to the global default.
 * Deleting a row that does not exist is a no-op in IndexedDB.
 */
export function clearBookAppearance(bookId: string): Promise<void> {
  if (!bookId) return Promise.resolve();
  const key = appearanceKey(bookId);
  return del('settings', key).then(() => {
    clearCache(key);
    emitAppearance({ key, appearance: null });
  });
}
