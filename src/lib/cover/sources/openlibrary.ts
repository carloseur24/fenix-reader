/**
 * Open Library search adapter.
 *
 * One request per explicit search, no autocomplete and no crawling. The API is
 * CORS-enabled; the returned cover URLs are only candidate metadata — the
 * selected cover still goes through `fetchCoverBlob` and the normalizer before
 * it is stored or rendered.
 */
import { CoverError } from '../errors';
import type { CoverCandidate } from '../types';

export const OPEN_LIBRARY_SEARCH_URL = 'https://openlibrary.org/search.json';
export const OPEN_LIBRARY_COVER_BASE = 'https://covers.openlibrary.org/b/id/';
export const OPEN_LIBRARY_FIELDS = 'key,title,author_name,cover_i,first_publish_year,isbn';

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 40;
const SEARCH_TIMEOUT_MS = 15_000;

interface OpenLibraryPayload {
  docs?: unknown;
  numFound?: unknown;
  num_found?: unknown;
}

interface OpenLibraryDoc {
  cover_i?: unknown;
  title?: unknown;
  author_name?: unknown;
  first_publish_year?: unknown;
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The search was aborted.');
  error.name = 'AbortError';
  return error;
}

function coverId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return String(value);
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return value.trim();
  return null;
}

function titleOf(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : 'Untitled';
}

function authorOf(value: unknown): string {
  if (!Array.isArray(value)) return '';
  return value
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map((entry) => entry.trim())
    .join(', ');
}

function yearOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Search covers by free text. An empty query is a client error; an empty
 * result set is a normal `[]` so the UI can show its own "no results" state.
 * Aborting is silent: the caller's abort reason is rethrown, not wrapped.
 */
export async function searchOpenLibrary(
  query: string,
  options: { signal?: AbortSignal; limit?: number } = {},
): Promise<CoverCandidate[]> {
  const text = query.trim();
  if (!text) throw new CoverError('lookup-empty');

  const signal = options.signal;
  if (signal?.aborted) throw abortReason(signal);

  const requested = options.limit ?? DEFAULT_LIMIT;
  const limit = Number.isFinite(requested)
    ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(requested)))
    : DEFAULT_LIMIT;

  const url = new URL(OPEN_LIBRARY_SEARCH_URL);
  url.searchParams.set('q', text);
  url.searchParams.set('fields', OPEN_LIBRARY_FIELDS);
  url.searchParams.set('limit', String(limit));

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort(abortReason(signal as AbortSignal));
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SEARCH_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(url.href, {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch {
      if (signal?.aborted) throw abortReason(signal);
      throw new CoverError('lookup-failed', { reason: timedOut ? 'timeout' : 'network' });
    }

    if (!response.ok) {
      throw new CoverError('lookup-failed', { status: response.status });
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new CoverError('lookup-failed', { reason: 'malformed-json' });
    }

    if (!payload || typeof payload !== 'object') {
      throw new CoverError('lookup-failed', { reason: 'malformed-json' });
    }

    const record = payload as OpenLibraryPayload;
    if (!Array.isArray(record.docs)) {
      throw new CoverError('lookup-failed', { reason: 'malformed-json' });
    }

    // The API has shipped both spellings; either is authoritative when present.
    const found =
      typeof record.numFound === 'number'
        ? record.numFound
        : typeof record.num_found === 'number'
          ? record.num_found
          : record.docs.length;
    if (found === 0 && record.docs.length === 0) return [];

    const seen = new Set<string>();
    const candidates: CoverCandidate[] = [];
    for (const raw of record.docs) {
      if (!raw || typeof raw !== 'object') continue;
      const doc = raw as OpenLibraryDoc;
      const id = coverId(doc.cover_i);
      if (!id || seen.has(id)) continue;
      seen.add(id);

      const candidate: CoverCandidate = {
        id,
        title: titleOf(doc.title),
        author: authorOf(doc.author_name),
        coverUrl: `${OPEN_LIBRARY_COVER_BASE}${id}-L.jpg?default=false`,
        source: 'openlibrary',
      };
      const year = yearOf(doc.first_publish_year);
      if (year !== undefined) candidate.year = year;
      candidates.push(candidate);
    }

    if (signal?.aborted) throw abortReason(signal);
    if (timedOut) throw new CoverError('lookup-failed', { reason: 'timeout' });
    return candidates;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
