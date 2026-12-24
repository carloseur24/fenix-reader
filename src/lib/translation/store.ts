/**
 * Reads and writes for `translationJobs` and `translationChapters`.
 *
 * Every write is one whole-row `put`: a failed write leaves the previous row
 * untouched, and a chapter is only visible once all of its pairs are present.
 * A corrupt row never reaches the UI — `normalizeJob`/`normalizeChapter`
 * repair it against the caps in `types.ts`, or drop it when it has no usable
 * identity.
 *
 * Deleting a job removes its chapters first, then the job row. The derived EPUB
 * is an ordinary `BookRecord` and is never touched here: the reader confirms
 * that deletion separately. `deleteJobsForBook` is the source-book cascade the
 * shelf calls; it never follows `derivedBookId`.
 *
 * Reads return []/undefined when the database is unavailable, like the agent's
 * store, so a blocked or private-mode tab renders an empty studio instead of a
 * crash. Deletes still reject: the shelf must know a cascade failed.
 *
 * No browser API at module scope.
 */

import { all, allByIndex, del, get, openDb, put } from '../db';
import {
  MAX_TRANSLATION_CATCHPHRASES,
  MAX_TRANSLATION_CHAPTERS,
  MAX_TRANSLATION_ERROR_CHARS,
  MAX_TRANSLATION_GLOSSARY,
  MAX_TRANSLATION_HREF_CHARS,
  MAX_TRANSLATION_ID_CHARS,
  MAX_TRANSLATION_LABEL_CHARS,
  MAX_TRANSLATION_LANGUAGE_CHARS,
  MAX_TRANSLATION_NOTE_CHARS,
  MAX_TRANSLATION_PAIR_CHARS,
  MAX_TRANSLATION_PAIR_ID_CHARS,
  MAX_TRANSLATION_PAIRS,
  MAX_TRANSLATION_TERM_CHARS,
  type TranslationChapter,
  type TranslationChapterStatus,
  type TranslationGlossaryEntry,
  type TranslationJob,
  type TranslationJobStatus,
  type TranslationPair,
  type TranslationStyleBible,
} from './types';

export interface DeletedTranslationJobs {
  jobs: number;
  chapters: number;
}

export interface TranslationChapterQuery {
  /** Only chapters in this state; omit for every chapter. */
  status?: TranslationChapterStatus;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Hard-cut by code point. No ellipsis: these are stored, not displayed. */
function capped(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return Array.from(value).slice(0, limit).join('');
}

/** Trim the edges and cap; the default for ids, labels, terms and errors. */
function cleanText(value: unknown, limit: number): string {
  return capped(text(value).trim(), limit);
}

/** Trim the edges but keep inner line breaks; used for pair text. */
function pairText(value: unknown): string {
  return capped(text(value).trim(), MAX_TRANSLATION_PAIR_CHARS);
}

function timestamp(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

/** A non-negative integer; anything invalid becomes 0. */
function unsignedInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/** A non-negative number, kept fractional for the cost estimate. */
function unsignedNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

const JOB_STATUSES = new Set<TranslationJobStatus>([
  'draft',
  'ready',
  'running',
  'paused',
  'done',
  'error',
  'cancelled',
]);

const CHAPTER_STATUSES = new Set<TranslationChapterStatus>([
  'pending',
  'running',
  'done',
  'error',
]);

function jobStatus(value: unknown): TranslationJobStatus {
  return JOB_STATUSES.has(value as TranslationJobStatus)
    ? (value as TranslationJobStatus)
    : 'draft';
}

function chapterStatus(value: unknown): TranslationChapterStatus {
  return CHAPTER_STATUSES.has(value as TranslationChapterStatus)
    ? (value as TranslationChapterStatus)
    : 'pending';
}

function normalizeStyleBible(raw: unknown): TranslationStyleBible | undefined {
  if (!isRecord(raw)) return undefined;

  const tone = cleanText(raw.tone, MAX_TRANSLATION_TERM_CHARS);
  const register = cleanText(raw.register, MAX_TRANSLATION_TERM_CHARS);
  const sentenceLength = cleanText(raw.sentenceLength, MAX_TRANSLATION_TERM_CHARS);
  const regionalVariant = cleanText(raw.regionalVariant, MAX_TRANSLATION_TERM_CHARS);

  const catchphrases: string[] = [];
  if (Array.isArray(raw.catchphrases)) {
    for (const entry of raw.catchphrases) {
      if (catchphrases.length >= MAX_TRANSLATION_CATCHPHRASES) break;
      const phrase = cleanText(entry, MAX_TRANSLATION_TERM_CHARS);
      if (phrase) catchphrases.push(phrase);
    }
  }

  if (!tone && !register && !sentenceLength && !regionalVariant && catchphrases.length === 0) {
    return undefined;
  }

  return { tone, register, sentenceLength, regionalVariant, catchphrases };
}

/** Cap, drop incomplete entries, and keep the first term per lowercased source. */
function normalizeGlossary(raw: unknown): TranslationGlossaryEntry[] {
  if (!Array.isArray(raw)) return [];

  const glossary: TranslationGlossaryEntry[] = [];
  const seen = new Set<string>();

  for (const entry of raw) {
    if (glossary.length >= MAX_TRANSLATION_GLOSSARY) break;
    if (!isRecord(entry)) continue;

    const source = cleanText(entry.source, MAX_TRANSLATION_TERM_CHARS);
    const target = cleanText(entry.target, MAX_TRANSLATION_TERM_CHARS);
    if (!source || !target) continue;

    const key = source.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const note = cleanText(entry.note, MAX_TRANSLATION_TERM_CHARS);
    glossary.push({ source, target, ...(note ? { note } : {}) });
  }

  return glossary;
}

/**
 * Repair one stored job. Null only when the row cannot identify a job at all;
 * counters, caps and timestamps get safe defaults.
 */
export function normalizeJob(raw: unknown): TranslationJob | null {
  if (!isRecord(raw)) return null;

  const id = cleanText(raw.id, MAX_TRANSLATION_ID_CHARS);
  const sourceBookId = cleanText(raw.sourceBookId, MAX_TRANSLATION_ID_CHARS);
  const sourceLang = cleanText(raw.sourceLang, MAX_TRANSLATION_LANGUAGE_CHARS);
  const targetLang = cleanText(raw.targetLang, MAX_TRANSLATION_LANGUAGE_CHARS);
  if (!id || !sourceBookId || !sourceLang || !targetLang) return null;

  const createdAt = timestamp(raw.createdAt, Date.now());
  const updatedAt = Math.max(createdAt, timestamp(raw.updatedAt, createdAt));

  const chapterCount = Math.min(MAX_TRANSLATION_CHAPTERS, unsignedInteger(raw.chapterCount));
  const doneChapters = Math.min(chapterCount, unsignedInteger(raw.doneChapters));

  const derivedBookId = cleanText(raw.derivedBookId, MAX_TRANSLATION_ID_CHARS);
  const styleBible = normalizeStyleBible(raw.styleBible);
  const glossary = normalizeGlossary(raw.glossary);
  const error = cleanText(raw.error, MAX_TRANSLATION_ERROR_CHARS);

  const finishedAt =
    typeof raw.finishedAt === 'number' && Number.isFinite(raw.finishedAt)
      ? Math.max(0, Math.floor(raw.finishedAt))
      : undefined;

  return {
    id,
    sourceBookId,
    ...(derivedBookId ? { derivedBookId } : {}),
    sourceLang,
    targetLang,
    status: jobStatus(raw.status),
    ...(styleBible ? { styleBible } : {}),
    ...(glossary.length > 0 ? { glossary } : {}),
    chapterCount,
    doneChapters,
    tokensIn: unsignedInteger(raw.tokensIn),
    tokensOut: unsignedInteger(raw.tokensOut),
    estimatedCostUsd: unsignedNumber(raw.estimatedCostUsd),
    ...(error ? { error } : {}),
    createdAt,
    updatedAt,
    ...(finishedAt !== undefined ? { finishedAt } : {}),
  };
}

/**
 * Repair one chapter's pair list. Unknown/duplicate ids are dropped, empty
 * pairs are dropped, and the 500-pair / 20,000-character caps are enforced.
 */
function normalizePairs(raw: unknown, chapterIndex: number): TranslationPair[] {
  if (!Array.isArray(raw)) return [];

  const pairs: TranslationPair[] = [];
  const seen = new Set<string>();

  for (const [position, entry] of raw.entries()) {
    if (pairs.length >= MAX_TRANSLATION_PAIRS) break;
    if (!isRecord(entry)) continue;

    const original = pairText(entry.original);
    const translation = pairText(entry.translation);
    // A pair with neither side carries no study value; a half pair is kept
    // because a retry may still fill the missing side.
    if (!original && !translation) continue;

    const id =
      cleanText(entry.id, MAX_TRANSLATION_PAIR_ID_CHARS) || `p${chapterIndex}.${position}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const note = cleanText(entry.note, MAX_TRANSLATION_NOTE_CHARS);
    pairs.push({ id, original, translation, ...(note ? { note } : {}) });
  }

  return pairs;
}

/**
 * Repair one stored chapter. Null when the row has no job id or no chapter
 * index in 0–299; every other field gets a safe default.
 */
export function normalizeChapter(raw: unknown): TranslationChapter | null {
  if (!isRecord(raw)) return null;

  const jobId = cleanText(raw.jobId, MAX_TRANSLATION_ID_CHARS);
  if (!jobId) return null;

  const rawIndex = raw.index;
  if (
    typeof rawIndex !== 'number' ||
    !Number.isInteger(rawIndex) ||
    rawIndex < 0 ||
    rawIndex >= MAX_TRANSLATION_CHAPTERS
  ) {
    return null;
  }
  const index = rawIndex;

  const createdAt = timestamp(raw.createdAt, Date.now());
  const updatedAt = Math.max(createdAt, timestamp(raw.updatedAt, createdAt));

  return {
    jobId,
    index,
    sourceHref: cleanText(raw.sourceHref, MAX_TRANSLATION_HREF_CHARS),
    label: cleanText(raw.label, MAX_TRANSLATION_LABEL_CHARS),
    status: chapterStatus(raw.status),
    pairs: normalizePairs(raw.pairs, index),
    tokens: unsignedInteger(raw.tokens),
    createdAt,
    updatedAt,
  };
}

/**
 * Normalize and persist one whole job row. Rejects with one reader-facing
 * sentence when the identity is unusable; the previous row is untouched.
 */
export async function saveJob(job: TranslationJob): Promise<TranslationJob> {
  const row = normalizeJob(job);
  if (!row) {
    throw new Error('A translation job needs an id, a source book and both languages.');
  }
  await put('translationJobs', row);
  return row;
}

export async function loadJob(id: string): Promise<TranslationJob | undefined> {
  if (!id) return undefined;
  try {
    const row = await get('translationJobs', id);
    return row ? normalizeJob(row) ?? undefined : undefined;
  } catch {
    return undefined;
  }
}

/** Jobs for one source book, newest first. */
export async function listJobs(sourceBookId: string): Promise<TranslationJob[]> {
  if (!sourceBookId) return [];

  let rows: TranslationJob[];
  try {
    rows = await allByIndex('translationJobs', 'sourceBookId', sourceBookId);
  } catch {
    return [];
  }

  return rows
    .map((row) => normalizeJob(row))
    .filter((row): row is TranslationJob => Boolean(row))
    .sort(
      (left, right) =>
        right.updatedAt - left.updatedAt ||
        right.createdAt - left.createdAt ||
        left.id.localeCompare(right.id),
    );
}

/**
 * Normalize and persist one whole chapter row. Rejects when the job id or the
 * chapter index is unusable; the previous chapter is untouched.
 */
export async function saveChapter(chapter: TranslationChapter): Promise<TranslationChapter> {
  const row = normalizeChapter(chapter);
  if (!row) {
    throw new Error('A translation chapter needs a job id and an index below 300.');
  }
  await put('translationChapters', row);
  return row;
}

/** Chapters for one job, in reading order, optionally filtered by status. */
export async function loadChapters(
  jobId: string,
  query: TranslationChapterQuery = {},
): Promise<TranslationChapter[]> {
  if (!jobId) return [];

  let rows: TranslationChapter[];
  try {
    rows = await allByIndex('translationChapters', 'jobId', jobId);
  } catch {
    return [];
  }

  const chapters: TranslationChapter[] = [];
  for (const row of rows) {
    const chapter = normalizeChapter(row);
    if (!chapter || chapter.jobId !== jobId) continue;
    if (query.status && chapter.status !== query.status) continue;
    chapters.push(chapter);
  }

  return chapters.sort((left, right) => left.index - right.index);
}

/**
 * Work worth continuing after a reload: a job that was running when the tab
 * closed or one the reader paused. Oldest first so the queue resumes in the
 * order the reader created it. Drafts and finished jobs are not included.
 */
export async function resumeJobs(): Promise<TranslationJob[]> {
  if (typeof indexedDB === 'undefined') return [];

  let rows: TranslationJob[];
  try {
    rows = await all('translationJobs');
  } catch {
    return [];
  }

  return rows
    .map((row) => normalizeJob(row))
    .filter((row): row is TranslationJob => {
      if (!row) return false;
      return row.status === 'running' || row.status === 'paused';
    })
    .sort((left, right) => left.updatedAt - right.updatedAt || left.id.localeCompare(right.id));
}

/**
 * Delete every stored chapter row for one job. Returns the number removed.
 * Only primary keys are read: a chapter can carry megabytes of pairs, and a
 * delete must not pull the text into memory.
 */
async function deleteChaptersForJob(jobId: string): Promise<number> {
  const db = await openDb();
  const tx = db.transaction('translationChapters', 'readwrite');
  const keys = await tx.store.index('jobId').getAllKeys(jobId);
  if (keys.length === 0) {
    await tx.done;
    return 0;
  }

  await Promise.all([...keys.map((key) => tx.store.delete(key)), tx.done]);
  return keys.length;
}

async function deleteJobRows(ids: string[]): Promise<void> {
  if (ids.length === 0) return;

  const db = await openDb();
  const tx = db.transaction('translationJobs', 'readwrite');
  await Promise.all([...ids.map((id) => tx.store.delete(id)), tx.done]);
}

/**
 * Delete one job and its chapters. The built derived EPUB is deliberately
 * untouched: deleting the job is history cleanup, not a library deletion.
 * Returns the number of chapter rows removed.
 */
export async function deleteJob(id: string): Promise<number> {
  if (!id) return 0;

  // Chapters first, job last: a failure halfway leaves a visible job the UI
  // can retry rather than chapter rows with no job to resume.
  const chapters = await deleteChaptersForJob(id);
  await del('translationJobs', id);
  return chapters;
}

/**
 * The source-book cascade. A job belongs to the book it reads from, so deleting
 * that book removes the job and its chapters. A built derived book is an
 * ordinary `BookRecord` and survives with a dangling `derivedFrom`; a job whose
 * derived book was deleted is not part of this lookup, so its history survives.
 */
export async function deleteJobsForBook(sourceBookId: string): Promise<DeletedTranslationJobs> {
  if (!sourceBookId) return { jobs: 0, chapters: 0 };

  const rows = await allByIndex('translationJobs', 'sourceBookId', sourceBookId);

  const ids = new Set<string>();
  for (const row of rows) {
    const job = normalizeJob(row);
    if (job) {
      ids.add(job.id);
      continue;
    }
    // An unusable row still matched the index; delete it by its raw id so the
    // cascade cannot leave an orphan.
    const rawId = isRecord(row) ? cleanText(row.id, MAX_TRANSLATION_ID_CHARS) : '';
    if (rawId) ids.add(rawId);
  }

  let chapters = 0;
  for (const id of ids) {
    chapters += await deleteChaptersForJob(id);
  }
  await deleteJobRows([...ids]);

  return { jobs: ids.size, chapters };
}
