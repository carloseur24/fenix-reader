/**
 * "Save this answer as a note" — one prompt-free action, one artifact write.
 *
 * The note is a normal Phase 9 `Note`: source `typed`, body is the answer with
 * every citation and artifact tag removed, quote is a passage that really came
 * from the book (an artifact the reader explicitly selected), and cfi/page is
 * the reader's current location, never the cited chapter's. A model blockquote
 * is never used as quote provenance.
 *
 * Artifacts are read through `lib/artifacts`; the only direct DB read is
 * `progress`, which is the reader's position, not an artifact copy.
 *
 * No browser API at module scope.
 */

import { loadArtifacts, makeNote, saveNote, withTimeout } from '../../../lib/artifacts';
import type { Bookmark, Note, ReaderLocation } from '../../../lib/contracts';
import { get } from '../../../lib/db';
import { resolveBookId } from '../../../lib/navigation';
import { peekReaderLocation } from '../../../lib/study/reader-bridge';
import { truncateText } from '../../../lib/study/text';
import { announceArtifactsChanged } from './events';
import { stripAnswerMarkers } from './markers';
import { t } from '../../../i18n';

export interface SaveAnswerInput {
  bookId: string;
  /** The raw assistant reply, markers included. */
  answer: string;
  /** `ChatMessage.refs`: the artifact ids that grounded the reply. */
  refs?: readonly string[];
}

export type SaveAnswerResult =
  | { ok: true; noteId: string; hasQuote: boolean; hasLocation: boolean }
  | { ok: false; error: string };

const NOTE_MAX_CHARS = 8_000;
const QUOTE_MAX_CHARS = 600;

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function isEpubCfi(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim().startsWith('epubcfi(') &&
    value.trim().endsWith(')') &&
    value.trim().length > 10
  );
}

/**
 * The live reader first, but only when it is showing *this* book: chat can be
 * scoped to another title through `All Books`, and a CFI from book A must never
 * be written onto a note for book B.
 */
export async function currentLocation(bookId: string): Promise<ReaderLocation | null> {
  if (!bookId) return null;

  const openBookId = resolveBookId('');
  const live = openBookId === bookId ? peekReaderLocation() : null;
  if (live) return live;

  try {
    const progress = await get('progress', bookId);
    if (!progress) return null;
    if (isEpubCfi(progress.cfi)) return { cfi: progress.cfi.trim() };
    if (typeof progress.page === 'number' && Number.isFinite(progress.page) && progress.page >= 1) {
      return { page: Math.floor(progress.page) };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Pick the note's quote. Only an artifact the reader forced (a selected note
 * or bookmark) can supply one: its text was selected from the book by the
 * reader. A model `>` blockquote is model output, so it is never promoted to
 * book provenance, even when the answer carries a citation.
 */
function quoteFor(
  input: SaveAnswerInput,
  artifacts: { notes: readonly Note[]; bookmarks: readonly Bookmark[] },
): string {
  const refs = new Set(input.refs ?? []);

  const note = [...artifacts.notes]
    .sort((a, b) => b.createdAt - a.createdAt)
    .find((entry) => refs.has(entry.id) && clean(entry.quote));
  if (note?.quote) return truncateText(clean(note.quote), QUOTE_MAX_CHARS);

  const bookmark = [...artifacts.bookmarks]
    .sort((a, b) => b.createdAt - a.createdAt)
    .find((entry) => {
      if (!refs.has(entry.id)) return false;
      const excerpt = clean(entry.excerpt);
      if (!excerpt) return false;
      if (/^Saved position$/i.test(excerpt)) return false;
      return excerpt !== clean(entry.chapterLabel);
    });
  if (bookmark) return truncateText(clean(bookmark.excerpt), QUOTE_MAX_CHARS);

  return '';
}

export async function saveAnswerAsNote(input: SaveAnswerInput): Promise<SaveAnswerResult> {
  if (!input.bookId) {
    return { ok: false, error: t('chat.openBookToSaveNote') };
  }

  // The note card renders plain text, not Markdown: drop the blockquote caret
  // so a quoted passage reads as prose (its text stays, the quote field may
  // also carry it).
  const prose = stripAnswerMarkers(input.answer)
    .replace(/^\s*>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n');
  const body = truncateText(prose, NOTE_MAX_CHARS);
  if (!body) {
    return { ok: false, error: t('chat.answerEmpty') };
  }

  try {
    const loaded = await withTimeout(
      Promise.all([
        currentLocation(input.bookId),
        loadArtifacts(input.bookId).catch(() => ({ bookmarks: [], notes: [] })),
      ]),
      3_000,
    );
    if (!loaded) {
      return { ok: false, error: t('chat.marksReadFailed') };
    }
    const [location, artifacts] = loaded;
    const quote = quoteFor(input, artifacts);

    const note = makeNote({
      bookId: input.bookId,
      ...(location?.cfi ? { cfi: location.cfi } : {}),
      ...(typeof location?.page === 'number' ? { page: location.page } : {}),
      ...(quote ? { quote } : {}),
      body,
      source: 'typed',
    });

    await saveNote(note);
    announceArtifactsChanged({ bookId: input.bookId, ids: [note.id], kind: 'note' });

    return {
      ok: true,
      noteId: note.id,
      hasQuote: Boolean(quote),
      hasLocation: Boolean(location),
    };
  } catch {
    return { ok: false, error: t('errors.noteSaveFailed') };
  }
}
