/**
 * A deadline for browser APIs that can hang.
 *
 * Two real cases: another tab holds an older IndexedDB version open (the
 * `openDb()` promise never settles until that tab closes), and a damaged EPUB
 * whose unzip stalls. Neither should leave the shelf on "Opening…" forever.
 *
 * The losing promise is not cancelled — its rejection is swallowed by the
 * already-settled wrapper, so no unhandled rejection escapes.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(message));
    }, ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
