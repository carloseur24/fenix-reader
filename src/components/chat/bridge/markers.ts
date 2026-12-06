/**
 * Turning a model reply into (body, citations) with no raw markers left.
 *
 * `lib/study/citations.ts` owns the canonical `[ch N · §Title]` grammar and is
 * reused here. Models do not always obey it, so a second, deliberately small
 * pass catches the same information in the shapes models actually emit:
 *
 *   [Ch. 3: The Loop]     (Ch 3 — The Loop)     [chapter 3 §The Loop]
 *
 * It never invents a title: when the marker only carries a number (`[ch 3]`),
 * the citation still resolves by number and the chip says the chapter it found.
 *
 * Artifact tags (`[N1]`, `[B2]`) are stripped in the same pass; the ids they
 * stand for are persisted on the message by `grounding.ts`, not re-derived in
 * the renderer.
 *
 * Pure module: no DOM, no storage. Phase 13 can test the round trip.
 */

import { stripArtifactTags } from '../../../lib/study/artifacts-context';
import { parseCitations, type Citation } from '../../../lib/study/citations';

/**
 * Near-miss citation shapes. The whole title group is optional so `[ch 3]`
 * works; a title needs a separator or a `§`, which keeps ordinary brackets
 * such as `[chapter 3 of the book]` out of the strip.
 */
const LOOSE_CITATION_RE =
  /[[(]\s*ch(?:apter)?\.?\s*(\d{1,4})\s*(?:(?:\s*§\s*|[·•∙⋅,:|–—-]\s*§?\s*)([^\])\n]{1,120}?))?\s*[\])]/gi;

function fold(value: string): string {
  return value
    .toLocaleLowerCase()
    .replace(/§/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Removing a marker leaves doubled spaces and a space before punctuation. */
function tidy(input: string): string {
  return input
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function looseCitations(input: string): { body: string; citations: Citation[] } {
  const citations: Citation[] = [];

  const body = input.replace(
    LOOSE_CITATION_RE,
    (raw, chapterText: string, titleText: string | undefined) => {
      const chapter = Number.parseInt(chapterText ?? '', 10);
      if (!Number.isFinite(chapter) || chapter < 0) return raw;
      const title = (titleText ?? '').replace(/^§\s*/, '').replace(/\s+/g, ' ').trim();
      citations.push({ chapter, title, raw });
      return '';
    },
  );

  return { body, citations };
}

function mergeCitations(primary: readonly Citation[], loose: readonly Citation[]): Citation[] {
  const out: Citation[] = [];
  const seen = new Set<string>();

  const add = (citation: Citation): void => {
    const key = `${citation.chapter}|${fold(citation.title)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(citation);
  };

  for (const citation of primary) add(citation);
  for (const citation of loose) add(citation);

  // `[ch 3 · §Title]` and `[ch 3]` for the same chapter: keep the titled chip.
  return out.filter(
    (citation) =>
      citation.title ||
      !out.some((other) => other.chapter === citation.chapter && Boolean(other.title)),
  );
}

/**
 * Drop an unterminated citation/artifact marker while the reply is still
 * streaming, so a half-written `[ch 3 · §Ti` never flashes on screen.
 */
function trimDanglingMarker(input: string): string {
  const bracket = input.lastIndexOf('[');
  const paren = input.lastIndexOf('(');
  const at = Math.max(bracket, paren);
  if (at === -1) return input;

  const tail = input.slice(at);
  if (tail.length > 160) return input;
  if (!/^[[(]\s*(?:ch(?:apter)?|[nb])/i.test(tail)) return input;
  return input.slice(0, at);
}

export interface AnswerParts {
  body: string;
  citations: Citation[];
}

/**
 * The one renderer-side split. A trailing unfinished marker is hidden in every
 * reply (streaming or complete): it is never meaningful prose.
 */
export function splitAnswer(raw: string): AnswerParts {
  const withoutArtifacts = stripArtifactTags(raw);
  const primary = parseCitations(withoutArtifacts);
  const loose = looseCitations(primary.body);
  const body = tidy(loose.body);

  return {
    // A marker the model never closed is never prose; trim it even in a
    // completed reply. `streaming` is kept in the signature for callers that
    // want to make the intent explicit.
    body: trimDanglingMarker(body).trimEnd(),
    citations: mergeCitations(primary.citations, loose.citations),
  };
}

/** The body a note should store: no citations, no artifact tags. */
export function stripAnswerMarkers(raw: string): string {
  return splitAnswer(raw).body;
}

/**
 * The book scope encoded in a thread id (`thread:<bookId>` / `thread:all`).
 * The bubble keeps no book prop: the persisted message already carries scope.
 */
export function bookIdFromThread(threadId: string): string {
  if (!threadId.startsWith('thread:')) return '';
  const scope = threadId.slice('thread:'.length).trim();
  return scope === 'all' ? '' : scope;
}
