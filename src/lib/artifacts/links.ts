/**
 * Relationship helpers for the reader's own marks.
 *
 * A note owns `bookmarkIds`; a bookmark's notes are derived by scanning the
 * notes. There is no join table and no links store, so every helper here must
 * survive a link that points at a row the reader deleted, a row corrupted in
 * devtools, or an id copied from another build.
 *
 * Rules:
 *  - malformed values, non-string array entries and unknown ids are ignored,
 *    never thrown;
 *  - order is the caller's order (a note's ids, a ref array), not store order;
 *  - linking replaces the note's set, so adding and removing links use the
 *    same call;
 *  - deleting a bookmark is the store's job; this module only reports what is
 *    missing or linked.
 *
 * Pure module: no browser API at module scope.
 */

import type { Bookmark, Note } from '../contracts';
import { clipText, pageNumber } from './guards';

/** One note never carries more than this many bookmark links. */
export const MAX_NOTE_BOOKMARKS = 32;

/** The prefix is a hint, not proof; a resolved row wins over a bare id. */
export type ArtifactRefKind = 'bookmark' | 'note' | 'unknown';

export interface ArtifactCollections {
  bookmarks?: readonly Bookmark[] | null;
  notes?: readonly Note[] | null;
}

export type ResolvedArtifact =
  | { id: string; kind: 'bookmark'; bookmark: Bookmark }
  | { id: string; kind: 'note'; note: Note };

export interface ArtifactRefResolution {
  /** In first-seen ref order, duplicates removed. */
  resolved: ResolvedArtifact[];
  /** Non-empty string refs that matched no row, in first-seen order. */
  missing: string[];
}

export interface LinkNoteResult {
  note: Note;
  /** Ids kept because they exist in `knownIds`. */
  accepted: string[];
  /** Normalized ids dropped because they are not in `knownIds`. */
  dropped: string[];
}

/**
 * Strings only, trimmed, non-empty, deduped and capped at
 * `MAX_NOTE_BOOKMARKS`. Anything else is an empty list.
 */
export function normalizeBookmarkIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  const seen = new Set<string>();
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MAX_NOTE_BOOKMARKS) break;
  }
  return ids;
}

/** `bm_…` → bookmark, `note_…` → note, anything else → unknown. */
export function artifactRefKind(ref: unknown): ArtifactRefKind {
  if (typeof ref !== 'string') return 'unknown';
  const id = ref.trim();
  if (id.startsWith('bm_')) return 'bookmark';
  if (id.startsWith('note_')) return 'note';
  return 'unknown';
}

function findRow<T extends { id: string }>(
  rows: readonly T[] | null | undefined,
  id: string,
): T | null {
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    if (row && typeof row === 'object' && row.id === id) return row;
  }
  return null;
}

function knownIdSet(knownIds: Iterable<unknown> | null | undefined): Set<string> {
  const known = new Set<string>();
  if (!knownIds) return known;
  try {
    for (const value of knownIds) {
      if (typeof value !== 'string') continue;
      const id = value.trim();
      if (id) known.add(id);
    }
  } catch {
    // A broken iterable is an empty known set; linking then drops every id
    // instead of failing the note write.
  }
  return known;
}

/**
 * Resolve one exact id across both stores. Bookmarks win a (never expected) id
 * collision because that is the order the rest of the rail uses. A missing,
 * blank or non-string ref returns null.
 */
export function resolveArtifactRef(
  ref: unknown,
  artifacts: ArtifactCollections | null | undefined,
): ResolvedArtifact | null {
  if (typeof ref !== 'string') return null;
  const id = ref.trim();
  if (!id) return null;

  const bookmark = findRow(artifacts?.bookmarks, id);
  if (bookmark) return { id, kind: 'bookmark', bookmark };

  const note = findRow(artifacts?.notes, id);
  if (note) return { id, kind: 'note', note };

  return null;
}

/**
 * Resolve a ref array in its own order. Non-string entries are skipped (they
 * cannot be displayed as an id), duplicates collapse to the first occurrence,
 * and unresolved string ids are reported in `missing` rather than throwing.
 */
export function resolveArtifactRefs(
  refs: readonly unknown[] | null | undefined,
  artifacts: ArtifactCollections | null | undefined,
): ArtifactRefResolution {
  const resolved: ResolvedArtifact[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();

  if (!Array.isArray(refs)) return { resolved, missing };

  for (const value of refs) {
    if (typeof value !== 'string') continue;
    const id = value.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const hit = resolveArtifactRef(id, artifacts);
    if (hit) resolved.push(hit);
    else missing.push(id);
  }

  return { resolved, missing };
}

/**
 * Replace a note's bookmark links with the supplied selection, dropping ids
 * that are not in `knownIds`. `accepted` and `dropped` are the report the
 * composer shows; the note itself is always returned, even when every id was
 * dropped, so the body is never lost.
 */
export function linkNoteToBookmarks(
  note: Note,
  bookmarkIds: unknown,
  knownIds: Iterable<unknown> | null | undefined,
): LinkNoteResult {
  const wanted = normalizeBookmarkIds(bookmarkIds);
  const known = knownIdSet(knownIds);
  const accepted = wanted.filter((id) => known.has(id));
  const dropped = wanted.filter((id) => !known.has(id));

  const next: Note = { ...note };
  if (accepted.length > 0) next.bookmarkIds = accepted;
  else delete next.bookmarkIds;

  return { note: next, accepted, dropped };
}

/** Notes linked to one bookmark, in the input order (the store is newest first). */
export function notesForBookmark(
  notes: readonly Note[] | null | undefined,
  bookmarkId: unknown,
): Note[] {
  if (typeof bookmarkId !== 'string') return [];
  const id = bookmarkId.trim();
  if (!id || !Array.isArray(notes)) return [];

  return notes.filter((note) => {
    if (!note) return false;
    return normalizeBookmarkIds(note.bookmarkIds).includes(id);
  });
}

/** Bookmarks a note links to, in the note's own id order; missing ids are omitted. */
export function bookmarksForNote(
  note: Note | null | undefined,
  bookmarks: readonly Bookmark[] | null | undefined,
): Bookmark[] {
  if (!note || !Array.isArray(bookmarks)) return [];

  const byId = new Map<string, Bookmark>();
  for (const bookmark of bookmarks) {
    if (bookmark && typeof bookmark.id === 'string') byId.set(bookmark.id, bookmark);
  }

  const linked: Bookmark[] = [];
  for (const id of normalizeBookmarkIds(note.bookmarkIds)) {
    const bookmark = byId.get(id);
    if (bookmark) linked.push(bookmark);
  }
  return linked;
}

/**
 * A short human label for a chip. A resolved row is authoritative; otherwise
 * the id prefix picks a neutral noun. Unknown refs say "Unavailable mark" so a
 * stale chip is muted, never a crash.
 */
export function artifactRefLabel(
  ref: unknown,
  resolved: ResolvedArtifact | null | undefined,
): string {
  if (resolved?.kind === 'bookmark') {
    const bookmark = resolved.bookmark;
    if (bookmark) {
      const chapter = clipText(bookmark.chapterLabel, 64);
      if (chapter) return chapter;
      const page = pageNumber(bookmark.page);
      if (page !== null) return `Page ${page}`;
      return clipText(bookmark.excerpt, 60) || 'Bookmark';
    }
  }

  if (resolved?.kind === 'note') {
    const note = resolved.note;
    if (note) {
      return clipText(note.body, 60) || clipText(note.quote, 60) || 'Note';
    }
  }

  const kind = artifactRefKind(ref);
  if (kind === 'bookmark') return 'Bookmark';
  if (kind === 'note') return 'Note';
  return 'Unavailable mark';
}
