/**
 * The 1:1 alignment contract between a chapter's source paragraphs and its
 * stored pairs.
 *
 * The invariant Phase 4 and the study tools depend on:
 *
 *   pairs.length === paragraphs.length
 *   pairs[i].id === "p<chapter>.<i>"
 *   pairs[i].original === paragraphs[i].text
 *   no id appears twice, and no id is invented by the model
 *
 * `alignBatchPairs` rebuilds that shape from whatever the engine returned:
 * unknown ids, duplicates and stale translations whose original no longer
 * matches are dropped, and the result is ordered by the source. A translation
 * may be empty while a chapter is mid-flight; `complete` is a separate flag so
 * an aligned partial chapter is still valid data.
 *
 * No browser API at module scope.
 */

import { paragraphId, type SourceParagraph } from './chunk';
import type { TranslationPair } from './types';

export interface AlignmentParagraph {
  id: string;
  text: string;
}

export type AlignmentIssueCode =
  | 'count'
  | 'id'
  | 'order'
  | 'original'
  | 'duplicate'
  | 'empty-id';

export interface AlignmentIssue {
  code: AlignmentIssueCode;
  index: number;
  expected?: string;
  actual?: string;
}

export interface AlignmentReport {
  /**
   * True when the pair list is exactly one pair per source paragraph, in
   * order, with matching ids and originals. Translations may still be empty.
   */
  ok: boolean;
  /** True when `ok` and every translation is non-empty. */
  complete: boolean;
  issues: AlignmentIssue[];
}

export class AlignmentError extends Error {
  readonly issues: AlignmentIssue[];

  constructor(issues: AlignmentIssue[]) {
    super('The chapter is not aligned with its source paragraphs.');
    this.name = 'AlignmentError';
    this.issues = issues;
    Object.setPrototypeOf(this, AlignmentError.prototype);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalize(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim()
    : '';
}

/** The exact ids a chapter of `count` paragraphs must carry, in order. */
export function expectedParagraphIds(
  chapterIndex: number,
  count: number,
): string[] {
  const total =
    typeof count === 'number' && Number.isFinite(count) && count > 0
      ? Math.floor(count)
      : 0;
  return Array.from({ length: total }, (_, index) => paragraphId(chapterIndex, index));
}

function sourceList(
  paragraphs: readonly { id?: string; text: string }[],
): AlignmentParagraph[] {
  const list: AlignmentParagraph[] = [];
  const seen = new Set<string>();

  if (!Array.isArray(paragraphs)) return list;

  for (const paragraph of paragraphs) {
    const id = typeof paragraph?.id === 'string' ? paragraph.id.trim() : '';
    const text = normalize(paragraph?.text);
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    list.push({ id, text });
  }

  return list;
}

function copyFrom(
  pair: unknown,
): { original: string; translation: string; note?: string } | null {
  if (!isRecord(pair)) return null;
  const original = normalize(pair.original);
  const translation = normalize(pair.translation);
  if (!original || !translation) return null;
  const note = normalize(pair.note);
  return { original, translation, ...(note ? { note } : {}) };
}

/**
 * Rebuild a 1:1 pair list from arbitrary pairs.
 *
 * A pair is reused only when its id is expected, it has not been used before,
 * and its original still matches the source paragraph. The returned original
 * always comes from the source, never from the model.
 */
export function alignBatchPairs(
  paragraphs: readonly AlignmentParagraph[],
  pairs: readonly TranslationPair[],
): TranslationPair[] {
  const source = sourceList(paragraphs);
  const byId = new Map<string, { original: string; translation: string; note?: string }>();

  if (Array.isArray(pairs)) {
    for (const pair of pairs) {
      if (!isRecord(pair)) continue;
      const id = typeof pair.id === 'string' ? pair.id.trim() : '';
      if (!id || byId.has(id)) continue;
      const copy = copyFrom(pair);
      if (!copy) continue;
      byId.set(id, copy);
    }
  }

  return source.map((paragraph) => {
    const hit = byId.get(paragraph.id);
    const usable = hit && hit.original === paragraph.text ? hit : null;
    return {
      id: paragraph.id,
      original: paragraph.text,
      translation: usable ? usable.translation : '',
      ...(usable?.note ? { note: usable.note } : {}),
    };
  });
}

/** Like `alignBatchPairs`, with ids derived from the chapter position. */
export function alignChapterPairs(
  chapterIndex: number,
  paragraphs: readonly { text: string }[],
  pairs: readonly TranslationPair[],
): TranslationPair[] {
  const list: AlignmentParagraph[] = [];
  if (Array.isArray(paragraphs)) {
    for (const [index, paragraph] of paragraphs.entries()) {
      const text = normalize(paragraph?.text);
      if (!text) continue;
      list.push({ id: paragraphId(chapterIndex, index), text });
    }
  }
  return alignBatchPairs(list, pairs);
}

function inspect(
  expected: readonly AlignmentParagraph[],
  pairs: readonly TranslationPair[],
): AlignmentReport {
  const issues: AlignmentIssue[] = [];
  const seen = new Set<string>();

  if (!Array.isArray(pairs)) {
    return {
      ok: false,
      complete: false,
      issues: [{ code: 'count', index: 0, expected: String(expected.length), actual: '0' }],
    };
  }

  if (pairs.length !== expected.length) {
    issues.push({
      code: 'count',
      index: Math.min(expected.length, pairs.length),
      expected: String(expected.length),
      actual: String(pairs.length),
    });
  }

  for (let index = 0; index < expected.length; index += 1) {
    const source = expected[index];
    const pair = pairs[index];
    if (!source) continue;

    if (!pair) {
      issues.push({ code: 'id', index, expected: source.id, actual: '(missing)' });
      continue;
    }

    const id = typeof pair.id === 'string' ? pair.id : '';
    if (!id) {
      issues.push({ code: 'empty-id', index, expected: source.id, actual: '' });
    } else if (seen.has(id)) {
      issues.push({ code: 'duplicate', index, expected: source.id, actual: id });
    } else if (id !== source.id) {
      const expectedIndex = expected.findIndex((entry) => entry.id === id);
      issues.push({
        code: expectedIndex === -1 ? 'id' : 'order',
        index,
        expected: source.id,
        actual: id,
      });
    }
    seen.add(id);

    const original = normalize(pair.original);
    if (original !== source.text) {
      issues.push({
        code: 'original',
        index,
        expected: source.text,
        actual: original,
      });
    }
  }

  const complete =
    issues.length === 0 &&
    pairs.length === expected.length &&
    pairs.every(
      (pair) => isRecord(pair) && normalize(pair.translation).length > 0,
    );

  return { ok: issues.length === 0, complete, issues };
}

/** Validate a batch whose paragraph ids are already known. */
export function validateBatchAlignment(
  paragraphs: readonly AlignmentParagraph[],
  pairs: readonly TranslationPair[],
): AlignmentReport {
  return inspect(sourceList(paragraphs), pairs);
}

/** Validate against the canonical `p<chapter>.<index>` ids. */
export function validateChapterAlignment(
  chapterIndex: number,
  paragraphs: readonly { text: string }[],
  pairs: readonly TranslationPair[],
): AlignmentReport {
  const expected: AlignmentParagraph[] = [];
  if (Array.isArray(paragraphs)) {
    for (const [index, paragraph] of paragraphs.entries()) {
      expected.push({
        id: paragraphId(chapterIndex, index),
        text: normalize(paragraph?.text),
      });
    }
  }
  return inspect(expected, pairs);
}

/** Throw `AlignmentError` when the 1:1/id-order contract is broken. */
export function assertChapterAlignment(
  chapterIndex: number,
  paragraphs: readonly { text: string }[],
  pairs: readonly TranslationPair[],
): void {
  const report = validateChapterAlignment(chapterIndex, paragraphs, pairs);
  if (!report.ok) throw new AlignmentError(report.issues);
}

/** True only when every pair carries a non-empty translation. */
export function isChapterComplete(pairs: readonly TranslationPair[]): boolean {
  return (
    Array.isArray(pairs) &&
    pairs.length > 0 &&
    pairs.every(
      (pair) => isRecord(pair) && normalize(pair.translation).length > 0,
    )
  );
}

/** Ids that still need a translation, in reading order. */
export function untranslatedIds(pairs: readonly TranslationPair[]): string[] {
  if (!Array.isArray(pairs)) return [];
  return pairs
    .filter((pair) => !isRecord(pair) || !normalize(pair.translation))
    .map((pair) => (isRecord(pair) && typeof pair.id === 'string' ? pair.id : ''))
    .filter(Boolean);
}

/**
 * Canonical source paragraphs from a stored chapter row.
 *
 * Ids are reconstructed from position, not copied from the row: a stale or
 * hand-edited id must never become the identity a resumed job writes back.
 */
export function sourceParagraphsFromPairs(
  chapterIndex: number,
  pairs: readonly TranslationPair[],
): SourceParagraph[] {
  const source: SourceParagraph[] = [];
  if (!Array.isArray(pairs)) return source;

  for (const pair of pairs) {
    const text = normalize(pair?.original);
    if (!text) continue;
    source.push({
      id: paragraphId(chapterIndex, source.length),
      text,
    });
  }

  return source;
}
