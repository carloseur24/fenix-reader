/**
 * Deleting a book and everything that hangs off it.
 *
 * The cascade is the shelf's promise: removing a book must not leave an orphan
 * progress row that makes the next import of the same file resume at page 90,
 * nor a chat message citing a book that no longer exists.
 *
 * Order matters. Dependents go first and the `books` row goes last, so a
 * failure halfway leaves a visible book (which the UI can retry) rather than a
 * shelf entry whose file is already gone.
 *
 * The whole cascade runs under the book's lock so the agent's final answer
 * cannot re-create `thread:<book>` or a `done` task row after the cascade has
 * emptied those stores. The lock is acquired before the first read: holding it
 * only around the deletes would still let a finishTask read land in between.
 *
 * Translation jobs are keyed by their source book. Deleting the source removes
 * those jobs and their chapters; a derived translated EPUB is a normal `books`
 * row, so it survives with a dangling `derivedFrom`. Deleting the derived book
 * never touches the job history, because the job's key is the source id.
 */
import { all, allByIndex, del, delMany, get } from '../db';
import { deleteJobsForBook } from '../translation/store';
import { withBookLock } from './book-lock';
import { removeBookGroups, removeBookSettings } from './library';

export interface DeleteSummary {
  bookmarks: number;
  notes: number;
  /** Note groups scoped to the book; their notes were already cascaded above. */
  groups: number;
  chunks: number;
  threads: number;
  messages: number;
  /** Agent tasks scoped to the book. */
  tasks: number;
  /** Translation jobs whose source is this book. */
  translationJobs: number;
  /** Chapter rows belonging to those jobs. */
  translationChapters: number;
  /** Bookmarks + notes, the number a reader thinks of as "saved items". */
  artifacts: number;
}

export async function deleteBookCascade(bookId: string): Promise<DeleteSummary> {
  if (!bookId) throw new Error('A book id is required to delete a book.');

  return withBookLock(bookId, async () => {
    const [bookmarks, notes, chunks, threads, progress, tasks] = await Promise.all([
      allByIndex('bookmarks', 'bookId', bookId),
      allByIndex('notes', 'bookId', bookId),
      allByIndex('chunks', 'bookId', bookId),
      all('threads'),
      get('progress', bookId),
      allByIndex('tasks', 'bookId', bookId),
    ]);

    // `threads` has no bookId index (a thread may span all books), so it is the
    // one store we filter in memory.
    const ownedThreads = threads.filter((thread) => thread.bookId === bookId);
    const messages = (
      await Promise.all(ownedThreads.map((thread) => allByIndex('messages', 'threadId', thread.id)))
    ).flat();

    await delMany(
      'bookmarks',
      bookmarks.map((bookmark) => bookmark.id),
    );
    await delMany(
      'notes',
      notes.map((note) => note.id),
    );
    await delMany(
      'chunks',
      chunks.map((chunk): [string, number] => [chunk.bookId, chunk.index]),
    );
    await delMany(
      'messages',
      messages.map((message) => message.id),
    );
    await delMany(
      'tasks',
      tasks.map((task) => task.id),
    );
    await delMany(
      'threads',
      ownedThreads.map((thread) => thread.id),
    );

    // Jobs hang off the book they read from, not off a derived book. A built
    // translated EPUB is an ordinary `books` row and is not in this lookup, so
    // it survives with a dangling `derivedFrom`. Deleting that derived book in
    // turn never reaches here, because the job is keyed by the source.
    const translation = await deleteJobsForBook(bookId);

    if (progress) await del('progress', bookId);
    await removeBookSettings(bookId);
    // Group rows are their own store; their notes are already gone above, so
    // this only removes the group metadata.
    const groups = await removeBookGroups(bookId);
    await del('books', bookId);

    return {
      bookmarks: bookmarks.length,
      notes: notes.length,
      groups,
      chunks: chunks.length,
      threads: ownedThreads.length,
      messages: messages.length,
      tasks: tasks.length,
      translationJobs: translation.jobs,
      translationChapters: translation.chapters,
      artifacts: bookmarks.length + notes.length,
    };
  });
}
