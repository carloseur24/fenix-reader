import { describe, expect, it } from 'vitest';
import {
  bookDownloadFormat,
  bookDownloadLabelKey,
  bookDownloadName,
  markdownDownloadName,
  type DownloadableBook,
} from '../../src/lib/storage/book-download';

function book(patch: Partial<DownloadableBook> = {}): DownloadableBook {
  return {
    id: 'bk_1',
    title: 'The Quiet Room',
    kind: 'epub',
    fileBlob: new Blob(['x']),
    ...patch,
  };
}

describe('bookDownloadName', () => {
  it('uses the stored kind as the extension', () => {
    expect(bookDownloadName(book())).toBe('The Quiet Room.epub');
    expect(bookDownloadName(book({ kind: 'pdf' }))).toBe('The Quiet Room.pdf');
  });

  it('removes filesystem-forbidden characters and collapses whitespace', () => {
    expect(bookDownloadName(book({ title: ' Part 1/2: "Draft" *? <>| ' }))).toBe(
      'Part 1 2 Draft.epub',
    );
  });

  it('falls back to the id when the title is blank and caps long titles', () => {
    expect(bookDownloadName(book({ title: '   ' }))).toBe('bk_1.epub');
    expect(bookDownloadName(book({ title: 'a'.repeat(150) }))).toBe(`${'a'.repeat(120)}.epub`);
  });
});

describe('source-aware download format', () => {
  it('offers the original Markdown only when its source is recoverable', () => {
    const markdown = book({ sourceFormat: 'md' });
    expect(bookDownloadFormat(markdown, true)).toBe('md');
    expect(bookDownloadFormat(markdown, false)).toBe('epub');
    expect(bookDownloadLabelKey(markdown, true)).toBe('shelf.downloadMarkdown');
    expect(bookDownloadLabelKey(markdown, false)).toBe('shelf.downloadEpub');
    expect(markdownDownloadName(markdown)).toBe('The Quiet Room.md');
  });

  it('downloads PDF, native EPUB and web-imported books as their stored file', () => {
    expect(bookDownloadFormat(book({ kind: 'pdf' }), false)).toBe('pdf');
    expect(bookDownloadLabelKey(book({ kind: 'pdf' }), false)).toBe('shelf.downloadPdf');
    expect(bookDownloadFormat(book({ sourceFormat: 'web' }), true)).toBe('epub');
    expect(bookDownloadLabelKey(book({ sourceFormat: 'web' }), true)).toBe(
      'shelf.downloadEpub',
    );
  });
});
