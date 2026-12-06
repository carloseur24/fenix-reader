/**
 * Retrieval without an embedding model.
 *
 * BM25 (k1 = 1.2, b = 0.75) over the frozen chunk table, plus three slots that
 * are always present: the TOC outline, the current chapter, and the reader's
 * own bookmarks/notes. The assembled context is budgeted in characters at the
 * 4-chars-per-token approximation; the weakest BM25 hits are dropped first.
 *
 * Shape of the deal with the caller:
 *   - `loadChunks` may read IndexedDB once per book, then the same rows are
 *     cached in memory (the chunker appends to that cache as it writes);
 *   - `assembleContext` is synchronous and never throws — a book with no
 *     chunks degrades to outline + annotations + current chapter.
 *
 * No browser API at module scope.
 */

import type { Bookmark, Note } from '../contracts';
import type { ChunkRecord } from '../db';
import { allByIndex } from '../db';
import type { OutlineEntry, StudyOutline } from './outline';
import { entryForLabel } from './outline';
import { countWords, oneLine, queryTokens, truncateText } from './text';

/* ------------------------------------------------------------------ */
/* Budget                                                              */
/* ------------------------------------------------------------------ */

/** ≈ 6,000 tokens of book material. Instructions add ~600 tokens on top. */
export const CONTEXT_CHAR_BUDGET = 24_000;
const OUTLINE_MAX_CHARS = 2_600;
const CURRENT_MAX_CHARS = 4_600;
const ANNOTATION_MAX_CHARS = 3_600;
const PASSAGE_MAX_CHARS = 4_000;

const K1 = 1.2;
const B = 0.75;

/* ------------------------------------------------------------------ */
/* Untrusted text                                                      */
/* ------------------------------------------------------------------ */

const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const HTML_TAG = /<\/?[a-zA-Z][^>]*>/g;
const CONTROL_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;

/**
 * Book bytes are attacker-controlled once a file is imported. Strip comments,
 * markup and control characters before a passage becomes prompt text, keep
 * paragraph newlines, and cap what remains. This is a prompt-hygiene measure,
 * not an HTML sanitizer: it never produces markup, it only removes it.
 */
export function sanitizeUntrustedText(value: string, maxChars: number): string {
  if (!value) return '';
  const cleaned = value
    .replace(HTML_COMMENT, ' ')
    .replace(HTML_TAG, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_CHARS, ' ')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return truncateText(cleaned, maxChars);
}

/** Titles, author names and labels are single-line; cap them at 200 chars. */
export function sanitizeUntrustedLabel(value: string, maxChars = 200): string {
  return oneLine(sanitizeUntrustedText(value, maxChars), maxChars);
}

/* ------------------------------------------------------------------ */
/* BM25                                                                */
/* ------------------------------------------------------------------ */

export interface Bm25Posting {
  doc: number;
  tf: number;
}

export interface Bm25Index {
  docCount: number;
  postings: Map<string, Bm25Posting[]>;
  docLengths: number[];
  totalLength: number;
  averageLength: number;
  titleTokens: Set<string>[];
}

export function buildBm25(chunks: readonly ChunkRecord[]): Bm25Index {
  const postings = new Map<string, Bm25Posting[]>();
  const docLengths: number[] = [];
  const titleTokens: Set<string>[] = [];

  for (let doc = 0; doc < chunks.length; doc += 1) {
    const chunk = chunks[doc];
    if (!chunk) continue;
    const frequencies = new Map<string, number>();
    let length = 0;
    for (const token of tokenizeChunk(chunk.text)) {
      frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
      length += 1;
    }
    for (const [token, tf] of frequencies) {
      const list = postings.get(token);
      if (list) list.push({ doc, tf });
      else postings.set(token, [{ doc, tf }]);
    }
    docLengths[doc] = length;
    titleTokens[doc] = new Set(tokenizeChunk(chunk.chapterTitle));
  }

  const total = docLengths.reduce((sum, value) => sum + value, 0);
  return {
    docCount: chunks.length,
    postings,
    docLengths,
    totalLength: total,
    averageLength: chunks.length > 0 ? Math.max(1, total / chunks.length) : 1,
    titleTokens,
  };
}

/** Add one chunk without re-tokenising the book; the chunker writes sections
 *  one at a time, so this keeps index building inside its idle slices. */
function addChunkToIndex(index: Bm25Index, chunk: ChunkRecord): void {
  const doc = index.docCount;
  const frequencies = new Map<string, number>();
  let length = 0;

  for (const token of tokenizeChunk(chunk.text)) {
    frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    length += 1;
  }
  for (const [token, tf] of frequencies) {
    const list = index.postings.get(token);
    if (list) list.push({ doc, tf });
    else index.postings.set(token, [{ doc, tf }]);
  }

  index.docLengths[doc] = length;
  index.titleTokens[doc] = new Set(tokenizeChunk(chunk.chapterTitle));
  index.docCount += 1;
  index.totalLength += length;
  index.averageLength = Math.max(1, index.totalLength / index.docCount);
}

/**
 * The chunk tokenizer is the query tokenizer without the stop list cap: the
 * same Unicode word rule, so a query token always matches its document token.
 */
function tokenizeChunk(input: string): string[] {
  if (!input) return [];
  const matches = input.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu);
  if (!matches) return [];
  return matches.filter((token) => token.length > 1);
}

export function scoreBm25(index: Bm25Index, tokens: readonly string[]): number[] {
  const scores = new Array<number>(index.docCount).fill(0);
  if (index.docCount === 0 || tokens.length === 0) return scores;

  for (const token of tokens) {
    const list = index.postings.get(token);
    if (!list || list.length === 0) continue;
    const df = list.length;
    const idf = Math.log(1 + (index.docCount - df + 0.5) / (df + 0.5));
    for (const { doc, tf } of list) {
      const length = index.docLengths[doc] || 1;
      const denominator = tf + K1 * (1 - B + (B * length) / index.averageLength);
      scores[doc] = (scores[doc] ?? 0) + idf * ((tf * (K1 + 1)) / denominator);
    }
  }

  // A query word in the chapter title is a strong signal that this is the
  // passage the reader means; it is a re-rank on top of the term score, not a
  // replacement for it, so a title match cannot outrank a real occurrence.
  for (let doc = 0; doc < index.docCount; doc += 1) {
    const title = index.titleTokens[doc];
    if (!title || title.size === 0) continue;
    let matches = 0;
    for (const token of tokens) if (title.has(token)) matches += 1;
    if (matches > 0) scores[doc] = (scores[doc] ?? 0) + 1.2 * matches;
  }

  return scores;
}

/* ------------------------------------------------------------------ */
/* Chunk cache                                                         */
/* ------------------------------------------------------------------ */

interface CachedChunks {
  rows: ChunkRecord[];
  index: Bm25Index;
}

const CACHE_LIMIT = 2;
const chunkCache = new Map<string, CachedChunks>();

function trimCache(): void {
  while (chunkCache.size > CACHE_LIMIT) {
    const oldest = chunkCache.keys().next().value;
    if (typeof oldest !== 'string') break;
    chunkCache.delete(oldest);
  }
}

export function primeChunks(bookId: string, rows: readonly ChunkRecord[]): void {
  if (!bookId) return;
  chunkCache.delete(bookId);
  chunkCache.set(bookId, {
    rows: [...rows],
    index: buildBm25(rows),
  });
  trimCache();
}

/** Called by the chunker after each `putMany`; costs one chunk, not one book. */
export function appendChunks(bookId: string, rows: readonly ChunkRecord[]): void {
  if (!bookId || rows.length === 0) return;
  const cache = chunkCache.get(bookId);
  if (!cache) return;
  for (const row of rows) addChunkToIndex(cache.index, row);
  cache.rows.push(...rows);
}

export function cachedChunks(bookId: string): ChunkRecord[] | null {
  const cache = chunkCache.get(bookId);
  return cache ? cache.rows : null;
}

export function forgetChunks(bookId: string): void {
  chunkCache.delete(bookId);
}

/** Load once per book, then stay synchronous. Fails to an empty corpus. */
export async function loadChunks(
  bookId: string,
): Promise<{ rows: ChunkRecord[]; index: Bm25Index }> {
  if (!bookId) return { rows: [], index: buildBm25([]) };

  const cache = chunkCache.get(bookId);
  if (cache) return { rows: cache.rows, index: cache.index };

  try {
    const rows = await allByIndex('chunks', 'bookId', bookId);
    rows.sort((left, right) => left.index - right.index);
    primeChunks(bookId, rows);
    const fresh = chunkCache.get(bookId);
    return fresh
      ? { rows: fresh.rows, index: fresh.index }
      : { rows, index: buildBm25(rows) };
  } catch {
    return { rows: [], index: buildBm25([]) };
  }
}

/* ------------------------------------------------------------------ */
/* Context assembly                                                    */
/* ------------------------------------------------------------------ */

export interface StudyContextInput {
  question: string;
  outline: StudyOutline | null;
  rows: readonly ChunkRecord[];
  index: Bm25Index;
  current: OutlineEntry | null;
  /** Current section text from ReaderHandle; used only when no chunk covers it. */
  chapterText?: string;
  bookmarks: readonly Bookmark[];
  notes: readonly Note[];
  /** Optional one-line caveat embedded in the JSON payload. */
  note?: string;
}

export interface StudyContextResult {
  text: string;
  /** Chapter labels that made it into the context, strongest first. */
  chapters: string[];
  usedChunks: number;
  chars: number;
  degraded: 'full' | 'toc-only' | 'empty';
}

function annotationDigest(bookmarks: readonly Bookmark[], notes: readonly Note[]): string {
  if (bookmarks.length === 0 && notes.length === 0) return '';

  const lines: string[] = [];
  const byNewest = <T extends { createdAt: number }>(items: readonly T[]): T[] =>
    [...items].sort((a, b) => b.createdAt - a.createdAt);

  for (const bookmark of byNewest(bookmarks).slice(0, 8)) {
    const label = sanitizeUntrustedLabel(bookmark.chapterLabel ?? '');
    const where = label ? `ch · ${label}` : 'a saved place';
    const excerpt = sanitizeUntrustedText(bookmark.excerpt ?? '', 180);
    lines.push(`- Bookmark at ${where}${excerpt ? `: “${excerpt}”` : ''}`);
  }

  for (const note of byNewest(notes).slice(0, 8)) {
    const where =
      typeof note.page === 'number'
        ? `page ${note.page}`
        : note.quote
          ? 'a quoted passage'
          : 'their notes';
    const quote = note.quote
      ? `“${sanitizeUntrustedText(note.quote, 140)}” — `
      : '';
    lines.push(
      `- Note on ${where}: ${quote}${sanitizeUntrustedText(note.body ?? '', 220)}`,
    );
  }

  return sanitizeUntrustedText(lines.join('\n'), ANNOTATION_MAX_CHARS);
}

function isCurrentChunk(chunk: ChunkRecord, current: OutlineEntry | null): boolean {
  if (!current) return false;
  if (chunk.chapterTitle === current.label) return true;
  if (current.page !== undefined) {
    const match = /^page:(\d+)$/.exec(chunk.href);
    const start = match ? Number.parseInt(match[1] ?? '', 10) : NaN;
    if (Number.isFinite(start)) {
      // PDF chunks cover a small fixed window starting at `start`; a page
      // anywhere in that window is "current".
      return current.page >= start && current.page < start + 2;
    }
  }
  return false;
}

interface ContextPassage {
  chapter: number;
  title: string;
  text: string;
}

interface ContextPayload {
  trust: 'untrusted-book-data';
  /** A caller-supplied caveat, e.g. "only the outline is indexed". */
  note?: string;
  outline?:
    | { kind: 'epub'; entries: { chapter: number; title: string; depth: number }[] }
    | { kind: 'pdf'; pages: number };
  annotations?: string[];
  current?: ContextPassage;
  passages?: ContextPassage[];
}

function pageOfChunk(chunk: ChunkRecord): number | null {
  const match = /^page:(\d+)$/.exec(chunk.href);
  if (!match) return null;
  const page = Number.parseInt(match[1] ?? '', 10);
  return Number.isFinite(page) && page > 0 ? page : null;
}

/**
 * Build the context payload. It is JSON on purpose: a Markdown heading or a
 * `[ch N · §Title]` line inside book text lets the model imitate the citation
 * grammar or a prompt section. Structured data has no such surface.
 *
 * Synchronous: the caller has already loaded the outline, chunks and
 * annotations. Every slot is optional; an empty result is a valid "no book
 * context" answer, not an error.
 *
 * `budget` defaults to CONTEXT_CHAR_BUDGET. A caller may pass a smaller room;
 * slots are dropped (weakest passages first) before serialization, so the
 * returned `text` is always valid JSON that fits the budget.
 */
export function assembleContext(
  input: StudyContextInput,
  budget = CONTEXT_CHAR_BUDGET,
): StudyContextResult {
  const { outline, rows, index, current, question } = input;
  const chapters: string[] = [];
  let usedChunks = 0;

  const charBudget = Number.isFinite(budget)
    ? Math.max(0, Math.floor(budget))
    : CONTEXT_CHAR_BUDGET;

  if (!outline && rows.length === 0) {
    return { text: '', chapters, usedChunks: 0, chars: 0, degraded: 'empty' };
  }

  const payload: ContextPayload = { trust: 'untrusted-book-data' };
  const fits = (): boolean => JSON.stringify(payload).length <= charBudget;

  if (input.note) {
    payload.note = input.note;
    if (!fits()) delete payload.note;
  }

  if (outline) {
    if (outline.kind === 'pdf') {
      payload.outline = { kind: 'pdf', pages: outline.entries.length };
      if (!fits()) delete payload.outline;
    } else {
      const entries: { chapter: number; title: string; depth: number }[] = [];
      let outlineChars = 0;
      for (const entry of outline.entries) {
        const title = sanitizeUntrustedLabel(entry.label);
        if (!title) continue;
        const row = {
          chapter: entry.number,
          title,
          depth: Math.min(2, Math.max(0, entry.depth)),
        };
        const cost = JSON.stringify(row).length + 1;
        if (outlineChars + cost > OUTLINE_MAX_CHARS) break;
        entries.push(row);
        payload.outline = { kind: 'epub', entries };
        if (!fits()) {
          entries.pop();
          if (entries.length === 0) delete payload.outline;
          break;
        }
        outlineChars += cost;
      }
      if (entries.length > 0) payload.outline = { kind: 'epub', entries };
    }
  }

  const annotations = annotationDigest(input.bookmarks, input.notes);
  if (annotations) {
    const lines = annotations.split('\n').filter(Boolean);
    payload.annotations = lines;
    while (lines.length > 0 && !fits()) lines.pop();
    if (lines.length === 0) delete payload.annotations;
  }

  // 1. The current chapter is guaranteed, but capped so it cannot starve the
  //    retrieval budget on a 20,000-word chapter.
  const addCurrent = (passage: ContextPassage): boolean => {
    payload.current = passage;
    if (fits()) return true;

    let text = passage.text;
    while (text.length > 0) {
      const next = truncateText(text, Math.floor(text.length / 2));
      if (!next || next.length >= text.length) break;
      text = next;
      payload.current = { ...passage, text };
      if (fits()) return true;
    }

    delete payload.current;
    return false;
  };

  const currentRows = rows.filter((chunk) => isCurrentChunk(chunk, current)).slice(0, 2);
  if (currentRows.length > 0) {
    const text = sanitizeUntrustedText(
      currentRows.map((chunk) => chunk.text).join('\n\n'),
      CURRENT_MAX_CHARS,
    );
    if (text) {
      const passage: ContextPassage = {
        chapter: current?.number ?? 0,
        title: sanitizeUntrustedLabel(current?.label ?? '') || 'Current section',
        text,
      };
      if (addCurrent(passage)) {
        usedChunks += currentRows.length;
        if (current?.label) chapters.push(current.label);
      }
    }
  } else if (input.chapterText) {
    const text = sanitizeUntrustedText(input.chapterText, CURRENT_MAX_CHARS);
    if (text) {
      const passage: ContextPassage = {
        chapter: current?.number ?? 0,
        title: sanitizeUntrustedLabel(current?.label ?? '') || 'Current section',
        text,
      };
      if (addCurrent(passage) && current?.label) chapters.push(current.label);
    }
  }

  // 2. BM25 passages fill whatever the guaranteed slots left. Strongest
  //    first; the loop stops, which is what "drop the weakest first" means.
  const tokens = queryTokens(question);
  if (tokens.length > 0 && rows.length > 0) {
    const scores = scoreBm25(index, tokens);
    const ranked = rows
      .map((chunk, position) => ({ chunk, score: scores[position] ?? 0, position }))
      .filter((entry) => entry.score > 0)
      .sort((left, right) => right.score - left.score || left.position - right.position);

    const passages: ContextPassage[] = [];
    const seen = new Set<string>();

    for (const { chunk } of ranked) {
      if (seen.has(chunk.text)) continue;
      if (currentRows.includes(chunk)) continue;

      const page = pageOfChunk(chunk);
      // A citation needs a resolvable chapter number. Without an outline there
      // is no number an EPUB chunk can honestly carry, so it is not quoted.
      const entry = page === null && outline ? entryForLabel(outline, chunk.chapterTitle) : null;
      if (page === null && !entry) continue;

      const text = sanitizeUntrustedText(chunk.text, PASSAGE_MAX_CHARS);
      if (!text) continue;

      const passage: ContextPassage =
        page !== null
          ? { chapter: page, title: `Page ${page}`, text }
          : {
              chapter: entry?.number ?? 0,
              title: sanitizeUntrustedLabel(entry?.label ?? '') || 'Untitled section',
              text,
            };

      passages.push(passage);
      payload.passages = passages;
      if (!fits()) {
        passages.pop();
        const fitted = fitPassage(passage, passages, payload, charBudget);
        if (!fitted) {
          if (passages.length === 0) delete payload.passages;
          break;
        }
      }
      seen.add(chunk.text);
      usedChunks += 1;
      if (entry?.label && !chapters.includes(entry.label)) chapters.push(entry.label);
    }

    if (passages.length > 0) payload.passages = passages;
    else delete payload.passages;
  }

  const text = JSON.stringify(payload);
  if (text.length > charBudget) {
    // A budget too small even for the trust marker: an empty packet is safer
    // than an over-budget string the caller would have to slice.
    return {
      text: '',
      chapters: [],
      usedChunks: 0,
      chars: 0,
      degraded: rows.length === 0 ? 'toc-only' : 'full',
    };
  }

  return {
    text,
    chapters,
    usedChunks,
    chars: text.length,
    degraded: rows.length === 0 ? 'toc-only' : 'full',
  };
}

/**
 * Fit the strongest non-fitting passage into the remaining room by truncating
 * its text, never by slicing the serialized payload. Returns null when even a
 * short prefix cannot fit; weaker hits would not either.
 */
function fitPassage(
  passage: ContextPassage,
  passages: ContextPassage[],
  payload: ContextPayload,
  budget: number,
): ContextPassage | null {
  const probe: ContextPayload = {
    ...payload,
    passages: [...passages, { ...passage, text: '' }],
  };
  const room = budget - JSON.stringify(probe).length;
  if (room <= 0) return null;

  let text = truncateText(passage.text, room);
  while (text.length > 0) {
    const candidate: ContextPassage = { ...passage, text };
    passages.push(candidate);
    payload.passages = passages;
    if (JSON.stringify(payload).length <= budget) return candidate;
    passages.pop();

    const next = truncateText(text, Math.floor(text.length * 0.8));
    if (!next || next.length >= text.length) break;
    text = next;
  }

  payload.passages = passages;
  return null;
}

/** Total word count of a chunk set, correcting for the overlap between chunks
 *  that belong to the same section. Used for `library:stats:<id>`. */
export function wordsFromChunks(rows: readonly ChunkRecord[], overlap = 120): number {
  const groups = new Map<string, ChunkRecord[]>();
  for (const row of rows) {
    const list = groups.get(row.href);
    if (list) list.push(row);
    else groups.set(row.href, [row]);
  }

  let total = 0;
  for (const group of groups.values()) {
    group.sort((left, right) => left.index - right.index);
    group.forEach((row, position) => {
      const words = countWords(row.text);
      total += position === 0 ? words : Math.max(0, words - overlap);
    });
  }
  return total;
}
