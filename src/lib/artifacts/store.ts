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
 * No browser API at module scope.
 */

import type { Bookmark, BookRecord, Note } from '../contracts';
import { allByIndex, del, get, put } from '../db';
import { newId } from '../storage/id';
import { pageNumber } from './guards';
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
  return {
    id: raw.id,
    bookId: raw.bookId,
    cfi: typeof raw.cfi === 'string' ? raw.cfi : '',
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
  const source =
    raw.source === 'voice' ? 'voice' : raw.source === 'chat' ? 'chat' : 'typed';
  const taskId = typeof raw.taskId === 'string' && raw.taskId.trim() ? raw.taskId.trim() : '';
  const proposalId =
    typeof raw.proposalId === 'string' && raw.proposalId.trim()
      ? raw.proposalId.trim()
      : '';

  return {
    id: raw.id,
    bookId: raw.bookId,
    ...(cfi ? { cfi } : {}),
    ...(page !== null ? { page } : {}),
    ...(quote ? { quote } : {}),
    body: raw.body,
    source,
    ...(bookmarkIds.length > 0 ? { bookmarkIds } : {}),
    ...(taskId ? { taskId } : {}),
    ...(proposalId ? { proposalId } : {}),
    createdAt: raw.createdAt,
    updatedAt,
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
  page?: number;
  chapterLabel: string;
  excerpt: string;
}

/** Build (but do not write) a bookmark with a fresh id and timestamp. */
export function makeBookmark(draft: BookmarkDraft): Bookmark {
  const page = pageNumber(draft.page);
  return {
    id: newId('bm'),
    bookId: draft.bookId,
    cfi: draft.cfi ?? '',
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
  const bookmarkIds = normalizeBookmarkIds(note.bookmarkIds);
  const row: Note = { ...note };
  if (bookmarkIds.length > 0) row.bookmarkIds = bookmarkIds;
  else delete row.bookmarkIds;

  const taskId = typeof note.taskId === 'string' ? note.taskId.trim() : '';
  if (taskId) row.taskId = taskId;
  else delete row.taskId;

  const proposalId = typeof note.proposalId === 'string' ? note.proposalId.trim() : '';
  if (proposalId) row.proposalId = proposalId;
  else delete row.proposalId;

  await put('notes', row);
}

export interface NoteUpdate {
  body?: string;
  cfi?: string;
  page?: number;
  quote?: string;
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
