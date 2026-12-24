/**
 * Reads and writes for `bookmarks` and `notes`.
 *
 * Every row goes through the frozen DB helpers and the frozen contracts; there
 * is no localStorage shadow copy and no second shape. The functions here are
 * the only artifact persistence surface, so Phase 10's chat context and
 * Phase 13's tests can load the same rows the panel shows.
 *
 * Runtime normalisation is deliberate: `Bookmark` and `Note` are compile-time
 * shapes, but rows can come from a previous build or a devtools edit. A
 * corrupt row is dropped or repaired rather than crashing the rail.
 *
 * PDF highlights are ordinary `Note` rows with `kind: 'highlight'`, page-
 * relative `rects` and a `color`. There is no second store and no schema bump,
 * so book deletion's existing note cascade already takes them with it.
 *
 * A note may point at a `noteGroups` row through `groupId`. The group store is
 * owned by `groups.ts`; a missing or stale id renders the note as ungrouped and
 * never hides its body.
 *
 * No browser API at module scope.
 */

import type {
  Bookmark,
  BookRecord,
  Note,
  PdfHighlightColor,
  PdfHighlightRect,
} from '../contracts';
import { allByIndex, del, get, put } from '../db';
import { newId } from '../storage/id';
import {
  highlightBody,
  highlightColor,
  highlightQuote,
  highlightRects,
  normalizeHighlightDraft,
  pageNumber,
} from './guards';
import { normalizeBookmarkIds } from './links';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function normalizeBookmark(raw: unknown): Bookmark | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.bookId !== 'string' || !raw.bookId) return null;
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) return null;

  const page = pageNumber(raw.page);
  const cfiRange =
    typeof raw.cfiRange === 'string' && raw.cfiRange.trim() ? raw.cfiRange.trim() : '';
  return {
    id: raw.id,
    bookId: raw.bookId,
    cfi: typeof raw.cfi === 'string' ? raw.cfi : '',
    ...(cfiRange ? { cfiRange } : {}),
    ...(page !== null ? { page } : {}),
    chapterLabel: typeof raw.chapterLabel === 'string' ? raw.chapterLabel : '',
    excerpt: typeof raw.excerpt === 'string' ? raw.excerpt : '',
    createdAt: raw.createdAt,
  };
}

function normalizeNote(raw: unknown): Note | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.bookId !== 'string' || !raw.bookId) return null;
  if (typeof raw.body !== 'string') return null;
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) return null;

  const page = pageNumber(raw.page);
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : raw.createdAt;
  const cfi = typeof raw.cfi === 'string' && raw.cfi.trim() ? raw.cfi.trim() : '';
  const quote = typeof raw.quote === 'string' && raw.quote.trim() ? raw.quote : '';
  const bookmarkIds = normalizeBookmarkIds(raw.bookmarkIds);
  const groupId =
    typeof raw.groupId === 'string' && raw.groupId.trim() ? raw.groupId.trim() : '';
  const source: Note['source'] =
    raw.source === 'voice'
      ? 'voice'
      : raw.source === 'chat'
        ? 'chat'
        : raw.source === 'quick'
          ? 'quick'
          : 'typed';
  const taskId = typeof raw.taskId === 'string' && raw.taskId.trim() ? raw.taskId.trim() : '';
  const proposalId =
    typeof raw.proposalId === 'string' && raw.proposalId.trim()
      ? raw.proposalId.trim()
      : '';

  const base = {
    id: raw.id,
    bookId: raw.bookId,
    ...(cfi ? { cfi } : {}),
    ...(page !== null ? { page } : {}),
    body: raw.body,
    source,
    ...(groupId ? { groupId } : {}),
    ...(bookmarkIds.length > 0 ? { bookmarkIds } : {}),
    ...(taskId ? { taskId } : {}),
    ...(proposalId ? { proposalId } : {}),
    createdAt: raw.createdAt,
    updatedAt,
  };

  if (raw.kind === 'highlight') {
    const highlightText = highlightQuote(raw.quote);
    const rects = highlightRects(raw.rects);

    // A highlight needs its page and words to be a highlight. A corrupt row
    // that still has prose is repaired into a normal note; a pure highlight
    // that lost its anchor has nothing left to show and is dropped.
    if (page === null || !highlightText) {
      if (!raw.body.trim()) return null;
      return { ...base, ...(highlightText ? { quote: highlightText } : {}) };
    }

    return {
      ...base,
      quote: highlightText,
      body: highlightBody(raw.body),
      kind: 'highlight',
      rects,
      color: highlightColor(raw.color) ?? 'accent',
    };
  }

  // Ordinary notes are prose: an empty body is a corrupt row, not a
  // quote-only highlight. Old rows without `kind`/`rects` keep loading here.
  if (!raw.body.trim()) return null;

  return {
    ...base,
    ...(quote ? { quote } : {}),
    ...(raw.kind === 'note' ? { kind: 'note' as const } : {}),
  };
}

/** Oldest first: a bookmark list reads like the book. Stable tie-break by id. */
export function sortBookmarks(rows: readonly Bookmark[]): Bookmark[] {
  return [...rows].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** Newest first: the note you just wrote is at the top. Stable tie-break by id. */
export function sortNotes(rows: readonly Note[]): Note[] {
  return [...rows].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
}

/** Every bookmark for one book, oldest first. */
export async function listBookmarks(bookId: string): Promise<Bookmark[]> {
  if (!bookId) return [];
  const rows = await allByIndex('bookmarks', 'bookId', bookId);
  const normalized: Bookmark[] = [];
  for (const row of rows) {
    const bookmark = normalizeBookmark(row);
    if (bookmark) normalized.push(bookmark);
  }
  return sortBookmarks(normalized);
}

/** Every note for one book, newest first. */
export async function listNotes(bookId: string): Promise<Note[]> {
  if (!bookId) return [];
  const rows = await allByIndex('notes', 'bookId', bookId);
  const normalized: Note[] = [];
  for (const row of rows) {
    const note = normalizeNote(row);
    if (note) normalized.push(note);
  }
  return sortNotes(normalized);
}

/** Every highlight for one book, newest first. */
export async function listHighlights(bookId: string): Promise<Note[]> {
  const notes = await listNotes(bookId);
  return notes.filter((note) => note.kind === 'highlight');
}

/** One round-trip for callers that need both lists (Phase 10's digest). */
export async function loadArtifacts(
  bookId: string,
): Promise<{ bookmarks: Bookmark[]; notes: Note[] }> {
  const [bookmarks, notes] = await Promise.all([listBookmarks(bookId), listNotes(bookId)]);
  return { bookmarks, notes };
}

/** Book metadata for the panel's "no book open" / orphan-row states. */
export async function loadBookRecord(bookId: string): Promise<BookRecord | undefined> {
  if (!bookId) return undefined;
  return get('books', bookId);
}

export interface BookmarkDraft {
  bookId: string;
  /** Required by the contract. PDFs pass ''. */
  cfi?: string;
  /** Selected word/section range; omitted for point/page bookmarks. */
  cfiRange?: string;
  page?: number;
  chapterLabel: string;
  excerpt: string;
}

/** Build (but do not write) a bookmark with a fresh id and timestamp. */
export function makeBookmark(draft: BookmarkDraft): Bookmark {
  const page = pageNumber(draft.page);
  const cfiRange =
    typeof draft.cfiRange === 'string' && draft.cfiRange.trim() ? draft.cfiRange.trim() : '';
  return {
    id: newId('bm'),
    bookId: draft.bookId,
    cfi: draft.cfi ?? '',
    ...(cfiRange ? { cfiRange } : {}),
    ...(page !== null ? { page } : {}),
    chapterLabel: draft.chapterLabel,
    excerpt: draft.excerpt,
    createdAt: Date.now(),
  };
}

export interface NoteDraft {
  bookId: string;
  cfi?: string;
  page?: number;
  quote?: string;
  body: string;
  source?: Note['source'];
  /** Group preselected by the composer's active filter. */
  groupId?: string;
  /** Link targets from the composer; normalized and capped by `makeNote`. */
  bookmarkIds?: readonly string[];
  /** Ask provenance; makes a proposed note save-once. */
  taskId?: string;
  proposalId?: string;
}

/** Build (but do not write) a note with fresh timestamps. */
export function makeNote(draft: NoteDraft): Note {
  const now = Date.now();
  const page = pageNumber(draft.page);
  const cfi = typeof draft.cfi === 'string' && draft.cfi.trim() ? draft.cfi.trim() : '';
  const quote = typeof draft.quote === 'string' && draft.quote.trim() ? draft.quote : '';
  const groupId =
    typeof draft.groupId === 'string' && draft.groupId.trim() ? draft.groupId.trim() : '';
  const bookmarkIds = normalizeBookmarkIds(draft.bookmarkIds);
  const taskId = typeof draft.taskId === 'string' && draft.taskId.trim() ? draft.taskId.trim() : '';
  const proposalId =
    typeof draft.proposalId === 'string' && draft.proposalId.trim()
      ? draft.proposalId.trim()
      : '';

  return {
    id: newId('note'),
    bookId: draft.bookId,
    ...(cfi ? { cfi } : {}),
    ...(page !== null ? { page } : {}),
    ...(quote ? { quote } : {}),
    body: draft.body,
    source: draft.source ?? 'typed',
    ...(groupId ? { groupId } : {}),
    ...(bookmarkIds.length > 0 ? { bookmarkIds } : {}),
    ...(taskId ? { taskId } : {}),
    ...(proposalId ? { proposalId } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export async function saveBookmark(bookmark: Bookmark): Promise<void> {
  await put('bookmarks', bookmark);
}

export async function saveNote(note: Note): Promise<void> {
  // Whole-row put: `bookmarkIds` (and every other optional field) survive even
  // when the caller built the note outside `makeNote`. Normalize the links
  // once more so a hand-edited row cannot exceed the cap.
  const row: Note = { ...note };

  if (note.kind === 'highlight') {
    // A highlight is the one row that may have an empty body. It still needs
    // a page, the selected words and at least one rectangle.
    const fields = normalizeHighlightDraft(note);
    if (!fields) {
      throw new Error('A highlight needs a page, the selected words and at least one rectangle.');
    }
    row.page = fields.page;
    row.quote = fields.quote;
    row.body = fields.body;
    row.kind = 'highlight';
    row.rects = fields.rects;
    row.color = fields.color;
  } else if (!note.body.trim()) {
    // A normal note is prose. Only a highlight may stand on the quote alone.
    throw new Error('A note needs a body.');
  }

  const bookmarkIds = normalizeBookmarkIds(note.bookmarkIds);
  if (bookmarkIds.length > 0) row.bookmarkIds = bookmarkIds;
  else delete row.bookmarkIds;

  const taskId = typeof note.taskId === 'string' ? note.taskId.trim() : '';
  if (taskId) row.taskId = taskId;
  else delete row.taskId;

  const proposalId = typeof note.proposalId === 'string' ? note.proposalId.trim() : '';
  if (proposalId) row.proposalId = proposalId;
  else delete row.proposalId;

  // A blank group id means ungrouped; never store the empty string.
  const groupId = typeof note.groupId === 'string' ? note.groupId.trim() : '';
  if (groupId) row.groupId = groupId;
  else delete row.groupId;

  await put('notes', row);
}

/** Rect lists are normalized/rounded, so exact equality is safe here. */
function sameRectSet(
  a: readonly PdfHighlightRect[],
  b: readonly PdfHighlightRect[],
): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (!left || !right) return false;
    if (
      left.x !== right.x ||
      left.y !== right.y ||
      left.w !== right.w ||
      left.h !== right.h
    ) {
      return false;
    }
  }
  return true;
}

export interface HighlightDraft {
  bookId: string;
  /** 1-based PDF page. */
  page: number;
  /** The selected words, capped at 2,000 characters. */
  quote: string;
  /** Page-relative rectangles from `normalizeRects`, capped at 200. */
  rects: readonly PdfHighlightRect[];
  color?: PdfHighlightColor;
  /** Optional prose. Omitted/empty is a pure highlight that shows its quote. */
  body?: string;
}

/**
 * Create a highlight, or return the identical one that already exists.
 *
 * Identity is the page, the normalized quote and the rectangle set — the three
 * things that make it the same passage. Colour and body are not part of it:
 * re-highlighting the same words is idempotent, and the copy is edited through
 * `updateHighlight`. Invalid drafts reject with one reader-facing sentence.
 */
export async function saveHighlight(draft: HighlightDraft): Promise<Note> {
  const bookId = typeof draft.bookId === 'string' ? draft.bookId.trim() : '';
  if (!bookId) throw new Error('A highlight needs a book.');

  const fields = normalizeHighlightDraft(draft);
  if (!fields) {
    throw new Error('A highlight needs a page, the selected words and at least one rectangle.');
  }

  const existing = (await listHighlights(bookId)).find(
    (note) =>
      note.page === fields.page &&
      note.quote === fields.quote &&
      sameRectSet(note.rects ?? [], fields.rects),
  );
  if (existing) return existing;

  const now = Date.now();
  const note: Note = {
    id: newId('note'),
    bookId,
    page: fields.page,
    quote: fields.quote,
    body: fields.body,
    source: 'typed',
    kind: 'highlight',
    rects: fields.rects,
    color: fields.color,
    createdAt: now,
    updatedAt: now,
  };

  await saveNote(note);
  return note;
}

export interface HighlightUpdate {
  /** Omit to keep the current body; '' makes it a pure highlight again. */
  body?: string;
  /** Omit to keep the current tint. */
  color?: PdfHighlightColor;
}

/**
 * Edit a highlight's body and/or colour. The page, quote and rects never move
 * here. Missing ids and ordinary notes return null; storage failures reject.
 */
export async function updateHighlight(
  id: string,
  update: HighlightUpdate,
): Promise<Note | null> {
  if (!id) return null;

  const existing = normalizeNote(await get('notes', id));
  if (!existing || existing.kind !== 'highlight') return null;

  let body = existing.body;
  if (update.body !== undefined) {
    if (typeof update.body !== 'string') return null;
    body = highlightBody(update.body);
  }

  let color = existing.color ?? 'accent';
  if (update.color !== undefined) {
    // Unknown tints repair to the stored colour instead of losing a body edit.
    color = highlightColor(update.color) ?? color;
  }

  const merged: Note = {
    ...existing,
    body,
    color,
    updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
  };
  await put('notes', merged);
  return merged;
}

/**
 * Delete one highlight row. False means the id is missing or names an ordinary
 * note; `removeNote` stays the delete path for those. Corrupt highlight rows
 * are still deleted — the raw `kind` is enough, no field repair required.
 */
export async function deleteHighlight(id: string): Promise<boolean> {
  if (!id) return false;
  const row = await get('notes', id);
  if (!row || row.kind !== 'highlight') return false;
  await del('notes', id);
  return true;
}

export interface NoteUpdate {
  body?: string;
  cfi?: string;
  page?: number;
  quote?: string;
  /** Full replacement group. Omit to keep it; '' or null ungroups. */
  groupId?: string | null;
  /** Full replacement selection. Omit it to keep the note's current links. */
  bookmarkIds?: readonly string[];
}

/**
 * Merge a partial edit into a stored note and write it back. Missing or
 * corrupt rows return null instead of resurrecting a half note; database
 * failures still reject so the UI can restore its draft. An omitted
 * `bookmarkIds` preserves the existing links.
 */
export async function updateNote(id: string, update: NoteUpdate): Promise<Note | null> {
  if (!id) return null;

  const existing = normalizeNote(await get('notes', id));
  if (!existing) return null;

  const merged = normalizeNote({
    ...existing,
    ...(update.body !== undefined ? { body: update.body } : {}),
    ...(update.cfi !== undefined ? { cfi: update.cfi } : {}),
    ...(update.page !== undefined ? { page: update.page } : {}),
    ...(update.quote !== undefined ? { quote: update.quote } : {}),
    ...(update.groupId !== undefined ? { groupId: update.groupId ?? '' } : {}),
    ...(update.bookmarkIds !== undefined ? { bookmarkIds: update.bookmarkIds } : {}),
    updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
  });
  if (!merged) return null;

  await put('notes', merged);
  return merged;
}

/**
 * Delete a bookmark, then best-effort remove its id from the book's notes.
 * The bookmark row is the only thing delete is allowed to fail on: once it is
 * gone, a note that still carries the stale id renders as an unavailable chip,
 * so a failed prune must never turn a successful delete into an error.
 *
 * Notes are never deleted here, and `removeNote` never touches bookmarks.
 */
export async function removeBookmark(id: string): Promise<void> {
  const bookmark = await get('bookmarks', id);
  await del('bookmarks', id);

  const bookId = bookmark?.bookId;
  if (!bookId) return;

  try {
    const rows = await allByIndex('notes', 'bookId', bookId);
    for (const row of rows) {
      const note = normalizeNote(row);
      if (!note || !note.bookmarkIds?.includes(id)) continue;

      const remaining = normalizeBookmarkIds(
        note.bookmarkIds.filter((bookmarkId) => bookmarkId !== id),
      );
      const next: Note = { ...note };
      if (remaining.length > 0) next.bookmarkIds = remaining;
      else delete next.bookmarkIds;
      await put('notes', next);
    }
  } catch {
    // Best effort by design; see the function comment.
  }
}

export async function removeNote(id: string): Promise<void> {
  await del('notes', id);
}
