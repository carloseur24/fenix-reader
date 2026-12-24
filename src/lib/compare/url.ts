/**
 * The `?compare=` URL contract.
 *
 * Compare mode lives entirely in the address bar:
 *
 *   /read/<primary>?compare=<id2>          two books
 *   /read/<primary>?compare=<id2>,<id3>    three books
 *
 * The query holds only the companions; the route book is the primary. Ids are
 * trimmed, duplicates collapse, and a primary id repeated inside the query is
 * dropped. Anything that cannot form a two- or three-book set is reported as
 * `invalid` instead of being silently repaired: a malformed link must leave the
 * normal single-book reader alive, never mount a half-empty workspace.
 *
 * No browser API at module scope: `URLSearchParams` is available in browsers
 * and in the build, and the parser itself is a pure function.
 */

import {
  COMPARE_MAX_BOOKS,
  COMPARE_MIN_BOOKS,
  COMPARE_QUERY_PARAM,
} from './types';

/** Matches `src/lib/navigation.ts`: overlong ids are not ids this app creates. */
const MAX_BOOK_ID_LENGTH = 128;

/** `newId(prefix)` produces `<prefix>_<uuid>`; this is the full safe alphabet. */
const BOOK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** C0/C1 controls, including NUL, CR/LF and DEL. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

export interface ParsedCompareQuery {
  /**
   * Companion book ids in URL order, excluding the primary. Present even when
   * `invalid` is true (the caller may ignore it); never use it as a set without
   * checking the flag first.
   */
  ids: string[];
  /**
   * True when a `compare` parameter exists but does not describe a valid
   * two- or three-book set. An absent parameter is not invalid: it is simply
   * the ordinary single-book reader.
   */
  invalid: boolean;
}

/**
 * Accept only an id shaped like one this app can create. This mirrors the
 * reader route's sanitizer without importing browser-navigation code into a
 * pure parser.
 */
function cleanId(value: string): string | null {
  if (CONTROL_CHARACTERS.test(value)) return null;

  const id = value.trim();
  if (!id || id.length > MAX_BOOK_ID_LENGTH) return null;
  if (id === 'offline' || id === '.' || id === '..') return null;
  if (!BOOK_ID_PATTERN.test(id)) return null;

  return id;
}

/**
 * Accept `?compare=...` or `compare=...` as well as a bare value. This keeps a
 * direct call from a `location.search` string safe: an encoded comma is
 * decoded before the value is split.
 *
 * `null` means "not query-shaped, parse as a bare value"; `'invalid'` means the
 * query was shaped like a compare link but carried a repeated parameter.
 */
function queryValue(raw: string): string | null | 'invalid' {
  if (!raw.includes(`${COMPARE_QUERY_PARAM}=`)) return null;

  const params = new URLSearchParams(raw.trim().replace(/^\?/, ''));
  if (!params.has(COMPARE_QUERY_PARAM)) return null;

  const values = params.getAll(COMPARE_QUERY_PARAM);
  if (values.length !== 1) return 'invalid';
  return values[0] ?? '';
}

/**
 * Parse the `compare` value. A bare comma-separated value is the fast path;
 * a full `?compare=...` search string is also accepted and decoded first.
 *
 * `null`/`undefined` means the parameter is absent → `{ ids: [], invalid:
 * false }`. An empty string means `?compare=` is present but unusable →
 * invalid. Callers that start from a query string may use
 * `parseCompareFromSearch`, which preserves the absent-vs-empty distinction.
 */
export function parseCompareQuery(
  raw: string | null | undefined,
  primaryId: string,
): ParsedCompareQuery {
  if (raw === null || raw === undefined) {
    return { ids: [], invalid: false };
  }

  const extracted = queryValue(raw);
  if (extracted === 'invalid') return { ids: [], invalid: true };
  const value = extracted ?? raw;

  const primary = cleanId(primaryId);
  if (!value.trim()) return { ids: [], invalid: true };

  const ids: string[] = [];
  const seen = new Set<string>();
  let malformed = false;

  for (const segment of value.split(',')) {
    const id = cleanId(segment);
    if (!id) {
      malformed = true;
      continue;
    }
    if (id === primary) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }

  // The primary is one book even when it is the only valid id; a compare link
  // that names it alone is the "primary is the only valid id" error state.
  const bookCount = (primary ? 1 : 0) + ids.length;
  const invalid =
    malformed ||
    primary === null ||
    bookCount < COMPARE_MIN_BOOKS ||
    bookCount > COMPARE_MAX_BOOKS;

  return { ids, invalid };
}

/**
 * Read `compare` out of a `location.search`-shaped string.
 *
 * `getAll` preserves the absent-vs-empty distinction (`?compare` and
 * `?compare=` become `''`, not `null`) and rejects a repeated parameter.
 */
export function parseCompareFromSearch(
  search: string,
  primaryId: string,
): ParsedCompareQuery {
  const params = new URLSearchParams(search);
  const values = params.getAll(COMPARE_QUERY_PARAM);

  if (values.length === 0) return { ids: [], invalid: false };
  // A repeated parameter is another form of "extra": do not silently keep the
  // first set and ignore the second.
  if (values.length > 1) return { ids: [], invalid: true };

  return parseCompareQuery(values[0] ?? '', primaryId);
}
