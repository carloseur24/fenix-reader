/**
 * URL helpers for the reader route.
 *
 * `/read/<id>` is served by a static shell (see README: host rewrite), so the
 * book id must come from the address bar at runtime, never from the build-time
 * route params. The shell is prerendered once at `/read/offline`; the same
 * HTML answers every `/read/<id>` and the offline service-worker fallback.
 *
 * No browser API at module scope: `window` is read inside the function only.
 */

/** Book ids are generated as `<prefix>_<uuid>`; 128 leaves room for prefixes. */
const MAX_BOOK_ID_LENGTH = 128;

/** C0/C1 controls, including NUL, CR/LF and DEL. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

/**
 * Accept only an id shaped like one this app can create.
 *
 * The static shell is reachable from any URL, so a hostile link must degrade to
 * the empty state instead of reaching IndexedDB with a forged key. Slashes
 * (including encoded `%2F`/`%5C`), traversal segments, control characters and
 * overlong values are rejected. Returning `''` is the renderer's "no book"
 * state; the reader island then shows its fallback instead of crashing.
 */
function sanitizeBookId(raw: string): string {
  const id = raw.replace(CONTROL_CHARACTERS, '').trim();
  if (!id || id.length > MAX_BOOK_ID_LENGTH) return '';
  if (id === 'offline' || id === '.' || id === '..') return '';
  if (id.includes('/') || id.includes('\\')) return '';
  return id;
}

/** Extract the book id from `/read/<id>` (ignores query, hash, trailing slash). */
export function bookIdFromPath(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] !== 'read' || parts.length < 2) return '';

  let decoded: string;
  try {
    decoded = decodeURIComponent(parts[1]);
  } catch {
    // `decodeURIComponent` throws URIError on malformed escapes such as
    // `/read/%E0%A4%A`. A bad link must not take down the reader island.
    return '';
  }

  return sanitizeBookId(decoded);
}

/**
 * Resolve the id an island should load.
 *
 * `hint` is the build-time route param (always "offline" for the shell) and is
 * only used as a fallback when there is no address bar, e.g. server render.
 */
export function resolveBookId(hint?: string): string {
  if (typeof window !== 'undefined') {
    const fromPath = bookIdFromPath(window.location.pathname);
    if (fromPath) return fromPath;
  }
  return hint && hint !== 'offline' ? sanitizeBookId(hint) : '';
}
