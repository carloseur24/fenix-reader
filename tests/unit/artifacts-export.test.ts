/**
 * The export is the only copy that survives a cleared browser, so the exact
 * document shape is pinned: grouping, ordering, and the orphan section.
 */
import { describe, expect, it } from 'vitest';
import type { BookRecord, Bookmark, Note } from '../../src/lib/contracts';
import {
  buildArtifactsMarkdown,
  buildExportFilename,
  countExportItems,
  type ArtifactsExportLabels,
  type ArtifactsExportData,
} from '../../src/lib/artifacts/export';

const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime();

const labels: ArtifactsExportLabels = {
  title: 'Bookmarks and notes',
  bookmarks: 'Bookmarks',
  notes: 'Notes',
  missingBook: 'Removed book',
  empty: 'There are no notes or bookmarks to export yet.',
  exportedOn: (date) => `Exported ${date}`,
  page: (page) => `Page ${page}`,
};

function book(id: string, title: string, author = ''): BookRecord {
  return {
    id,
    kind: 'epub',
    title,
    author,
    fileBlob: new Blob(['x']),
    size: 1,
    addedAt: NOW,
    lastOpenedAt: NOW,
    hash: `f:${id}`,
  };
}

function bookmark(id: string, bookId: string, patch: Partial<Bookmark> = {}): Bookmark {
  return {
    id,
    bookId,
    cfi: 'epubcfi(/6/2!/4/2)',
    chapterLabel: 'Chapter 1',
    excerpt: 'An excerpt',
    createdAt: NOW - 1_000,
    ...patch,
  };
}

function note(id: string, bookId: string, patch: Partial<Note> = {}): Note {
  return {
    id,
    bookId,
    body: 'The note body.',
    source: 'typed',
    createdAt: NOW - 1_000,
    updatedAt: NOW - 1_000,
    ...patch,
  };
}

function data(partial: Partial<ArtifactsExportData>): ArtifactsExportData {
  return { books: [], bookmarks: [], notes: [], ...partial };
}

describe('buildArtifactsMarkdown', () => {
  it('groups by book title and keeps bookmarks oldest-first, notes newest-first', () => {
    const markdown = buildArtifactsMarkdown(
      data({
        books: [book('b', 'Zebra'), book('a', 'Alpha')],
        bookmarks: [
          bookmark('bm2', 'a', { createdAt: NOW - 500, excerpt: 'Second' }),
          bookmark('bm1', 'a', { createdAt: NOW - 2_000, excerpt: 'First' }),
        ],
        notes: [
          note('n1', 'a', { body: 'Older note', createdAt: NOW - 2_000 }),
          note('n2', 'a', { body: 'Newer note', createdAt: NOW - 100 }),
          note('n3', 'b', { body: 'Zebra note' }),
        ],
      }),
      labels,
      { now: NOW },
    );

    expect(markdown).toContain('# Bookmarks and notes');
    expect(markdown).toContain('Exported 2026-12-07');
    expect(markdown.indexOf('## Alpha')).toBeLessThan(markdown.indexOf('## Zebra'));

    const bookmarkOrder = [
      markdown.indexOf('**Chapter 1** · 2026-12-07 · First'),
      markdown.indexOf('**Chapter 1** · 2026-12-07 · Second'),
    ];
    expect(bookmarkOrder[0]).toBeGreaterThan(-1);
    expect(bookmarkOrder[0]).toBeLessThan(bookmarkOrder[1]);

    expect(markdown.indexOf('Newer note')).toBeLessThan(markdown.indexOf('Older note'));
  });

  it('renders quotes as blockquotes and PDF pages as a label', () => {
    const markdown = buildArtifactsMarkdown(
      data({
        books: [book('pdf', 'Manual', 'Ada')],
        notes: [note('n', 'pdf', { page: 12, quote: 'Two\nlines', body: 'Body' })],
        bookmarks: [bookmark('bm', 'pdf', { chapterLabel: '', page: 12, excerpt: 'Page text' })],
      }),
      labels,
      { now: NOW },
    );

    expect(markdown).toContain('*Ada*');
    expect(markdown).toContain('#### 2026-12-07 · Page 12');
    expect(markdown).toContain('> Two\n> lines');
    expect(markdown).toContain('- Page 12 · 2026-12-07 · Page text');
  });

  it('keeps orphan rows under a distinct removed-book section', () => {
    const markdown = buildArtifactsMarkdown(
      data({
        books: [book('a', 'Alpha')],
        notes: [note('n1', 'gone_1', { body: 'Lost one' }), note('n2', 'gone_2', { body: 'Lost two' })],
      }),
      labels,
      { now: NOW },
    );

    expect(markdown).toContain('## Removed book (gone_1)');
    expect(markdown).toContain('## Removed book (gone_2)');
    expect(markdown).toContain('Lost one');
    expect(markdown).toContain('Lost two');
  });

  it('writes an honest empty document instead of a bare header', () => {
    const markdown = buildArtifactsMarkdown(data({ books: [book('a', 'Alpha')] }), labels, {
      now: NOW,
    });

    expect(markdown).toContain(labels.empty);
    expect(markdown).not.toContain('## Alpha');
  });
});

describe('export helpers', () => {
  it('counts both row types', () => {
    const sample = data({
      bookmarks: [bookmark('bm', 'a')],
      notes: [note('n1', 'a'), note('n2', 'a')],
    });
    expect(countExportItems(sample)).toBe(3);
  });

  it('names the file with the export date', () => {
    expect(buildExportFilename(NOW)).toBe('fenix-reader-notes-2026-12-07.md');
  });
});
