/**
 * Per-pane compare bindings and the fraction adapters.
 *
 * The global `ReaderHandle` is the single-book contract: one reader per route,
 * consumed by the appearance panel, the player and chat. Compare breaks that
 * assumption — two or three readers are mounted at once — so a pane publishes
 * a `ComparePaneHandle` through a context that only its own subtree can see.
 *
 * The context value is a tiny binding, not the handle itself: the reader
 * mounts below the workspace, so the workspace creates the binding and the
 * reader publishes into it. Phase 3 reads `current()` to drive linked
 * movement; nothing here stores progress or writes a settings row.
 *
 * The fraction helpers are pure and clamp both directions. EPUB uses its
 * generated locations (0–1 percentages); PDF maps page / numPages. A page
 * jump and a CFI jump therefore share one coordinate system without pretending
 * a PDF page equals an EPUB page.
 */
import { createContext, useContext, useEffect } from 'react';
import type { ComparePaneHandle } from './types';

/**
 * Clamp any input to a usable 0–1 fraction. NaN is treated as the start of the
 * book; infinities clamp to their nearest end. Nothing leaks into a jump.
 */
export function clampFraction(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** PDF page (1-based) → normalized progress. One page of 100 is 0.01. */
export function fractionFromPage(page: number, numPages: number): number {
  if (!Number.isFinite(page) || !Number.isFinite(numPages) || numPages < 1) return 0;
  return clampFraction(page / numPages);
}

/** Normalized progress → the nearest 1-based PDF page, clamped to the book. */
export function pageFromFraction(fraction: number, numPages: number): number {
  if (!Number.isFinite(numPages) || numPages < 1) return 1;
  const page = Math.round(clampFraction(fraction) * numPages);
  return Math.min(numPages, Math.max(1, page));
}

/**
 * The per-pane registration slot.
 *
 * A reader publishes its handle for the lifetime of the component; the
 * workspace owns the binding and keeps it for the pane's lifetime. Publishing
 * `null` on unmount is deliberate: a removed pane must not leave a stale
 * handle that linked movement could still call.
 */
export interface ComparePaneBinding {
  /** The book this slot belongs to; a mismatched handle is ignored. */
  readonly bookId: string;
  /** The most recently published handle, or null while loading. */
  current(): ComparePaneHandle | null;
  publish(handle: ComparePaneHandle | null): void;
}

/** One binding per mounted pane, created by the workspace. */
export const ComparePaneContext = createContext<ComparePaneBinding | null>(null);

/**
 * Bindings created by mounted panes, by book id.
 *
 * The compare stage receives pane content as an opaque node, so the workspace
 * creates the binding too deep for the stage to reach through props. This
 * registry is the join point: the stage looks the binding up by id to sample
 * the live handle. It is safe because a page mounts one compare workspace,
 * pane ids are unique inside it, and a re-created binding replaces the old
 * one. It stores no progress and is never written to storage.
 */
const paneBindings = new Map<string, ComparePaneBinding>();

/** Create a stable binding for one pane. */
export function createComparePaneBinding(bookId: string): ComparePaneBinding {
  let handle: ComparePaneHandle | null = null;

  const binding: ComparePaneBinding = {
    bookId,
    current: () => handle,
    publish: (next) => {
      if (next && next.bookId !== bookId) return;
      handle = next;
    },
  };

  paneBindings.set(bookId, binding);
  return binding;
}

/** The live binding for a compare pane, if its reader has rendered. */
export function findComparePaneBinding(bookId: string): ComparePaneBinding | null {
  return paneBindings.get(bookId) ?? null;
}

/** The binding for the pane a reader is mounted in, if any. */
export function useComparePaneBinding(): ComparePaneBinding | null {
  return useContext(ComparePaneContext);
}

/**
 * Publish a reader's handle into its pane binding.
 *
 * Safe in the single-book path: without a provider the hook is a no-op, so the
 * ordinary reader keeps using the frozen global `ReaderHandle`.
 */
export function usePublishComparePane(handle: ComparePaneHandle | null): void {
  const binding = useComparePaneBinding();

  useEffect(() => {
    if (!binding) return;
    binding.publish(handle);
    return () => binding.publish(null);
  }, [binding, handle]);
}
