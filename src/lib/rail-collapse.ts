/**
 * Desktop study-rail collapse state.
 *
 * The state lives on `<html class="rail-collapsed">` so AppShell can restore it
 * before paint (no flash of an open rail on reload) and so CSS owns every
 * visual consequence. This module is the single writer: the rail seam in
 * AppShell, the rail header button and the Ctrl/Cmd+B shortcut all call
 * `setRailCollapsed`, and everyone who cares listens to `RAIL_COLLAPSED_EVENT`.
 *
 * No browser API at module scope: `document` is touched only inside functions,
 * and only behind a guard, so an SSR render of the React islands is safe.
 */
import { RAIL_COLLAPSED_STORAGE_KEY } from './contracts';

/** Fired on `<html>` after the class and the stored flag have been updated. */
export const RAIL_COLLAPSED_EVENT = 'rr:rail-collapsed';

/** The width at which the rail is a column instead of a full-height sheet. */
export const RAIL_DESKTOP_QUERY = '(min-width: 1024px)';

export function isRailCollapsed(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('rail-collapsed');
}

/**
 * Collapse or restore the rail and remember the choice.
 *
 * A no-op when the state already matches, so callers can be idempotent without
 * re-painting the seam or re-rendering React.
 */
export function setRailCollapsed(next: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (root.classList.contains('rail-collapsed') === next) return;

  root.classList.toggle('rail-collapsed', next);

  try {
    if (typeof localStorage !== 'undefined') {
      if (next) localStorage.setItem(RAIL_COLLAPSED_STORAGE_KEY, '1');
      else localStorage.removeItem(RAIL_COLLAPSED_STORAGE_KEY);
    }
  } catch {
    // Private mode: the state still holds for this session.
  }

  root.dispatchEvent(
    new CustomEvent<{ collapsed: boolean }>(RAIL_COLLAPSED_EVENT, {
      detail: { collapsed: next },
    }),
  );
}

export function toggleRailCollapsed(): void {
  setRailCollapsed(!isRailCollapsed());
}

/**
 * Subscribe for `useSyncExternalStore`. The custom event is the only signal:
 * nothing else in the app writes the class, so there is no MutationObserver to
 * pay for on every unrelated `<html>` attribute change.
 */
export function subscribeRailCollapsed(listener: () => void): () => void {
  if (typeof document === 'undefined') return () => undefined;

  const root = document.documentElement;
  const handler = () => listener();
  root.addEventListener(RAIL_COLLAPSED_EVENT, handler);

  return () => {
    root.removeEventListener(RAIL_COLLAPSED_EVENT, handler);
  };
}
