/**
 * Cross-island artifact refresh.
 *
 * Astro mounts the reader, the rail and the artifacts panel as separate React
 * roots. When the chat writes a note, the panel (a different island) has no
 * way to hear about it through props, so it listens for this window event.
 *
 * The detail is optional and untrusted: the panel only uses it to decide that
 * *something* changed, then re-reads both stores. Listeners must be guarded and
 * removed on unmount — the panel's editor state is not touched by a reload.
 *
 * No browser API at module scope.
 */

export const ARTIFACTS_CHANGED_EVENT = 'rr:artifacts-changed';

export interface ArtifactsChangedDetail {
  bookId?: string;
  /** Ids that were written or removed, for a future targeted refresh. */
  ids?: string[];
  kind?: 'bookmark' | 'note';
}

/** Fire after a successful artifact write. Never before it. */
export function announceArtifactsChanged(detail: ArtifactsChangedDetail = {}): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ARTIFACTS_CHANGED_EVENT, { detail }));
}

/** Subscribe with a cleanup function; a no-op during server render. */
export function onArtifactsChanged(
  handler: (detail: ArtifactsChangedDetail) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;

  const listener = (event: Event): void => {
    const raw = (event as CustomEvent<unknown>).detail;
    if (!raw || typeof raw !== 'object') {
      handler({});
      return;
    }
    const value = raw as Record<string, unknown>;
    handler({
      ...(typeof value.bookId === 'string' ? { bookId: value.bookId } : {}),
      ...(Array.isArray(value.ids)
        ? { ids: value.ids.filter((id): id is string => typeof id === 'string') }
        : {}),
      ...(value.kind === 'bookmark' || value.kind === 'note' ? { kind: value.kind } : {}),
    });
  };

  window.addEventListener(ARTIFACTS_CHANGED_EVENT, listener as EventListener);
  return () => {
    window.removeEventListener(ARTIFACTS_CHANGED_EVENT, listener as EventListener);
  };
}
