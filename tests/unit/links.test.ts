/**
 * The note↔bookmark link layer.
 *
 * Two halves:
 *  - the pure helpers, where a malformed or stale id must degrade to "missing"
 *    instead of an exception;
 *  - real round-trips through the artifacts store on fake-indexeddb, where
 *    deleting one side must never delete the other and a note's own anchor must
 *    outlive the bookmark it was written from.
 *
 * The last test is the plan's property gate: 200 deterministic generated notes
 * with 0–20 links, saved, reloaded, then hit with a random subset of bookmark
 * deletions.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { Bookmark, Note } from '../../src/lib/contracts';
import { clear, get } from '../../src/lib/db';
import {
  MAX_NOTE_BOOKMARKS,
  artifactRefKind,
  artifactRefLabel,
  bookmarksForNote,
  linkNoteToBookmarks,
  normalizeBookmarkIds,
  notesForBookmark,
  resolveArtifactRefs,
} from '../../src/lib/artifacts/links';
import {
  listBookmarks,
  listNotes,
  makeNote,
  removeBookmark,
  removeNote,
  saveBookmark,
  saveNote,
  updateNote,
} from '../../src/lib/artifacts/store';

const NOW = 1_760_000_000_000;

function bookmarkRow(id: string, bookId = 'book_a', overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id,
    bookId,
    cfi: 'epubcfi(/6/2!/4/2)',
    chapterLabel: 'One',
    excerpt: 'An excerpt',
    createdAt: NOW,
    ...overrides,
  };
}

function noteRow(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    bookId: 'book_a',
    body: `body ${id}`,
    source: 'typed',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

beforeEach(async () => {
  await clear('bookmarks');
  await clear('notes');
});

describe('normalizeBookmarkIds', () => {
  it('returns an empty list for anything that is not an array', () => {
    expect(normalizeBookmarkIds(undefined)).toEqual([]);
    expect(normalizeBookmarkIds(null)).toEqual([]);
    expect(normalizeBookmarkIds('bm_1')).toEqual([]);
    expect(normalizeBookmarkIds({ 0: 'bm_1' })).toEqual([]);
    expect(normalizeBookmarkIds(42)).toEqual([]);
  });

  it('trims, drops non-strings and blanks, dedupes and keeps first-seen order', () => {
    expect(
      normalizeBookmarkIds([
        ' bm_b ',
        'bm_a',
        'bm_b',
        42,
        null,
        '',
        '   ',
        { id: 'bm_c' },
        'bm_c',
        'bm_a',
      ]),
    ).toEqual(['bm_b', 'bm_a', 'bm_c']);
  });

  it('caps a selection at MAX_NOTE_BOOKMARKS after deduping', () => {
    const many = Array.from({ length: 40 }, (_, index) => `bm_${index}`);
    const ids = normalizeBookmarkIds([...many, ...many]);
    expect(MAX_NOTE_BOOKMARKS).toBe(32);
    expect(ids).toHaveLength(MAX_NOTE_BOOKMARKS);
    expect(ids).toEqual(many.slice(0, MAX_NOTE_BOOKMARKS));
  });
});

describe('linkNoteToBookmarks', () => {
  it('keeps known ids, reports dropped ids and preserves the note', () => {
    const note = noteRow('note_1', { cfi: 'epubcfi(/6/2!/4/2)', quote: 'quoted' });
    const result = linkNoteToBookmarks(
      note,
      ['bm_a', ' bm_b ', 'bm_missing', 'bm_a', 7, ''],
      new Set(['bm_b', 'bm_a', 'bm_unused']),
    );

    expect(result.accepted).toEqual(['bm_a', 'bm_b']);
    expect(result.dropped).toEqual(['bm_missing']);
    expect(result.note.bookmarkIds).toEqual(['bm_a', 'bm_b']);
    expect(result.note.id).toBe(note.id);
    expect(result.note.body).toBe(note.body);
    expect(result.note.cfi).toBe('epubcfi(/6/2!/4/2)');
    expect(result.note.quote).toBe('quoted');
    expect(note.bookmarkIds).toBeUndefined();
  });

  it('returns the note body even when every id is unknown', () => {
    const note = noteRow('note_1');
    const result = linkNoteToBookmarks(note, ['bm_gone', 'note_nope'], ['bm_other']);

    expect(result.accepted).toEqual([]);
    expect(result.dropped).toEqual(['bm_gone', 'note_nope']);
    expect(result.note.body).toBe('body note_1');
    expect('bookmarkIds' in result.note).toBe(false);
  });

  it('treats a malformed selection or broken known set as empty instead of throwing', () => {
    const note = noteRow('note_1');
    expect(linkNoteToBookmarks(note, null, null)).toMatchObject({
      accepted: [],
      dropped: [],
      note: { id: 'note_1', body: 'body note_1' },
    });
    expect(linkNoteToBookmarks(note, 'bm_a', ['bm_a']).note.bookmarkIds).toBeUndefined();
    const brokenKnown: Iterable<string> = {
      [Symbol.iterator]() {
        throw new Error('broken iterable');
      },
    };
    const result = linkNoteToBookmarks(note, ['bm_a'], brokenKnown);
    expect(result.accepted).toEqual([]);
    expect(result.dropped).toEqual(['bm_a']);
    expect(result.note.body).toBe('body note_1');
  });

  it('applies the 32-link cap through the linking path', () => {
    const note = noteRow('note_1');
    const known = Array.from({ length: 40 }, (_, index) => `bm_${index}`);
    const result = linkNoteToBookmarks(note, known, known);

    // The cap is applied by normalization before known-id filtering, so ids
    // past 32 are trimmed rather than reported as "dropped" (unknown).
    expect(result.accepted).toHaveLength(MAX_NOTE_BOOKMARKS);
    expect(result.dropped).toEqual([]);
    expect(result.note.bookmarkIds).toEqual(known.slice(0, MAX_NOTE_BOOKMARKS));
  });
});

describe('resolveArtifactRefs and labels', () => {
  const bookmark = bookmarkRow('bm_1', 'book_a', { chapterLabel: 'Chapter One' });
  const note = noteRow('note_1', { body: 'A note body' });

  it('resolves in ref order, dedupes and reports missing ids', () => {
    const { resolved, missing } = resolveArtifactRefs(
      [' note_1 ', 'bm_1', 'note_1', 'bm_gone', 'zzz', 42, null, ''],
      { bookmarks: [bookmark], notes: [note] },
    );

    expect(resolved.map((hit) => [hit.id, hit.kind])).toEqual([
      ['note_1', 'note'],
      ['bm_1', 'bookmark'],
    ]);
    expect(missing).toEqual(['bm_gone', 'zzz']);
  });

  it('lets a resolved row beat its id prefix', () => {
    const odd = bookmarkRow('note_like_but_bookmark');
    const { resolved, missing } = resolveArtifactRefs([odd.id], { bookmarks: [odd], notes: [] });
    expect(resolved[0]).toMatchObject({ id: odd.id, kind: 'bookmark' });
    expect(missing).toEqual([]);
  });

  it('never throws on missing collections or malformed rows', () => {
    expect(resolveArtifactRefs(null, null)).toEqual({ resolved: [], missing: [] });
    expect(resolveArtifactRefs(['bm_1'], null)).toEqual({ resolved: [], missing: ['bm_1'] });
    expect(
      resolveArtifactRefs(
        ['bm_1'],
        { bookmarks: 'not-an-array', notes: 7 } as unknown as {
          bookmarks: Bookmark[];
          notes: Note[];
        },
      ),
    ).toEqual({ resolved: [], missing: ['bm_1'] });
    expect(
      resolveArtifactRefs([null, undefined, {}], {
        bookmarks: [null as unknown as Bookmark],
        notes: [undefined as unknown as Note],
      }),
    ).toEqual({ resolved: [], missing: [] });
  });

  it('labels known and stale refs with a neutral fallback', () => {
    expect(artifactRefKind('bm_1')).toBe('bookmark');
    expect(artifactRefKind(' note_1 ')).toBe('note');
    expect(artifactRefKind('chapter-1')).toBe('unknown');
    expect(artifactRefKind(9)).toBe('unknown');

    expect(
      artifactRefLabel('bm_1', { id: 'bm_1', kind: 'bookmark', bookmark }),
    ).toBe('Chapter One');
    expect(artifactRefLabel('bm_gone', null)).toBe('Bookmark');
    expect(artifactRefLabel('note_gone', null)).toBe('Note');
    expect(artifactRefLabel('mystery', null)).toBe('Unavailable mark');
    expect(artifactRefLabel(null, null)).toBe('Unavailable mark');
  });
});

describe('many-to-many persistence', () => {
  it('round-trips links through the store and derives both directions', async () => {
    const b1 = bookmarkRow('bm_1');
    const b2 = bookmarkRow('bm_2');
    const b3 = bookmarkRow('bm_3');
    await saveBookmark(b1);
    await saveBookmark(b2);
    await saveBookmark(b3);

    const n1 = makeNote({
      bookId: 'book_a',
      body: 'shared',
      bookmarkIds: [b1.id, b2.id],
    });
    const n2 = makeNote({ bookId: 'book_a', body: 'second', bookmarkIds: [b2.id] });
    const n3 = makeNote({ bookId: 'book_a', body: 'standalone' });
    await saveNote(n1);
    await saveNote(n2);
    await saveNote(n3);

    const notes = await listNotes('book_a');
    const bookmarks = await listBookmarks('book_a');
    expect(notes).toHaveLength(3);
    expect(bookmarks.map((row) => row.id)).toEqual([b1.id, b2.id, b3.id]);
    expect(notes.find((row) => row.id === n1.id)?.bookmarkIds).toEqual([b1.id, b2.id]);
    expect(notes.find((row) => row.id === n2.id)?.bookmarkIds).toEqual([b2.id]);
    expect(notes.find((row) => row.id === n3.id)?.bookmarkIds).toBeUndefined();

    expect(notesForBookmark(notes, b2.id).map((row) => row.id).sort()).toEqual(
      [n1.id, n2.id].sort(),
    );
    expect(notesForBookmark(notes, b3.id)).toEqual([]);
    expect(notesForBookmark(notes, 'bm_missing')).toEqual([]);

    const n1Row = notes.find((row) => row.id === n1.id);
    expect(bookmarksForNote(n1Row, bookmarks).map((row) => row.id)).toEqual([b1.id, b2.id]);
    expect(bookmarksForNote(n1Row, [b2, b3]).map((row) => row.id)).toEqual([b2.id]);
    expect(bookmarksForNote(null, bookmarks)).toEqual([]);
  });

  it('edit keeps, replaces and clears links', async () => {
    const b1 = bookmarkRow('bm_1');
    const b2 = bookmarkRow('bm_2');
    await saveBookmark(b1);
    await saveBookmark(b2);
    const note = makeNote({ bookId: 'book_a', body: 'first', bookmarkIds: [b1.id, b2.id] });
    await saveNote(note);

    const bodyOnly = await updateNote(note.id, { body: 'edited' });
    expect(bodyOnly?.body).toBe('edited');
    expect(bodyOnly?.bookmarkIds).toEqual([b1.id, b2.id]);

    const replaced = await updateNote(note.id, { bookmarkIds: [b2.id] });
    expect(replaced?.bookmarkIds).toEqual([b2.id]);

    const cleared = await updateNote(note.id, { bookmarkIds: [] });
    expect(cleared).toBeTruthy();
    expect(cleared && 'bookmarkIds' in cleared).toBe(false);

    const reloaded = await get('notes', note.id);
    expect(reloaded?.body).toBe('edited');
    expect(reloaded?.bookmarkIds).toBeUndefined();
  });
});

describe('delete rules', () => {
  it('deleting a bookmark prunes links but leaves notes and their anchors intact', async () => {
    const b1 = bookmarkRow('bm_1', 'book_a', {
      cfi: 'epubcfi(/6/8!/4/2)',
      page: 42,
      chapterLabel: 'Eight',
      excerpt: 'The quoted place',
    });
    const b2 = bookmarkRow('bm_2');
    await saveBookmark(b1);
    await saveBookmark(b2);

    const shared = noteRow('note_shared', {
      bookmarkIds: [b1.id, b2.id],
      cfi: b1.cfi,
      page: 42,
      quote: 'A quoted line',
    });
    const onlyB1 = noteRow('note_only_b1', {
      bookmarkIds: [b1.id],
      cfi: b1.cfi,
      page: 42,
      quote: 'Another quoted line',
    });
    const standalone = noteRow('note_standalone', { cfi: 'epubcfi(/6/2!/4/2)' });
    await saveNote(shared);
    await saveNote(onlyB1);
    await saveNote(standalone);

    await removeBookmark(b1.id);

    expect(await get('bookmarks', b1.id)).toBeUndefined();
    expect(await get('bookmarks', b2.id)).toEqual(b2);

    const sharedAfter = await get('notes', shared.id);
    expect(sharedAfter).toMatchObject({
      body: 'body note_shared',
      cfi: 'epubcfi(/6/8!/4/2)',
      page: 42,
      quote: 'A quoted line',
      bookmarkIds: [b2.id],
    });

    const onlyAfter = await get('notes', onlyB1.id);
    expect(onlyAfter).toMatchObject({
      body: 'body note_only_b1',
      cfi: 'epubcfi(/6/8!/4/2)',
      page: 42,
      quote: 'Another quoted line',
    });
    expect(onlyAfter && 'bookmarkIds' in onlyAfter).toBe(false);

    expect(await get('notes', standalone.id)).toEqual(standalone);

    // Deleting twice, or deleting an id that never existed, is a no-op.
    await expect(removeBookmark(b1.id)).resolves.toBeUndefined();
    await expect(removeBookmark('bm_never_existed')).resolves.toBeUndefined();
    expect(await get('notes', onlyB1.id)).toBeDefined();
  });

  it('deleting a note never touches bookmarks', async () => {
    const bookmark = bookmarkRow('bm_1');
    await saveBookmark(bookmark);
    const note = makeNote({ bookId: 'book_a', body: 'temp', bookmarkIds: [bookmark.id] });
    await saveNote(note);

    await removeNote(note.id);

    expect(await get('notes', note.id)).toBeUndefined();
    expect(await get('bookmarks', bookmark.id)).toEqual(bookmark);
  });

  it('tolerates a stale link after its bookmark is already gone', async () => {
    const bookmark = bookmarkRow('bm_1');
    await saveBookmark(bookmark);
    const note = noteRow('note_stale', {
      bookmarkIds: [bookmark.id, 'bm_gone'],
      cfi: 'epubcfi(/6/4!/4/2)',
      page: 12,
      quote: 'Still here',
    });
    // Bypass the composer so the row keeps an id that no longer resolves.
    await saveNote(note);

    const loaded = await get('notes', note.id);
    expect(loaded?.bookmarkIds).toEqual([bookmark.id, 'bm_gone']);
    expect(loaded?.cfi).toBe('epubcfi(/6/4!/4/2)');
    expect(loaded?.quote).toBe('Still here');

    const resolution = resolveArtifactRefs(loaded?.bookmarkIds, {
      bookmarks: [bookmark],
      notes: [loaded as Note],
    });
    expect(resolution.resolved.map((hit) => hit.id)).toEqual([bookmark.id]);
    expect(resolution.missing).toEqual(['bm_gone']);
    expect(bookmarksForNote(loaded, [bookmark]).map((row) => row.id)).toEqual([bookmark.id]);
    // The bookmark→notes direction is derived from the note's stored ids, so it
    // still finds the note even when the bookmark row itself is gone.
    expect(notesForBookmark([loaded as Note], 'bm_gone').map((row) => row.id)).toEqual([
      'note_stale',
    ]);

    await removeBookmark(bookmark.id);
    const after = await get('notes', note.id);
    expect(after).toMatchObject({
      body: 'body note_stale',
      cfi: 'epubcfi(/6/4!/4/2)',
      page: 12,
      quote: 'Still here',
      bookmarkIds: ['bm_gone'],
    });
  });
});

/* ------------------------------------------------------------------ */
/* Property gate                                                       */
/* ------------------------------------------------------------------ */

/** Small deterministic PRNG (mulberry32); no dependency and stable in CI. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe('property: generated link sets', () => {
  const CASES = 200;
  const BOOKMARKS_PER_CASE = 20;

  it('preserves the known set on reload and survives any subset of bookmark deletions', async () => {
    const random = mulberry32(0x5eed_1234);
    const bookId = 'book_property';

    for (let caseIndex = 0; caseIndex < CASES; caseIndex += 1) {
      const reason = `generated case ${caseIndex}`;
      await clear('bookmarks');
      await clear('notes');

      const bookmarks: Bookmark[] = [];
      for (let index = 0; index < BOOKMARKS_PER_CASE; index += 1) {
        const bookmark = bookmarkRow(`bm_${caseIndex}_${index}`, bookId, {
          cfi: `epubcfi(/6/${index + 2}!/4/2)`,
          page: index + 1,
          chapterLabel: `Chapter ${index + 1}`,
          excerpt: `Excerpt ${index}`,
          createdAt: NOW + index,
        });
        await saveBookmark(bookmark);
        bookmarks.push(bookmark);
      }

      // Shuffle the 20 index slots, then take a random 0–20 of them. The
      // selected order is the order the note should remember.
      const pool = bookmarks.map((_, index) => index);
      for (let index = pool.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(random() * (index + 1));
        const current = pool[index];
        pool[index] = pool[swap];
        pool[swap] = current;
      }
      const selection = pool.slice(0, Math.floor(random() * (BOOKMARKS_PER_CASE + 1)));
      const wanted = selection.map((index) => bookmarks[index].id);

      const cfi = `epubcfi(/6/${caseIndex + 2}!/4/2)`;
      const page = caseIndex % 4 === 0 ? undefined : (caseIndex % 200) + 1;
      const quote = caseIndex % 3 === 0 ? undefined : `Quoted line ${caseIndex}`;
      const body = `Generated note ${caseIndex} with ${wanted.length} links.`;

      const draft = makeNote({ bookId, cfi, page, quote, body, source: 'typed' });
      const linked = linkNoteToBookmarks(
        draft,
        wanted,
        bookmarks.map((bookmark) => bookmark.id),
      );
      expect(linked.dropped, reason).toEqual([]);
      await saveNote(linked.note);

      // Save → reload preserves exactly the known set, in order.
      const reloaded = await get('notes', linked.note.id);
      expect(reloaded, reason).toBeDefined();
      expect(reloaded?.bookmarkIds ?? [], reason).toEqual(wanted);
      expect(reloaded?.body, reason).toBe(body);
      expect(reloaded?.cfi, reason).toBe(cfi);
      expect(reloaded?.page, reason).toBe(page);
      expect(reloaded?.quote, reason).toBe(quote);

      const listed = (await listNotes(bookId)).find((row) => row.id === linked.note.id);
      expect(listed?.bookmarkIds ?? [], reason).toEqual(wanted);

      // Delete each bookmark with p = 0.5, including ones the note never used.
      const deleted = new Set<string>();
      for (const bookmark of bookmarks) {
        if (random() < 0.5) {
          deleted.add(bookmark.id);
          await removeBookmark(bookmark.id);
        }
      }
      const remaining = wanted.filter((id) => !deleted.has(id));

      // The note is still readable and keeps its own anchor.
      const after = await get('notes', linked.note.id);
      expect(after, reason).toBeDefined();
      expect(after?.body, reason).toBe(body);
      expect(after?.cfi, reason).toBe(cfi);
      expect(after?.page, reason).toBe(page);
      expect(after?.quote, reason).toBe(quote);

      const notesAfter = await listNotes(bookId);
      expect(
        notesAfter.some((row) => row.id === linked.note.id),
        reason,
      ).toBe(true);

      // Pruning keeps exactly the surviving links, still in order, and every
      // stored link resolves to a row that exists.
      const storedIds = normalizeBookmarkIds(after?.bookmarkIds);
      expect(storedIds, reason).toEqual(remaining);
      expect(new Set(storedIds), reason).toEqual(new Set(remaining));

      const survivors = await listBookmarks(bookId);
      const survivorIds = new Set(survivors.map((bookmark) => bookmark.id));
      expect(survivors, reason).toHaveLength(BOOKMARKS_PER_CASE - deleted.size);
      expect(
        storedIds.every((id) => survivorIds.has(id)),
        reason,
      ).toBe(true);

      const resolution = resolveArtifactRefs(storedIds, {
        bookmarks: survivors,
        notes: notesAfter,
      });
      expect(resolution.missing, reason).toEqual([]);
      expect(
        resolution.resolved.map((hit) => hit.id),
        reason,
      ).toEqual(remaining);
      expect(
        bookmarksForNote(after, survivors).map((bookmark) => bookmark.id),
        reason,
      ).toEqual(remaining);

      for (const id of deleted) {
        expect(notesForBookmark(notesAfter, id), reason).toEqual([]);
      }
    }
  });
});
