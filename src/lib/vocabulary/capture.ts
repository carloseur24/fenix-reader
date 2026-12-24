/**
 * Automatic vocabulary capture.
 *
 * One successful Define/Translate becomes one note in the book's system
 * vocabulary group: `body` is `<word> — <translation>`, `quote` is the exact
 * sentence the word came from, and `source` is `'quick'`. The sentence is the
 * point: a bare word list is hard to recall from, a word in its own context is
 * not.
 *
 * Dedupe is by normalised word + book. A second capture touches the existing
 * note instead of writing a twin. To protect the reader's edits, an existing
 * note keeps its body and quote; only missing fields (group, quote, anchor) are
 * filled and `updatedAt` moves forward.
 *
 * Captures for the same book + word are serialised inside this page, so an
 * auto capture and an explicit Save cannot race each other into two rows. A
 * cross-tab race is still possible: the notes store has no unique index and
 * this phase must not change the schema.
 *
 * No browser API at module scope.
 */

import type { Note } from '../contracts';
import { ensureVocabularyGroup, getGroup } from '../artifacts/groups';
import { pageNumber } from '../artifacts/guards';
import { listNotes, makeNote, removeNote, saveNote, updateNote } from '../artifacts/store';
import { get } from '../db';
import { normalizeContext, SELECTION_CFI_LIMIT } from '../selection/text';
import {
  normalizeVocabularyTranslation,
  normalizeVocabularyWord,
  parseVocabularyBody,
  vocabularyBody,
  vocabularyWordKey,
} from './body';

export interface VocabularyCaptureInput {
  bookId: string;
  /** The selected word or phrase. It is normalised before it is stored. */
  word: string;
  /** The answer's main gloss; the body is `<word> — <translation>`. */
  translation: string;
  /** The exact sentence around the word, kept as the note's `quote`. */
  context: string;
  /**
   * TOC/page label supplied by the caller. The frozen `Note` row has no column
   * for it, so it is accepted for the capture contract and not persisted; the
   * panel derives the label from the anchor.
   */
  chapterLabel: string;
  /** EPUB range CFI. */
  cfi?: string;
  /** 1-based PDF page. */
  page?: number;
  /**
   * Target language of the translation. The frozen `Note` row has no language
   * column, so it is accepted for callers and not persisted.
   */
  lang: string;
}

export interface VocabularyCaptureResult {
  /** True only when this call wrote a new row. */
  created: boolean;
  /** The created row, or the existing row this capture touched. */
  note: Note;
}

/** One in-page queue per book + word; different words still run in parallel. */
const queues = new Map<string, Promise<unknown>>();

async function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(task);
  queues.set(key, run);
  try {
    return await run;
  } finally {
    // A newer capture may already own the tail; only the current owner clears it.
    if (queues.get(key) === (run as Promise<unknown>)) queues.delete(key);
  }
}

function cleanCfi(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  return Array.from(trimmed).slice(0, SELECTION_CFI_LIMIT).join('');
}

/** The DB work behind one capture. Always re-reads so the dedupe is current. */
async function doCapture(input: VocabularyCaptureInput): Promise<VocabularyCaptureResult> {
  const bookId = typeof input.bookId === 'string' ? input.bookId.trim() : '';
  if (!bookId) throw new Error('A vocabulary capture needs a book.');

  const word = normalizeVocabularyWord(input.word);
  const translation = normalizeVocabularyTranslation(input.translation);
  if (!word || !translation) {
    throw new Error('A vocabulary capture needs a word and a translation.');
  }

  // The capture contract carries these for future use, but a `Note` row has no
  // field for either. The anchor already identifies the chapter, and the body
  // carries the translation.
  void input.chapterLabel;
  void input.lang;

  const context = normalizeContext(input.context);
  const cfi = cleanCfi(input.cfi);
  const page = pageNumber(input.page);
  const key = vocabularyWordKey(word);

  const group = await ensureVocabularyGroup(bookId);
  const notes = await listNotes(bookId);
  const existing = notes.find((note) => {
    if (note.source !== 'quick' || note.kind === 'highlight') return false;
    const parsed = parseVocabularyBody(note.body);
    return Boolean(parsed && vocabularyWordKey(parsed.word) === key);
  });

  if (existing) {
    const currentGroup = existing.groupId ? await getGroup(existing.groupId) : undefined;
    const patch: { groupId?: string; quote?: string; cfi?: string; page?: number } = {};

    // Preserve a group the reader chose. A stale or cross-book id is repaired
    // into the vocabulary group so the card does not disappear from every view.
    if (!currentGroup || currentGroup.bookId !== bookId) patch.groupId = group.id;
    if (!existing.quote && context) patch.quote = context;
    if (!existing.cfi && cfi) patch.cfi = cfi;
    if (existing.page === undefined && page !== null) patch.page = page;

    // `updateNote` always moves `updatedAt` forward, which is the "touch".
    const touched = await updateNote(existing.id, patch);
    return { created: false, note: touched ?? existing };
  }

  const note = makeNote({
    bookId,
    ...(cfi ? { cfi } : {}),
    ...(page !== null ? { page } : {}),
    ...(context ? { quote: context } : {}),
    body: vocabularyBody(word, translation),
    source: 'quick',
    groupId: group.id,
  });
  await saveNote(note);
  return { created: true, note };
}

/**
 * Create or touch the vocabulary note for one word in one book.
 *
 * Rejects only when the input is unusable or storage fails; the selection
 * panel catches that and keeps the translation on screen.
 */
export async function captureVocabulary(
  input: VocabularyCaptureInput,
): Promise<VocabularyCaptureResult> {
  const bookId = typeof input.bookId === 'string' ? input.bookId.trim() : '';
  const wordKey = vocabularyWordKey(input.word);
  const key = `${bookId}\u0000${wordKey}`;
  return serialized(key, () => doCapture(input));
}

/**
 * Undo one capture. Only a `source: 'quick'` row that has not moved since it
 * was created can be removed: an edited or re-grouped note is the reader's now.
 *
 * Returns false for a missing row, a non-capture row, or an edited capture.
 */
export async function removeVocabularyCapture(noteId: string): Promise<boolean> {
  const id = typeof noteId === 'string' ? noteId.trim() : '';
  if (!id) return false;

  const row = await get('notes', id);
  if (!row || row.source !== 'quick' || row.kind === 'highlight') return false;

  const createdAt =
    typeof row.createdAt === 'number' && Number.isFinite(row.createdAt)
      ? row.createdAt
      : null;
  const updatedAt =
    typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt)
      ? row.updatedAt
      : createdAt;
  if (createdAt === null || updatedAt === null || updatedAt > createdAt) return false;

  await removeNote(id);
  return true;
}
