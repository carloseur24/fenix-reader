/**
 * The translation studio's durable data model.
 *
 * One job translates one source book into one target language. The job carries
 * the style bible, the glossary, the running counters and the resume state. Its
 * chapters live in their own store: a 300-chapter job with up to 500 aligned
 * pairs per chapter must never make a progress poll rewrite a multi-megabyte
 * job row.
 *
 * Rules the rest of the app can rely on:
 *  - A pair id is the engine's stable `p<chapter>.<index>` handle, so a resumed
 *    job can retry exactly one paragraph after a reload.
 *  - The source book and its derived EPUB are ordinary `BookRecord` rows; the
 *    job never owns their blobs.
 *  - A job carries no API key, prompt or raw provider payload. Only the
 *    reader-facing results and counters are stored.
 *
 * Caps are enforced by `store.ts` on both write and read. They live here so
 * Phase 2's style pass and Phase 6's tests share one set of numbers.
 *
 * No browser API at module scope. This module imports nothing, which lets
 * `db/schema.ts` import its types without creating a runtime cycle.
 */

/** A job is one chapter pipeline, from draft to a finished derived book. */
export type TranslationJobStatus =
  | 'draft'
  | 'ready'
  | 'running'
  | 'paused'
  | 'done'
  | 'error'
  | 'cancelled';

/** Per-chapter progress. A failed chapter keeps its partial pairs. */
export type TranslationChapterStatus = 'pending' | 'running' | 'done' | 'error';

/** The fixed ceilings every stored job/chapter is repaired against. */
export const MAX_TRANSLATION_CHAPTERS = 300;
export const MAX_TRANSLATION_PAIRS = 500;
export const MAX_TRANSLATION_PAIR_CHARS = 20_000;
export const MAX_TRANSLATION_ERROR_CHARS = 1_000;
export const MAX_TRANSLATION_NOTE_CHARS = 2_000;
export const MAX_TRANSLATION_HREF_CHARS = 2_000;
export const MAX_TRANSLATION_LABEL_CHARS = 300;
export const MAX_TRANSLATION_ID_CHARS = 200;
export const MAX_TRANSLATION_LANGUAGE_CHARS = 32;
export const MAX_TRANSLATION_PAIR_ID_CHARS = 64;
export const MAX_TRANSLATION_GLOSSARY = 80;
export const MAX_TRANSLATION_CATCHPHRASES = 20;
export const MAX_TRANSLATION_TERM_CHARS = 200;

/**
 * One glossary term. `note` is a short hint for the prompt, never reader-facing
 * prose. Source terms are unique per job after lowercasing.
 */
export interface TranslationGlossaryEntry {
  source: string;
  target: string;
  note?: string;
}

/**
 * The voice profile extracted from the source's opening chapters. Phase 2 owns
 * the extraction and validation; the shape is frozen here so a job row survives
 * a style-version bump.
 */
export interface TranslationStyleBible {
  tone: string;
  register: string;
  /** A short description such as "medium, 12–18 words". */
  sentenceLength: string;
  regionalVariant: string;
  catchphrases: string[];
}

/**
 * One aligned paragraph. `original` is the source text and `translation` is
 * the model's output; either may be empty while a chapter is still running, but
 * never both. `note` is the model's short translator note.
 */
export interface TranslationPair {
  /** Stable engine handle: `p<chapter>.<index>`. */
  id: string;
  original: string;
  translation: string;
  note?: string;
}

export interface TranslationJob {
  id: string;
  /** The book the job reads from. Deleting it cascades the job away. */
  sourceBookId: string;
  /**
   * The EPUB built from this job, once it exists. Optional and allowed to
   * dangle: deleting the derived book leaves the job history intact.
   */
  derivedBookId?: string;
  sourceLang: string;
  targetLang: string;
  status: TranslationJobStatus;
  /** Extracted voice profile; absent until Phase 2's style pass succeeds. */
  styleBible?: TranslationStyleBible;
  /** Validated terms injected into every batch; absent until the style pass. */
  glossary?: TranslationGlossaryEntry[];
  /** Chapters the source yielded, capped at 300. */
  chapterCount: number;
  /** Chapters persisted as `done`, never greater than `chapterCount`. */
  doneChapters: number;
  tokensIn: number;
  tokensOut: number;
  estimatedCostUsd: number;
  /** One actionable sentence when `status` is `paused` or `error`. */
  error?: string;
  createdAt: number;
  updatedAt: number;
  /** Set once the job reaches `done`, `error` or `cancelled`. */
  finishedAt?: number;
}

export interface TranslationChapter {
  jobId: string;
  /** Zero-based chapter number; the primary key is `[jobId, index]`. */
  index: number;
  /** Source spine href, or `page:<n>` for a PDF page. */
  sourceHref: string;
  /** Display label, e.g. a TOC title. Empty when the source has none. */
  label: string;
  status: TranslationChapterStatus;
  pairs: TranslationPair[];
  /** Tokens this chapter's calls consumed, both directions. */
  tokens: number;
  createdAt: number;
  updatedAt: number;
}
