/**
 * Sentence segmentation for Listen (TTS) — pure functions, no browser API at
 * module scope.
 *
 * Two rules matter more than linguistic perfection:
 *  1. An utterance must stay short. Chrome stalls on very long utterances and
 *     Android's queue is happiest below ~200 characters, so a sentence longer
 *     than `MAX_SPEECH_CHARS` is cut at the nearest punctuation mark.
 *  2. Pause/resume must land on the same sentence. The speech controller keeps
 *     a cursor over the returned array and never re-joins it into one blob.
 *
 * `Intl.Segmenter` is used when present (it understands abbreviations and
 * decimal points); the regex fallback only has to be good enough to keep a
 * single sentence from being read as two.
 */

const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'eg',
  'ie',
  'no',
  'fig',
  'figs',
  'vol',
  'vols',
  'ch',
  'chap',
  'cf',
  'al',
  'ed',
  'eds',
  'pp',
  'p',
  'dept',
  'univ',
  'approx',
  'min',
  'max',
  'sec',
  'art',
  'ca',
  'est',
]);

/** Longest text handed to a single `SpeechSynthesisUtterance`. */
export const MAX_SPEECH_CHARS = 180;

/** Hard cap on utterances per chapter; the rest of the text is dropped. */
export const MAX_SPEECH_PARTS = 4000;

interface SentenceSegmenter {
  segment(input: string): Iterable<{ segment: string }>;
}

type SegmenterCtor = new (
  locale?: string,
  options?: { granularity?: 'sentence' },
) => SentenceSegmenter;

function hasWords(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value);
}

/** Collapse browser/EPUB whitespace, drop soft hyphens and zero-width marks. */
export function normalizeText(text: string): string {
  return text
    .replace(/\u00ad/g, '')
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Last word of a sentence, without closing quotes or the final mark. */
function finalWord(sentence: string): string {
  const stripped = sentence.replace(/["'”’»)\]]+$/u, '');
  const match = /([\p{L}\p{N}.]+)[.!?…]$/u.exec(stripped);
  if (!match) return '';
  return match[1].toLowerCase().replace(/\.+$/u, '');
}

function needsContinuation(sentence: string): boolean {
  const word = finalWord(sentence);
  return word !== '' && ABBREVIATIONS.has(word);
}

/**
 * Split into sentences. Returns an empty array for empty (or punctuation-only)
 * input, never `['']`.
 */
export function splitSentences(text: string, locale = 'en'): string[] {
  const normalized = normalizeText(text);
  if (!normalized) return [];

  const ctor = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (typeof ctor === 'function') {
    try {
      const segmenter = new ctor(locale, { granularity: 'sentence' });
      const parts = [...segmenter.segment(normalized)]
        .map((piece) => piece.segment.trim())
        .filter(hasWords);
      if (parts.length > 0) return parts;
    } catch {
      // Invalid locale or an engine without Segmenter: use the scan below.
    }
  }

  return fallbackSplit(normalized);
}

function fallbackSplit(text: string): string[] {
  const rough: string[] = [];
  let start = 0;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char !== '.' && char !== '!' && char !== '?' && char !== '…') continue;

    // Keep closing quotes/brackets with the sentence they close.
    let end = index + 1;
    while (end < text.length && /["'”’»)\]]/.test(text[end])) end += 1;

    // A mark followed by a non-space is a decimal, an initial or a URL, not a
    // sentence boundary.
    if (end < text.length && !/\s/.test(text[end])) continue;

    const part = text.slice(start, end).trim();
    if (hasWords(part)) rough.push(part);

    while (end < text.length && /\s/.test(text[end])) end += 1;
    start = end;
    index = end - 1;
  }

  const tail = text.slice(start).trim();
  if (hasWords(tail)) rough.push(tail);

  const sentences: string[] = [];
  for (const part of rough) {
    const previous = sentences[sentences.length - 1];
    if (previous && needsContinuation(previous)) {
      sentences[sentences.length - 1] = `${previous} ${part}`;
    } else {
      sentences.push(part);
    }
  }

  return sentences;
}

function splitLongSentence(sentence: string, maxChars: number): string[] {
  if (sentence.length <= maxChars) return [sentence];

  const parts: string[] = [];
  let rest = sentence;

  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars + 1);
    let cut = -1;

    // Prefer a real clause boundary over an arbitrary word break, but never
    // take a boundary in the first third (that makes stub utterances).
    for (const mark of ['. ', '; ', ': ', ', ', ' ']) {
      const at = window.lastIndexOf(mark);
      if (at >= Math.floor(maxChars / 3)) {
        cut = at + (mark === ' ' ? 0 : 1);
        break;
      }
    }

    if (cut <= 0) cut = maxChars;

    const head = rest.slice(0, cut).trim();
    if (hasWords(head)) parts.push(head);
    rest = rest.slice(cut).trim();
  }

  if (hasWords(rest)) parts.push(rest);
  return parts;
}

/**
 * The exact queue the speech controller speaks: one string per utterance, in
 * reading order. Index + 1 is what the position line calls a "sentence".
 * Long chapters stop at `maxParts` so a pathological file cannot queue forever.
 */
export function toSpeechParts(
  text: string,
  locale = 'en',
  maxChars = MAX_SPEECH_CHARS,
  maxParts = MAX_SPEECH_PARTS,
): string[] {
  const sentences = splitSentences(text, locale);
  const parts: string[] = [];
  const limit =
    Number.isFinite(maxChars) && maxChars >= 20
      ? Math.floor(maxChars)
      : MAX_SPEECH_CHARS;
  const partLimit =
    Number.isFinite(maxParts) && maxParts >= 1
      ? Math.floor(maxParts)
      : MAX_SPEECH_PARTS;

  for (const sentence of sentences) {
    for (const part of splitLongSentence(sentence, limit)) {
      parts.push(part);
      if (parts.length >= partLimit) return parts;
    }
  }

  return parts;
}
