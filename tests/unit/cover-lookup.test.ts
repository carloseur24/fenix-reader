/**
 * Open Library mapping with a mocked `fetch`. The contract is precise:
 * no-cover docs are skipped, cover ids are deduped, and abort is silent.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoverError } from '../../src/lib/cover/errors';
import {
  OPEN_LIBRARY_COVER_BASE,
  OPEN_LIBRARY_FIELDS,
  OPEN_LIBRARY_SEARCH_URL,
  searchOpenLibrary,
} from '../../src/lib/cover/sources/openlibrary';

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => payload,
  } as unknown as Response;
}

function stubFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  const mock = vi.fn(handler);
  vi.stubGlobal('fetch', mock);
  return mock;
}

async function rejectionCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    expect(error).toBeInstanceOf(CoverError);
    return (error as CoverError).code;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('searchOpenLibrary', () => {
  it('maps docs, builds the request and dedupes by cover id', async () => {
    const mock = stubFetch(async () =>
      jsonResponse({
        numFound: 2,
        docs: [
          {
            key: '/works/OL1W',
            title: '  Dune  ',
            author_name: ['Frank Herbert'],
            cover_i: 123,
            first_publish_year: 1965,
          },
          { key: '/works/OL2W', title: 'No cover', author_name: ['Nobody'] },
          {
            key: '/works/OL3W',
            title: 'Dune duplicate',
            author_name: ['Frank Herbert'],
            cover_i: '123',
            first_publish_year: 1965,
          },
        ],
      }),
    );

    const results = await searchOpenLibrary('  dune  ', { limit: 5 });

    expect(results).toEqual([
      {
        id: '123',
        title: 'Dune',
        author: 'Frank Herbert',
        year: 1965,
        coverUrl: `${OPEN_LIBRARY_COVER_BASE}123-L.jpg?default=false`,
        source: 'openlibrary',
      },
    ]);

    const call = mock.mock.calls[0];
    const url = new URL(String(call?.[0]));
    expect(`${url.origin}${url.pathname}`).toBe(OPEN_LIBRARY_SEARCH_URL);
    expect(url.searchParams.get('q')).toBe('dune');
    expect(url.searchParams.get('fields')).toBe(OPEN_LIBRARY_FIELDS);
    expect(url.searchParams.get('limit')).toBe('5');
    expect(call?.[1]).toEqual(
      expect.objectContaining({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'follow',
      }),
    );
  });

  it('joins author arrays, accepts numeric strings and drops a bad year', async () => {
    stubFetch(async () =>
      jsonResponse({
        docs: [
          {
            title: 'Collaborative Book',
            author_name: ['Ada Lovelace', '  Grace Hopper  '],
            cover_i: 77,
            first_publish_year: '1843',
          },
          { title: 'Untitled author', cover_i: 78, author_name: 'not-an-array' },
          { title: 'Bad id', cover_i: 0 },
          { title: 'Bad id too', cover_i: -2 },
        ],
      }),
    );

    const results = await searchOpenLibrary('collaboration');

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      id: '77',
      title: 'Collaborative Book',
      author: 'Ada Lovelace, Grace Hopper',
    });
    expect(results[0]?.year).toBeUndefined();
    expect(results[1]).toMatchObject({ id: '78', author: '' });
  });

  it('accepts both numFound spellings and an empty result set', async () => {
    stubFetch(async () => jsonResponse({ num_found: 0, docs: [] }));
    await expect(searchOpenLibrary('nothing')).resolves.toEqual([]);

    vi.unstubAllGlobals();
    stubFetch(async () => jsonResponse({ numFound: 0, docs: [] }));
    await expect(searchOpenLibrary('nothing')).resolves.toEqual([]);
  });

  it('clamps the result limit', async () => {
    const mock = stubFetch(async () => jsonResponse({ docs: [] }));
    await searchOpenLibrary('dune', { limit: 500 });
    const url = new URL(String(mock.mock.calls[0]?.[0]));
    expect(url.searchParams.get('limit')).toBe('40');
  });

  it('rejects an empty query without a request', async () => {
    const mock = stubFetch(async () => jsonResponse({ docs: [] }));
    await expect(rejectionCode(searchOpenLibrary('   '))).resolves.toBe('lookup-empty');
    expect(mock).not.toHaveBeenCalled();
  });

  it('maps non-2xx, malformed JSON, a bad payload and network failures to lookup-failed', async () => {
    stubFetch(async () => jsonResponse({}, 429));
    await expect(rejectionCode(searchOpenLibrary('dune'))).resolves.toBe('lookup-failed');

    vi.unstubAllGlobals();
    stubFetch(
      async () =>
        ({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => {
            throw new SyntaxError('bad json');
          },
        }) as unknown as Response,
    );
    await expect(rejectionCode(searchOpenLibrary('dune'))).resolves.toBe('lookup-failed');

    vi.unstubAllGlobals();
    stubFetch(async () => jsonResponse({ docs: 'not-an-array' }));
    await expect(rejectionCode(searchOpenLibrary('dune'))).resolves.toBe('lookup-failed');

    vi.unstubAllGlobals();
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(rejectionCode(searchOpenLibrary('dune'))).resolves.toBe('lookup-failed');
  });

  it('stays silent when the caller aborts', async () => {
    stubFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );

    const controller = new AbortController();
    const pending = searchOpenLibrary('dune', { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
