/**
 * Error text for the shelf.
 *
 * Every failure the UI shows is one sentence a reader can act on: what broke
 * and what to do next. Stack traces belong in the console, not in the library.
 */

/** Turn any thrown value into a sentence worth rendering. */
export function describeError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === 'string' && error.trim()) return error.trim();
  return 'Something went wrong. Please try again.';
}
