/**
 * Pure transcript helpers. Kept separate from the hook so Phase 13 can test
 * them without a recognizer, a DOM or React.
 */

/**
 * Append one final chunk to the session transcript.
 *
 * Chrome usually prefixes a chunk with a space; other builds do not. Either
 * way, one space between sentences — never two, never a leading space. The
 * result is a session buffer: the composer inserts only the delta at the
 * textarea's cursor, so this string is not the note body.
 */
export function appendTranscript(existing: string, chunk: string): string {
  const addition = chunk.replace(/\s+/g, ' ').trim();
  if (!addition) return existing;
  if (!existing) return addition;
  return `${existing}${existing.endsWith(' ') ? '' : ' '}${addition}`;
}

/** `m:ss`, with minutes left unbounded for a long session. */
export function formatElapsed(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${rest.toString().padStart(2, '0')}`;
}
