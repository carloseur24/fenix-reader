/**
 * Paragraph identity and request batching for the chapter engine.
 *
 * Two rules the rest of the studio depends on:
 *
 *  - A paragraph id is `p<chapter>.<index>`, zero-based, and never changes for
 *    an unchanged book. The model returns those ids verbatim, which is what
 *    lets a resumed job retry exactly one paragraph after a reload.
 *  - A batch carries ~700 source words. The next batch's *read-only context* is
 *    the one paragraph immediately before its first paragraph; the output
 *    paragraph lists themselves never overlap. Repeating output would duplicate
 *    text in the derived EPUB and break the 1:1 alignment.
 *
 * `batchChapter` also accepts `skipIds` so a chapter that failed halfway can
 * resume with only the paragraphs that still need a translation. A skipped
 * paragraph can still be the one-paragraph context for the next batch: context
 * is source text, not output.
 *
 * No browser API at module scope.
 */

import { countWords } from '../study/text';
import { TRANSLATION_WORDS_PER_REQUEST } from './cost';
import {
  MAX_TRANSLATION_PAIR_ID_CHARS,
  MAX_TRANSLATION_PAIRS,
} from './types';

/** One source paragraph, as extracted and then persisted in a chapter row. */
export interface SourceParagraph {
  /** Stable handle: `p<chapter>.<index>`. */
  id: string;
  text: string;
  /** 1–6 when the block was an HTML heading; absent for body prose. */
  headingLevel?: number;
}

/**
 * Scripts that are normally written without spaces between words. A Chinese,
 * Japanese, Korean or Thai paragraph has one "word" under `countWords`, which
 * would put an entire chapter in one 1,200-token request. Counting these
 * characters as units keeps the request budget meaningful for every language
 * in the prompt's table; for English, Spanish and the other spaced scripts this
 * is exactly `countWords`.
 */
const UNSPACED_SCRIPT =
  /[\u0E00-\u0E7F\u0E80-\u0EFF\u1000-\u109F\u1780-\u17FF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\u1100-\u11FF]/gu;

/** Space-delimited words plus characters from scripts that do not use spaces. */
export function sourceUnits(text: string): number {
  if (typeof text !== 'string' || !text) return 0;
  const words = countWords(text);
  const unspaced = text.match(UNSPACED_SCRIPT);
  return words + (unspaced ? unspaced.length : 0);
}

/** The narrow shape `buildBatchPrompt` consumes. */
export interface BatchParagraph {
  id: string;
  text: string;
}

/** A request's JSON envelope must stay small even for very short dialogue. */
export const TRANSLATION_MAX_BATCH_PARAGRAPHS = 40;

/** One request's worth of output paragraphs plus its read-only context. */
export interface ParagraphBatch {
  /** Zero-based position among the chapter's output batches. */
  index: number;
  /** Exactly the paragraphs to translate; never repeated across batches. */
  paragraphs: BatchParagraph[];
  /** At most the one source paragraph before this batch; read-only. */
  previous: string[];
  /** Approximate source units (words + unspsaced-script characters). */
  words: number;
}

/** A raw block before ids are assigned. */
export interface ParagraphBlock {
  text: string;
  headingLevel?: number;
}

export interface BatchChapterOptions {
  /**
   * Paragraph ids that already have a translation. They are left out of every
   * output batch but remain eligible as read-only context.
   */
  skipIds?: ReadonlySet<string>;
  /** Source units per request. Defaults to the plan's ~700 words. */
  maxWords?: number;
}

/** Bounded, deterministic. Invalid indices still produce a usable id. */
export function paragraphId(chapterIndex: number, paragraphIndex: number): string {
  const chapter =
    Number.isFinite(chapterIndex) && chapterIndex > 0 ? Math.floor(chapterIndex) : 0;
  const paragraph =
    Number.isFinite(paragraphIndex) && paragraphIndex > 0
      ? Math.floor(paragraphIndex)
      : 0;
  return `p${chapter}.${paragraph}`;
}

/** Trim, collapse whitespace and cap one paragraph's text. */
function cleanParagraphText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const text = value
    .replace(/\u00a0/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= limit) return text;
  return Array.from(text).slice(0, limit).join('');
}

/** Cap an HTML heading level to the only values the reader understands. */
function cleanHeadingLevel(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const level = Math.floor(value);
  return level >= 1 && level <= 6 ? level : undefined;
}

/**
 * Turn raw blocks into the canonical paragraph list. Empty blocks are skipped,
 * ids are assigned by the position of the *kept* block, and the 500-pair store
 * cap is never exceeded. Extra blocks are dropped rather than silently merged.
 */
export function assignParagraphIds(
  chapterIndex: number,
  blocks: readonly ParagraphBlock[],
  limit: number = MAX_TRANSLATION_PAIRS,
): SourceParagraph[] {
  const max =
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0
      ? Math.min(MAX_TRANSLATION_PAIRS, Math.floor(limit))
      : MAX_TRANSLATION_PAIRS;

  const paragraphs: SourceParagraph[] = [];
  if (!Array.isArray(blocks)) return paragraphs;

  for (const block of blocks) {
    if (paragraphs.length >= max) break;
    const text = cleanParagraphText(block?.text, 20_000);
    if (!text) continue;
    const level = cleanHeadingLevel(block.headingLevel);
    paragraphs.push({
      id: paragraphId(chapterIndex, paragraphs.length),
      text,
      ...(level ? { headingLevel: level } : {}),
    });
  }

  return paragraphs;
}

/**
 * The storable id for one paragraph. Extraction already produced exact ids;
 * a corrupt or missing id is repaired against the paragraph's position instead
 * of being trusted blindly.
 */
function usableId(
  paragraph: SourceParagraph,
  chapterIndex: number,
  position: number,
  seen: Set<string>,
): string | null {
  const raw =
    typeof paragraph?.id === 'string'
      ? paragraph.id.trim().slice(0, MAX_TRANSLATION_PAIR_ID_CHARS)
      : '';
  const fallback = paragraphId(chapterIndex, position);
  const id = raw || fallback;
  if (!id || seen.has(id)) return null;
  seen.add(id);
  return id;
}

function positiveWords(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(1, Math.floor(value));
}

/**
 * Group a chapter's paragraphs into output batches.
 *
 * A paragraph is never split here: a single long paragraph is its own batch.
 * `assignParagraphIds` is expected to have bounded its text already, and the
 * engine's per-paragraph fallback covers an isolated oversized block.
 */
export function batchChapter(
  chapterIndex: number,
  paragraphs: readonly SourceParagraph[],
  options: BatchChapterOptions = {},
): ParagraphBatch[] {
  const maxWords = positiveWords(options.maxWords, TRANSLATION_WORDS_PER_REQUEST);
  const skipIds = options.skipIds ?? new Set<string>();

  const list: SourceParagraph[] = [];
  const seen = new Set<string>();

  if (Array.isArray(paragraphs)) {
    for (const [position, paragraph] of paragraphs.entries()) {
      const text = cleanParagraphText(paragraph?.text, 20_000);
      if (!text) continue;
      const id = usableId(paragraph, chapterIndex, position, seen);
      if (!id) continue;
      list.push({ id, text });
    }
  }

  const batches: ParagraphBatch[] = [];
  let current: BatchParagraph[] = [];
  let currentWords = 0;
  let previous: string[] = [];

  const flush = (): void => {
    if (current.length === 0) return;
    batches.push({
      index: batches.length,
      paragraphs: current,
      previous,
      words: currentWords,
    });
    current = [];
    currentWords = 0;
  };

  for (const [position, paragraph] of list.entries()) {
    if (skipIds.has(paragraph.id)) continue;

    const words = sourceUnits(paragraph.text);

    if (current.length === 0) {
      const before = list[position - 1];
      previous = before?.text ? [before.text] : [];
    } else if (
      currentWords + words > maxWords ||
      current.length >= TRANSLATION_MAX_BATCH_PARAGRAPHS
    ) {
      flush();
      const before = list[position - 1];
      previous = before?.text ? [before.text] : [];
    }

    current.push({ id: paragraph.id, text: paragraph.text });
    currentWords += words;
  }

  flush();
  return batches;
}
