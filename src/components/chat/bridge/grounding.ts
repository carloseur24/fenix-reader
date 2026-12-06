/**
 * Which bookmarks/notes grounded this answer.
 *
 * Trust rule: only refs the reader forced from the UI (`primeStudyTurn`) are
 * trusted. A model-emitted `[N1]`/`[B9]` is a claim about the context it was
 * given, not evidence: it is rendered as a low-trust code by `MessageBubble`
 * and is never persisted as `ChatMessage.refs` or used as saved-note quote
 * provenance.
 *
 * The prompt's code→id table is still consumed here so a later send cannot
 * inherit a stale table; it is not used to promote model tags to groundings.
 *
 * Never throws: a missing artifact row means fewer refs, not a failed send.
 */

import { takePromptDigest, takeStudyRefs } from '../../../lib/study/artifacts-context';

const MAX_REFS = 8;

export async function collectAnswerRefs(input: {
  bookId: string;
  answer: string;
}): Promise<string[]> {
  // Always consume the one-shot state, even for a reply we will not attach
  // refs to; otherwise a library-scope answer could inherit the previous
  // book's verb/refs.
  takePromptDigest();
  const forced = takeStudyRefs();
  if (!input.bookId || !input.answer.trim()) return forced.slice(0, MAX_REFS);
  return forced.slice(0, MAX_REFS);
}
