/**
 * Vocabulary note bodies.
 *
 * A capture is one note whose body is `<word> — <translation>` and whose
 * `quote` is the sentence the word came from. The em dash with spaces is the
 * only separator, so the card can show the two halves without a second store
 * or a schema change.
 *
 * The display word keeps the reader's casing and accents; the dedupe key folds
 * case and strips edge punctuation. Internal apostrophes and hyphens survive,
 * because `don't` and `well-being` are words, not punctuation.
 *
 * No browser API at module scope.
 */

import { capCharacters } from '../selection/text';

/** The one separator between the word and its gloss. */
export const VOCABULARY_SEPARATOR = ' — ';

/** A captured word/phrase is one line, capped at 160 characters. */
export const MAX_VOCABULARY_WORD = 160;

/** The gloss is the model's main answer, capped at 600 characters. */
export const MAX_VOCABULARY_TRANSLATION = 600;

/**
 * Surrounding punctuation that a selection may carry: quotes, brackets, a
 * trailing comma or full stop. Only the edges are stripped.
 */
const EDGE_PUNCTUATION =
  /^[\s"'“”«»„‚‘’().,;:!?¿¡…—–-]+|[\s"'“”«»„‚‘’().,;:!?¿¡…—–-]+$/gu;

/**
 * The word as the card should show it: collapsed whitespace, edge punctuation
 * removed, capped. Casing and diacritics are preserved.
 */
export function normalizeVocabularyWord(value: unknown): string {
  if (typeof value !== 'string') return '';
  const collapsed = value.replace(/\s+/gu, ' ').trim();
  if (!collapsed) return '';

  const stripped = collapsed.replace(EDGE_PUNCTUATION, '').trim();
  if (!stripped) return '';
  return capCharacters(stripped, MAX_VOCABULARY_WORD);
}

/**
 * The dedupe key for one word: the display form with case folded and Unicode
 * normalised. Accents are meaningful and stay.
 */
export function vocabularyWordKey(value: unknown): string {
  return normalizeVocabularyWord(value).normalize('NFC').toLowerCase();
}

/** A gloss is one line: whitespace collapsed, trimmed and capped. */
export function normalizeVocabularyTranslation(value: unknown): string {
  if (typeof value !== 'string') return '';
  const collapsed = value.replace(/\s+/gu, ' ').trim();
  if (!collapsed) return '';
  return capCharacters(collapsed, MAX_VOCABULARY_TRANSLATION);
}

/** Build the stored body. Empty input is the caller's validation problem. */
export function vocabularyBody(word: unknown, translation: unknown): string {
  const cleanWord = normalizeVocabularyWord(word);
  const cleanTranslation = normalizeVocabularyTranslation(translation);
  if (!cleanWord) return cleanTranslation;
  if (!cleanTranslation) return cleanWord;
  return `${cleanWord}${VOCABULARY_SEPARATOR}${cleanTranslation}`;
}

export interface ParsedVocabularyBody {
  word: string;
  translation: string;
}

/**
 * Split a stored body into its two halves. A body without the separator is a
 * word-only card (or an edited note); the caller decides how to render it.
 */
export function parseVocabularyBody(body: unknown): ParsedVocabularyBody | null {
  if (typeof body !== 'string') return null;
  const text = body.replace(/\r\n?/gu, '\n').trim();
  if (!text) return null;

  const index = text.indexOf(VOCABULARY_SEPARATOR);
  if (index < 0) return { word: text, translation: '' };

  return {
    word: text.slice(0, index).trim(),
    translation: text.slice(index + VOCABULARY_SEPARATOR.length).trim(),
  };
}
