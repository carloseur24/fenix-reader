/**
 * Text primitives shared by chunking, BM25 and the prompt budget.
 *
 * Deliberately boring: a lowercase Unicode word tokenizer (no stemming, no
 * language model), a word counter that matches `split(/\s+/)`, and the 4
 * characters ≈ 1 token approximation the whole study layer budgets with.
 *
 * Pure module: no browser API at import time, so the chat runtime can load it
 * during Astro's static build without touching `window`.
 */

/** The one approximation used everywhere: English prose ≈ 4 chars per token. */
export const CHARS_PER_TOKEN = 4;

/** A small stop list. BM25 without one ranks "the" as a topic. */
const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'been',
  'but',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'for',
  'from',
  'had',
  'has',
  'have',
  'he',
  'her',
  'his',
  'how',
  'i',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'me',
  'my',
  'not',
  'of',
  'on',
  'or',
  'our',
  'she',
  'so',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'to',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
]);

/**
 * Lowercase Unicode word tokens. Digits are kept (`10x`, `1984` are content),
 * punctuation is a separator, and one-character tokens are dropped because
 * they carry no retrieval signal.
 */
export function tokenize(input: string): string[] {
  if (!input) return [];
  const matches = input.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!matches) return [];
  const out: string[] = [];
  for (const token of matches) {
    if (token.length < 2) continue;
    if (STOPWORDS.has(token)) continue;
    out.push(token);
  }
  return out;
}

/** Query tokens: deduped, capped so a pasted wall of text cannot flood BM25. */
export function queryTokens(input: string, limit = 48): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokenize(input)) {
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
    if (out.length >= limit) break;
  }
  return out;
}

export function countWords(text: string): number {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.split(' ').length : 0;
}

export function approxTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Sentence-ish normalisation used before storing chunk text. */
export function normalizeText(input: string): string {
  return input
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Cut at a word boundary, not mid-word, and mark the cut. Used by every
 * context slot so the model never sees half a sentence it may quote.
 */
export function truncateText(input: string, maxChars: number): string {
  const text = input.trim();
  if (maxChars <= 0) return '';
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, Math.max(1, maxChars - 1));
  const at = slice.lastIndexOf(' ');
  const cut = at > maxChars * 0.6 ? slice.slice(0, at) : slice;
  return `${cut.trimEnd()}…`;
}

/** One-line label: collapse whitespace and cap at a readable length. */
export function oneLine(input: string, maxChars = 80): string {
  const clean = input.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * Split a section into overlapping word windows.
 *
 * `target` words per chunk, `overlap` words repeated at the head of the next
 * chunk, so a sentence cut by a boundary is readable in both. Always makes
 * progress: a huge overlap cannot loop.
 */
export function splitWords(
  text: string,
  target = 900,
  overlap = 120,
): { text: string; words: number }[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const step = Math.max(1, target - overlap);
  const chunks: { text: string; words: number }[] = [];

  for (let start = 0; start < words.length; start += step) {
    const end = Math.min(words.length, start + target);
    const slice = words.slice(start, end);
    if (slice.length === 0) break;
    chunks.push({ text: slice.join(' '), words: slice.length });
    if (end >= words.length) break;
  }

  return chunks;
}

/**
 * Milliseconds of quiet. `requestIdleCallback` when the browser has it (the
 * reader keeps painting), a short timeout where it does not (Safari).
 */
export function yieldToIdle(timeoutMs = 180): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(() => resolve(), { timeout: timeoutMs });
      return;
    }
    setTimeout(resolve, 16);
  });
}

/**
 * Run `work` but never wait longer than `ms`. Resolves `fallback` on timeout
 * or throw — the study layer degrades instead of blocking a send.
 */
export async function settleWithin<T>(
  work: Promise<T> | T,
  ms: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      Promise.resolve(work),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
