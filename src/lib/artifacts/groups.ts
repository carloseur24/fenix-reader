/**
 * Note groups: named, per-book buckets for notes.
 *
 * Groups live in their own `noteGroups` store (IndexedDB v3) and a note points
 * at one with `groupId`. The relationship is one-way on purpose: deleting a
 * group only clears `groupId` on its notes, so a reader can never lose a note
 * body by tidying a list. Deleting a book cascades the group rows.
 *
 * The vocabulary group is system-owned. It is created lazily by
 * `ensureVocabularyGroup`, keeps the reserved `vocabulary` slug for `@`
 * mentions, and refuses rename/delete. Custom groups are freely editable.
 *
 * Rows are normalised on read, exactly like notes and bookmarks: a corrupt or
 * hand-edited row is repaired or dropped instead of crashing the panel.
 *
 * No browser API at module scope.
 */

import type { Note, NoteGroup, NoteGroupColor } from '../contracts';
import { NOTE_GROUP_COLORS } from '../contracts';
import { allByIndex, del, get, put, putMany } from '../db';
import { newId } from '../storage/id';
import { listNotes, updateNote } from './store';

/**
 * At most this many groups per book. The lazily created vocabulary group is
 * exempt from creation checks so a capture can never be blocked by the cap.
 */
export const MAX_GROUPS_PER_BOOK = 50;

/** A group name is one line, capped at 40 characters. */
export const MAX_GROUP_NAME = 40;

/** A slug is lowercase ASCII, capped at 32 characters. */
export const MAX_GROUP_SLUG = 32;

/** The reserved slug for the system vocabulary group. */
export const VOCABULARY_GROUP_SLUG = 'vocabulary';

/** The stored name of the vocabulary group; the UI shows a localized label. */
export const VOCABULARY_GROUP_NAME = 'Vocabulary';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function finiteTime(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** One valid group tint, or null for anything else. */
function groupColor(value: unknown): NoteGroupColor | null {
  return NOTE_GROUP_COLORS.includes(value as NoteGroupColor)
    ? (value as NoteGroupColor)
    : null;
}

/**
 * A display name: collapsed whitespace, trimmed, capped at `MAX_GROUP_NAME`.
 * Empty or non-string input becomes '' so callers can reject it.
 */
export function normalizeGroupName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const collapsed = value.replace(/\s+/gu, ' ').trim();
  if (!collapsed) return '';
  return Array.from(collapsed).slice(0, MAX_GROUP_NAME).join('').trimEnd();
}

/**
 * A group handle: lowercase ASCII, spaces and punctuation collapsed to single
 * underscores, leading/trailing underscores removed, capped at
 * `MAX_GROUP_SLUG`. Empty or non-sluggable input becomes ''.
 */
export function normalizeGroupSlug(value: unknown): string {
  if (typeof value !== 'string') return '';
  const ascii = value.normalize('NFD').replace(/[\u0300-\u036f]/gu, '');
  return ascii
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+/u, '')
    .slice(0, MAX_GROUP_SLUG)
    .replace(/_+$/u, '');
}

/** Repair one stored row. Missing id/bookId or an empty name drops it. */
function normalizeGroup(raw: unknown): NoteGroup | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.bookId !== 'string' || !raw.bookId) return null;

  const name = normalizeGroupName(raw.name);
  if (!name) return null;

  const slug = normalizeGroupSlug(raw.slug) || normalizeGroupSlug(name);
  if (!slug) return null;

  const createdAt = finiteTime(raw.createdAt) ?? finiteTime(raw.updatedAt) ?? Date.now();
  const updatedAt = finiteTime(raw.updatedAt) ?? createdAt;
  const color = groupColor(raw.color);
  // The reserved slug is system-owned even when a pre-v3 row lost the flag.
  const system = raw.system === true || slug === VOCABULARY_GROUP_SLUG;

  return {
    id: raw.id,
    bookId: raw.bookId,
    name,
    slug,
    ...(color ? { color } : {}),
    ...(system ? { system: true } : {}),
    createdAt,
    updatedAt,
  };
}

/** A free slug: the vocabulary slug stays reserved for the system group. */
async function uniqueSlug(bookId: string, base: string, ignoreId?: string): Promise<string> {
  const rows = await allByIndex('noteGroups', 'bookId', bookId);
  const taken = new Set<string>([VOCABULARY_GROUP_SLUG]);
  for (const row of rows) {
    if (ignoreId && row.id === ignoreId) continue;
    const slug = normalizeGroupSlug(row.slug);
    if (slug) taken.add(slug);
  }

  const root = normalizeGroupSlug(base) || 'group';
  if (!taken.has(root)) return root;

  for (let n = 2; n <= MAX_GROUPS_PER_BOOK + 2; n += 1) {
    const suffix = `_${n}`;
    const stem = root.slice(0, Math.max(0, MAX_GROUP_SLUG - suffix.length)).replace(/_+$/u, '');
    const candidate = `${stem}${suffix}`;
    if (stem && !taken.has(candidate)) return candidate;
  }

  const suffix = `_${Date.now().toString(36).slice(-4)}`;
  return `${root.slice(0, Math.max(1, MAX_GROUP_SLUG - suffix.length))}${suffix}`;
}

/**
 * Every group for one book: system groups first, then oldest first, tie-broken
 * by name. Corrupt rows are silently dropped.
 */
export async function listGroups(bookId: string): Promise<NoteGroup[]> {
  if (!bookId) return [];
  const rows = await allByIndex('noteGroups', 'bookId', bookId);
  const groups: NoteGroup[] = [];
  for (const row of rows) {
    const group = normalizeGroup(row);
    if (group) groups.push(group);
  }
  return groups.sort(
    (a, b) =>
      Number(Boolean(b.system)) - Number(Boolean(a.system)) ||
      a.createdAt - b.createdAt ||
      a.name.localeCompare(b.name),
  );
}

/** One group by id, or undefined when it is missing or corrupt. */
export async function getGroup(id: string): Promise<NoteGroup | undefined> {
  if (!id) return undefined;
  return normalizeGroup(await get('noteGroups', id)) ?? undefined;
}

/** Resolve an `@slug` mention for one book. Input is normalized first. */
export async function groupBySlug(
  bookId: string,
  slug: string,
): Promise<NoteGroup | undefined> {
  const wanted = normalizeGroupSlug(slug);
  if (!bookId || !wanted) return undefined;
  const groups = await listGroups(bookId);
  return groups.find((group) => group.slug === wanted);
}

export interface CreateGroupOptions {
  color?: NoteGroupColor;
}

/**
 * Create a custom group. The slug is derived from the name and made unique per
 * book; a duplicate name is allowed. Rejects with one reader-facing sentence
 * when the book id/name is missing or the book's group cap is reached.
 */
export async function createGroup(
  bookId: string,
  name: string,
  options: CreateGroupOptions = {},
): Promise<NoteGroup> {
  const owner = typeof bookId === 'string' ? bookId.trim() : '';
  if (!owner) throw new Error('A group needs a book.');

  const normalizedName = normalizeGroupName(name);
  if (!normalizedName) throw new Error('A group needs a name.');

  const rows = await allByIndex('noteGroups', 'bookId', owner);
  if (rows.length >= MAX_GROUPS_PER_BOOK) {
    throw new Error(`A book can have at most ${MAX_GROUPS_PER_BOOK} groups.`);
  }

  const now = Date.now();
  const color = groupColor(options?.color);
  const group: NoteGroup = {
    id: newId('grp'),
    bookId: owner,
    name: normalizedName,
    slug: await uniqueSlug(owner, normalizeGroupSlug(normalizedName)),
    ...(color ? { color } : {}),
    createdAt: now,
    updatedAt: now,
  };
  await put('noteGroups', group);
  return group;
}

/**
 * Rename a custom group and re-derive its slug. Returns null for a missing or
 * system-owned group (the vocabulary group refuses rename). An empty name is
 * an invalid draft and rejects.
 */
export async function renameGroup(id: string, name: string): Promise<NoteGroup | null> {
  if (!id) return null;
  const existing = await getGroup(id);
  if (!existing || existing.system) return null;

  const normalizedName = normalizeGroupName(name);
  if (!normalizedName) throw new Error('A group needs a name.');

  const updated: NoteGroup = {
    ...existing,
    name: normalizedName,
    slug: await uniqueSlug(
      existing.bookId,
      normalizeGroupSlug(normalizedName),
      existing.id,
    ),
    updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
  };
  await put('noteGroups', updated);
  return updated;
}

export interface DeleteGroupResult {
  deleted: boolean;
  /** Notes moved to "Ungrouped"; their bodies were not touched. */
  ungrouped: number;
}

/**
 * Delete a custom group and ungroup its notes. Note bodies, quotes, links and
 * provenance survive; only `groupId` is removed. System groups refuse deletion
 * and return `{ deleted: false, ungrouped: 0 }`.
 */
export async function deleteGroup(id: string): Promise<DeleteGroupResult> {
  const group = id ? await getGroup(id) : undefined;
  if (!group || group.system) return { deleted: false, ungrouped: 0 };

  const rows = await allByIndex('notes', 'bookId', group.bookId);
  const ungroupedRows: Note[] = [];
  const now = Date.now();
  for (const row of rows) {
    // Match the trimmed id `normalizeNote` exposes, so a padded legacy value
    // is ungrouped too instead of becoming an orphan.
    const noteGroupId = typeof row.groupId === 'string' ? row.groupId.trim() : '';
    if (noteGroupId !== group.id) continue;
    const previous = finiteTime(row.updatedAt) ?? now;
    const next: Note = { ...row, updatedAt: Math.max(now, previous + 1) };
    delete next.groupId;
    ungroupedRows.push(next);
  }

  if (ungroupedRows.length > 0) await putMany('notes', ungroupedRows);
  await del('noteGroups', group.id);
  return { deleted: true, ungrouped: ungroupedRows.length };
}

/**
 * Find or create the system vocabulary group for one book. The row is created
 * lazily because most readers never capture a word. A legacy non-system row
 * that already owns the reserved slug is promoted instead of duplicated.
 *
 * A capture must never fail because the reader filled the custom-group cap, so
 * the system row is exempt from `MAX_GROUPS_PER_BOOK`.
 */
export async function ensureVocabularyGroup(bookId: string): Promise<NoteGroup> {
  const owner = typeof bookId === 'string' ? bookId.trim() : '';
  if (!owner) throw new Error('A group needs a book.');

  const groups = await listGroups(owner);
  const existing = groups.find((group) => group.slug === VOCABULARY_GROUP_SLUG);
  if (existing) {
    if (existing.system) return existing;
    const promoted: NoteGroup = {
      ...existing,
      name: VOCABULARY_GROUP_NAME,
      system: true,
      updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
    };
    await put('noteGroups', promoted);
    return promoted;
  }

  const now = Date.now();
  const group: NoteGroup = {
    id: newId('grp'),
    bookId: owner,
    name: VOCABULARY_GROUP_NAME,
    slug: VOCABULARY_GROUP_SLUG,
    system: true,
    createdAt: now,
    updatedAt: now,
  };
  await put('noteGroups', group);
  return group;
}

/**
 * Move one note into a group, or ungroup it with a blank/null id. Groups are
 * per book, so a group from another book is refused. Missing notes/groups
 * return null; the unchanged note is never rewritten on a refusal.
 */
export async function assignNoteToGroup(
  noteId: string,
  groupId?: string | null,
): Promise<Note | null> {
  const id = typeof noteId === 'string' ? noteId.trim() : '';
  if (!id) return null;

  const note = await get('notes', id);
  if (!note) return null;

  const wanted = typeof groupId === 'string' ? groupId.trim() : '';
  if (!wanted) return updateNote(id, { groupId: '' });

  const group = await getGroup(wanted);
  if (!group || group.bookId !== note.bookId) return null;
  return updateNote(id, { groupId: group.id });
}

/**
 * Notes in one group, newest first. A blank group id returns the book's
 * ungrouped notes, which is what the "Ungrouped" filter shows.
 */
export async function notesForGroup(
  bookId: string,
  groupId?: string | null,
): Promise<Note[]> {
  if (!bookId) return [];
  const wanted = typeof groupId === 'string' ? groupId.trim() : '';
  const notes = await listNotes(bookId);
  if (!wanted) return notes.filter((note) => !note.groupId);
  return notes.filter((note) => note.groupId === wanted);
}
