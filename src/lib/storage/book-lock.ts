/**
 * A per-book async lock, shared by the delete cascade and the agent runner.
 *
 * Deleting a book and writing the agent's final answer are the two writers that
 * can race on the same `thread:<book>` scope. The cascade removes the book,
 * its thread and its task; the final append can re-create the thread and the
 * task row a moment later. Serializing both operations on the book id closes
 * that window: whichever starts second sees the first one's committed rows.
 *
 * The lock is in-memory and per page. It cannot coordinate two tabs (the
 * IndexedDB operations themselves are still the cross-tab truth), but it
 * removes the intra-page race the runner actually causes.
 *
 * No browser API at module scope; importable during the static build.
 */

const chains = new Map<string, Promise<unknown>>();

/**
 * Run `fn` after every earlier operation for `bookId` has settled, and keep
 * later operations for that book behind it. Different books are independent.
 *
 * A rejection reaches the caller of that call, but the stored chain is
 * swallowed so one failed operation never poisons every later write for the
 * book. The map entry is released once the tail settles and no newer call has
 * replaced it, so a long-lived page does not accumulate one promise per book.
 */
export function withBookLock<T>(bookId: string, fn: () => Promise<T>): Promise<T> {
  const key = typeof bookId === 'string' ? bookId : '';
  const previous = chains.get(key) ?? Promise.resolve();

  // Run on both settle paths: a rejected predecessor must not skip `fn`.
  const run = previous.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );

  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });

  return run;
}
