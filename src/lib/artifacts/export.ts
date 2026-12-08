/**
 * One Markdown file with every bookmark and note, grouped by book.
 *
 * This is the only copy that outlives the browser: rows live in IndexedDB, and
 * a cleared profile or an evicted origin takes them with it. The export is a
 * human-readable document rather than a JSON dump because there is no import
 * path yet — a file the reader can open anywhere is worth more than a backup
 * this build cannot restore.
 *
 * `buildArtifactsMarkdown` is pure: the caller injects the localized labels,
 * and the tests pin the exact bytes. Browser APIs appear only inside
 * `downloadTextFile`, never at module scope.
 */

import type { Bookmark, BookRecord, Note } from '../contracts';
import { all } from '../db';
import { pageNumber } from './guards';
import { sortBookmarks, sortNotes } from './store';

export interface ArtifactsExportData {
  books: BookRecord[];
  bookmarks: Bookmark[];
  notes: Note[];
}

/** Injected so this module never imports the locale store. */
export interface ArtifactsExportLabels {
  /** Document title, e.g. "Bookmarks and notes". */
  title: string;
  bookmarks: string;
  notes: string;
  /** Heading used for rows whose book is no longer on the shelf. */
  missingBook: string;
  /** Body text for an export with nothing in it. */
  empty: string;
  exportedOn: (date: string) => string;
  page: (page: number) => string;
}

export interface BuildExportOptions {
  /** Injectable clock; defaults to `Date.now()`. */
  now?: number;
}

/**
 * `YYYY-MM-DD` in the reader's own timezone, or '' for a corrupt timestamp.
 * Local — not UTC — because this lands in a filename and a document a person
 * reads at 11pm, not in a database.
 */
export function isoDate(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** The filename the reader sees in their downloads folder. */
export function buildExportFilename(now = Date.now()): string {
  const date = isoDate(now);
  return date ? `fenix-reader-notes-${date}.md` : 'fenix-reader-notes.md';
}

/** Total rows the export will contain; 0 means the button has nothing to do. */
export function countExportItems(data: ArtifactsExportData): number {
  return data.bookmarks.length + data.notes.length;
}

/** Every book, bookmark and note in one round-trip each. */
export async function loadArtifactsExportData(): Promise<ArtifactsExportData> {
  const [books, bookmarks, notes] = await Promise.all([
    all('books'),
    all('bookmarks'),
    all('notes'),
  ]);
  return { books, bookmarks, notes };
}

/** Headings and inline fields are one line; the note body is not touched. */
function inline(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function quoteLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => (line.trim() ? `> ${line.trimEnd()}` : '>'));
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

interface ExportSection {
  id: string;
  title: string;
  author: string;
}

export function buildArtifactsMarkdown(
  data: ArtifactsExportData,
  labels: ArtifactsExportLabels,
  options: BuildExportOptions = {},
): string {
  const now = options.now ?? Date.now();
  const books = Array.isArray(data.books) ? data.books : [];
  const bookmarks = Array.isArray(data.bookmarks) ? data.bookmarks : [];
  const notes = Array.isArray(data.notes) ? data.notes : [];

  const lines: string[] = [`# ${inline(labels.title)}`, '', labels.exportedOn(isoDate(now)), ''];

  if (bookmarks.length === 0 && notes.length === 0) {
    lines.push(labels.empty, '');
    return lines.join('\n');
  }

  const bookById = new Map(books.map((book) => [book.id, book]));
  const bookmarksByBook = groupBy(bookmarks, (bookmark) => bookmark.bookId);
  const notesByBook = groupBy(notes, (note) => note.bookId);
  const ids = new Set<string>([...bookmarksByBook.keys(), ...notesByBook.keys()]);

  const byTitle = (a: ExportSection, b: ExportSection): number =>
    a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) ||
    a.id.localeCompare(b.id);

  const known: ExportSection[] = [...ids]
    .filter((id) => bookById.has(id))
    .map((id) => {
      const book = bookById.get(id)!;
      return { id, title: book.title || id, author: book.author ?? '' };
    })
    .sort(byTitle);

  // Orphan rows still belong to the reader. One section per lost book id keeps
  // two deleted books from being merged into a single misleading list.
  const orphans: ExportSection[] = [...ids]
    .filter((id) => !bookById.has(id))
    .sort((a, b) => a.localeCompare(b))
    .map((id) => ({ id, title: `${labels.missingBook} (${id})`, author: '' }));

  for (const section of [...known, ...orphans]) {
    const sectionBookmarks = sortBookmarks(bookmarksByBook.get(section.id) ?? []);
    const sectionNotes = sortNotes(notesByBook.get(section.id) ?? []);
    if (sectionBookmarks.length === 0 && sectionNotes.length === 0) continue;

    lines.push(`## ${inline(section.title)}`, '');
    if (section.author.trim()) lines.push(`*${inline(section.author)}*`, '');

    if (sectionBookmarks.length > 0) {
      lines.push(`### ${inline(labels.bookmarks)}`, '');
      for (const bookmark of sectionBookmarks) {
        const parts: string[] = [];
        const label = inline(bookmark.chapterLabel);
        if (label) parts.push(`**${label}**`);

        const page = pageNumber(bookmark.page);
        if (page !== null) parts.push(labels.page(page));

        const date = isoDate(bookmark.createdAt);
        if (date) parts.push(date);

        const excerpt = inline(bookmark.excerpt);
        if (excerpt) parts.push(excerpt);

        lines.push(`- ${parts.length > 0 ? parts.join(' · ') : '—'}`);
      }
      lines.push('');
    }

    if (sectionNotes.length > 0) {
      lines.push(`### ${inline(labels.notes)}`, '');
      for (const note of sectionNotes) {
        const stamp = isoDate(note.createdAt);
        const page = pageNumber(note.page);
        const heading = [stamp, page !== null ? labels.page(page) : '']
          .filter(Boolean)
          .join(' · ');
        if (heading) lines.push(`#### ${heading}`, '');

        const quote = (note.quote ?? '').trim();
        if (quote) lines.push(...quoteLines(quote), '');

        const body = note.body.trim();
        if (body) lines.push(body, '');
      }
    }
  }

  return `${lines.join('\n').replace(/\n+$/u, '')}\n`;
}

/**
 * Save a string as a file. Returns false when the page has no DOM (SSR/tests)
 * so the caller can report an honest failure instead of throwing.
 */
export function downloadTextFile(
  content: string,
  filename: string,
  type = 'text/markdown;charset=utf-8',
): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return false;

  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return true;
}
