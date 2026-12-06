/**
 * The shelf's delete promise: removing a book removes every dependent row and
 * leaves other books, global settings and unscoped threads untouched.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { all, clear, put, STORE_NAMES } from '../../src/lib/db';
import { deleteBookCascade } from '../../src/lib/storage/delete-book';
import type { BookRecord, Bookmark, ChatMessage, Note } from '../../src/lib/contracts';
import type { ChunkRecord } from '../../src/lib/db';

const now = Date.now();

function book(id: string, title: string): BookRecord {
  return {
    id,
    kind: 'epub',
    title,
    author: '',
    fileBlob: new Blob(['x']),
    size: 1,
    addedAt: now,
    lastOpenedAt: now,
    hash: `f:${id}`,
  };
}

beforeEach(async () => {
  for (const store of STORE_NAMES) await clear(store);
});

describe('deleteBookCascade', () => {
  it('removes the book, progress, artifacts, chunks, thread and book settings only', async () => {
    const A = 'epub_a';
    const B = 'epub_b';

    await put('books', book(A, 'A'));
    await put('books', book(B, 'B'));
    await put('progress', { bookId: A, cfi: 'epubcfi(/6/2!/4/2)', percent: 0.4, updatedAt: now });
    await put('progress', { bookId: B, cfi: 'epubcfi(/6/4!/4/2)', percent: 0.1, updatedAt: now });

    const bookmark: Bookmark = {
      id: 'bm_a',
      bookId: A,
      cfi: 'epubcfi(/6/2!/4/2)',
      chapterLabel: 'One',
      excerpt: 'x',
      createdAt: now,
    };
    await put('bookmarks', bookmark);
    const note: Note = {
      id: 'note_a',
      bookId: A,
      cfi: 'epubcfi(/6/2!/4/2)',
      body: 'remember',
      source: 'typed',
      createdAt: now,
      updatedAt: now,
    };
    await put('notes', note);

    await put('threads', { id: 'thread:A', bookId: A, createdAt: now, updatedAt: now });
    await put('threads', { id: 'thread:all', createdAt: now, updatedAt: now });
    const ownedMessage: ChatMessage = {
      id: 'm1',
      threadId: 'thread:A',
      role: 'user',
      content: 'about A',
      createdAt: now,
    };
    const globalMessage: ChatMessage = {
      id: 'm2',
      threadId: 'thread:all',
      role: 'user',
      content: 'about the shelf',
      createdAt: now,
    };
    await put('messages', ownedMessage);
    await put('messages', globalMessage);

    const chunk: ChunkRecord = {
      bookId: A,
      href: 'ch-1.xhtml',
      chapterTitle: 'One',
      index: 0,
      text: 'text',
      tokens: 1,
    };
    await put('chunks', chunk);

    await put('settings', { key: `appearance:${A}`, value: { font: 'lora' } });
    await put('settings', { key: `library:stats:${A}`, value: { words: 10 } });
    await put('settings', { key: 'appearance', value: { font: 'literata' } });
    await put('settings', { key: 'byok:prefs', value: { provider: 'openai' } });
    await put('settings', { key: `appearance:${B}`, value: { font: 'inter' } });

    const summary = await deleteBookCascade(A);
    expect(summary).toMatchObject({ bookmarks: 1, notes: 1, chunks: 1, threads: 1, messages: 1 });

    expect((await all('books')).map((row) => row.id)).toEqual([B]);
    expect((await all('progress')).map((row) => row.bookId)).toEqual([B]);
    expect(await all('bookmarks')).toEqual([]);
    expect(await all('notes')).toEqual([]);
    expect(await all('chunks')).toEqual([]);
    expect((await all('threads')).map((row) => row.id)).toEqual(['thread:all']);
    expect((await all('messages')).map((row) => row.id)).toEqual(['m2']);
    expect((await all('settings')).map((row) => row.key).sort()).toEqual([
      'appearance',
      `appearance:${B}`,
      'byok:prefs',
    ]);
  });
});
