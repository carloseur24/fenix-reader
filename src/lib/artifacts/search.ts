/**
 * Search over the current book's rows. The rail is narrow and the
 * reader has no search box of its own, so this is deliberately simple:
 * case- and accent-insensitive substring matching over the fields a reader
 * can actually recognise — chapter label, excerpt, quote, note body.
 *
 * No browser API at module scope.
 */

/** Lowercase, unaccented, single-spaced text for comparison. */
export function foldSearch(value: string): string {
  try {
    return value
      .normalize('NFD')
      .replace(/\p{M}+/gu, '')
      .toLocaleLowerCase()
      .replace(/\s+/gu, ' ')
      .trim();
  } catch {
    // Very old engines without Unicode property escapes: fall back to a
    // plain lowercase comparison rather than breaking search entirely.
    return value.toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
  }
}

/**
 * True when every word in `query` appears somewhere in `fields` (in any
 * order). Empty queries match everything. Missing optional fields are
 * skipped, never treated as the string "undefined".
 */
export function matchesQuery(query: string, ...fields: Array<string | undefined | null>): boolean {
  const terms = foldSearch(query).split(' ').filter(Boolean);
  if (terms.length === 0) return true;

  const haystack = fields
    .filter((field): field is string => typeof field === 'string' && field.length > 0)
    .map(foldSearch)
    .join(' \n ');

  if (!haystack) return false;
  return terms.every((term) => haystack.includes(term));
}
