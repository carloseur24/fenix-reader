/**
 * Selection text normalisation and the one-sentence context around a quote.
 *
 * A selection arrives from two very different surfaces: a DOM Range inside an
 * EPUB iframe, and pdf.js's absolutely positioned text spans. Both can include
 * layout line breaks, repeated spaces, zero-width characters and (rarely) a
 * runaway range. Everything that leaves this module is trimmed, has collapsed
 * inline whitespace, keeps real paragraph breaks, and respects a hard cap.
 *
 * No browser API at module scope.
 */

/** A quote is shown in the panel and may become a note; 4k is plenty. */
export const SELECTION_TEXT_LIMIT = 4000;
/** The containing sentence passed to Define/Translate. */
export const SELECTION_CONTEXT_LIMIT = 500;
/** A TOC label is short; this also protects the Notes composer. */
export const SELECTION_LABEL_LIMIT = 160;
/** A syntactically valid CFI above this is almost certainly corruption. */
export const SELECTION_CFI_LIMIT = 2048;
export const SELECTION_BOOK_ID_LIMIT = 160;
/** 1-based page numbers beyond this are not a real PDF. */
export const SELECTION_PAGE_LIMIT = 1_000_000;

const SENTENCE_END = /[.!?…]/u;
const CLOSING_MARK = /["'”’»)\]]/u;
const WHITESPACE = /\s/u;

/** Cap by Unicode code points so a surrogate pair is never split. */
export function capCharacters(value: string, limit: number): string {
  const characters = Array.from(value);
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : characters.length;
  if (characters.length <= safeLimit) return value;
  return characters.slice(0, safeLimit).join('').trimEnd();
}

/**
 * Trim, collapse inline whitespace, and keep paragraph breaks.
 *
 * A single newline is a layout line (PDF text spans, wrapped EPUB lines) and
 * becomes a space. A blank line is a paragraph boundary and survives as `\n\n`.
 * Idempotent: running it twice produces the same string.
 */
export function normalizeSelection(value: unknown, limit = SELECTION_TEXT_LIMIT): string {
  if (typeof value !== 'string' || !value) return '';

  const unified = value
    .replace(/\r\n?/gu, '\n')
    .replace(/[\u2028\u2029]/gu, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/gu, '')
    .replace(/[^\S\n]+/gu, ' ')
    .replace(/ *\n */gu, '\n');

  const paragraphs: string[] = [];
  for (const paragraph of unified.split(/\n{2,}/u)) {
    const lines = paragraph
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length > 0) paragraphs.push(lines.join(' '));
  }

  const normalized = paragraphs.join('\n\n').trim();
  if (!normalized) return '';
  return capCharacters(normalized, limit);
}

/** One sentence, one line: used for `context`, never for the quote itself. */
export function normalizeContext(value: unknown, limit = SELECTION_CONTEXT_LIMIT): string {
  if (typeof value !== 'string') return '';
  const collapsed = value
    .replace(/[\u200B-\u200D\uFEFF]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!collapsed) return '';
  return capCharacters(collapsed, limit);
}

/**
 * Find `quote` inside `fullText` and return its containing sentence, capped.
 *
 * The text layer glues spans together differently from `Selection.toString()`,
 * so matching is done on a whitespace-collapsed copy. When the exact quote is
 * not found (a line-break artifact, a soft hyphen) a prefix is tried; a miss
 * returns '' rather than inventing context.
 */
export function extractSurroundingSentence(
  fullText: unknown,
  quote: unknown,
  limit = SELECTION_CONTEXT_LIMIT,
): string {
  if (typeof fullText !== 'string' || typeof quote !== 'string') return '';

  const text = fullText.replace(/\s+/gu, ' ').trim();
  const needle = quote.replace(/\s+/gu, ' ').trim();
  if (!text || !needle) return '';

  let index = text.indexOf(needle);
  let quoteLength = needle.length;

  if (index < 0) {
    const lowerText = text.toLowerCase();
    const lowerNeedle = needle.toLowerCase();
    index = lowerText.indexOf(lowerNeedle);
  }

  if (index < 0) {
    // Long PDF quotes often differ only at a line-break seam. Match enough
    // leading text to locate the sentence, not enough to pick the wrong one.
    const prefix = needle.slice(0, Math.min(80, Math.max(24, Math.floor(needle.length / 2))));
    index = text.indexOf(prefix);
    if (index < 0) index = text.toLowerCase().indexOf(prefix.toLowerCase());
    if (index >= 0) quoteLength = prefix.length;
  }

  if (index < 0) return '';

  const quoteEnd = Math.min(text.length, index + quoteLength);

  // Walk backwards to the last sentence terminator before the quote.
  let start = 0;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (!SENTENCE_END.test(text[cursor])) continue;
    let boundary = cursor + 1;
    while (boundary < text.length && CLOSING_MARK.test(text[boundary])) boundary += 1;
    if (boundary < text.length && !WHITESPACE.test(text[boundary])) continue;
    if (boundary <= index) start = boundary;
  }
  while (start < index && WHITESPACE.test(text[start])) start += 1;

  // A quote that already ends a sentence does not reach into the next one.
  let end = text.length;
  let trailing = quoteEnd - 1;
  while (trailing >= index && CLOSING_MARK.test(text[trailing])) trailing -= 1;
  if (SENTENCE_END.test(text.charAt(trailing))) {
    end = quoteEnd;
  } else {
    for (let cursor = quoteEnd; cursor < text.length; cursor += 1) {
      if (!SENTENCE_END.test(text[cursor])) continue;
      let boundary = cursor + 1;
      while (boundary < text.length && CLOSING_MARK.test(text[boundary])) boundary += 1;
      if (boundary < text.length && !WHITESPACE.test(text[boundary])) continue;
      end = boundary;
      break;
    }
  }

  const safeLimit = Number.isFinite(limit)
    ? Math.max(0, Math.floor(limit))
    : SELECTION_CONTEXT_LIMIT;

  const sentence = text.slice(start, end).trim();
  if (!sentence) return '';
  if (Array.from(sentence).length <= safeLimit) return sentence;

  // Very long sentence: keep a window that still contains the selected words.
  const localQuote = Math.max(0, index - start);
  const lead = Math.min(localQuote, Math.floor(safeLimit / 3));
  const windowStart = Math.max(0, localQuote - lead);
  return capCharacters(sentence.slice(windowStart), safeLimit).trim();
}
