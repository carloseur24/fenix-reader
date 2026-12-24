/**
 * The `rr:selection` boundary parser.
 *
 * A selection crosses a window boundary, so the parser is the one place that
 * trusts nothing: PDF has no CFI, every field is capped, and an untrusted
 * object must never throw into React.
 */
import { describe, expect, it } from 'vitest';
import type { SelectionSnapshot } from '../../src/lib/contracts';
import { isEpubCfi, parseSelectionDetail } from '../../src/lib/selection';
import {
  SELECTION_BOOK_ID_LIMIT,
  SELECTION_CONTEXT_LIMIT,
  SELECTION_LABEL_LIMIT,
  SELECTION_PAGE_LIMIT,
  SELECTION_TEXT_LIMIT,
} from '../../src/lib/selection';

const NOW = 1_700_000_000_000;

function snapshot(detail: unknown): SelectionSnapshot | null {
  return parseSelectionDetail(detail);
}

describe('parseSelectionDetail: PDF and EPUB anchors', () => {
  it('accepts a PDF detail without any CFI and keeps the page', () => {
    const parsed = snapshot({
      text: '  A   PDF   selection  ',
      source: 'pdf',
      bookId: 'book_pdf',
      page: 12,
      chapterLabel: 'Chapter 3',
      context: 'A PDF selection sits here.',
      createdAt: NOW,
    });

    expect(parsed).not.toBeNull();
    expect(parsed!.text).toBe('A PDF selection');
    expect(parsed!.source).toBe('pdf');
    expect(parsed!.cfiRange).toBe('');
    expect(parsed!.page).toBe(12);
    expect(parsed!.bookId).toBe('book_pdf');
    expect(parsed!.chapterLabel).toBe('Chapter 3');
    expect(parsed!.context).toBe('A PDF selection sits here.');
    expect(parsed!.createdAt).toBe(NOW);
  });

  it('keeps a valid EPUB range CFI and drops an invalid one', () => {
    const valid = snapshot({
      text: 'loop',
      source: 'epub',
      bookId: 'book_epub',
      cfiRange: '  epubcfi(/6/2[ch]!/4/2,/1:0,/1:5)  ',
      createdAt: NOW,
    });
    expect(valid!.cfiRange).toBe('epubcfi(/6/2[ch]!/4/2,/1:0,/1:5)');

    const invalid = snapshot({
      text: 'loop',
      source: 'epub',
      bookId: 'book_epub',
      cfiRange: 'not-a-cfi',
      createdAt: NOW,
    });
    expect(invalid!.cfiRange).toBe('');
  });

  it('infers the source from a page when a dispatcher omits it', () => {
    expect(snapshot({ text: 'page quote', page: 4, bookId: 'b' })!.source).toBe('pdf');
    expect(snapshot({ text: 'epub quote', bookId: 'b' })!.source).toBe('epub');
  });
});

describe('parseSelectionDetail: rejection', () => {
  it('rejects an empty or missing quote', () => {
    expect(snapshot({ text: '', bookId: 'b' })).toBeNull();
    expect(snapshot({ text: '   \n\t ', bookId: 'b' })).toBeNull();
    expect(snapshot({ text: 123, bookId: 'b' })).toBeNull();
    expect(snapshot({ bookId: 'b' })).toBeNull();
    expect(snapshot({})).toBeNull();
    expect(snapshot(null)).toBeNull();
    expect(snapshot(undefined)).toBeNull();
    expect(snapshot('text')).toBeNull();
    expect(snapshot(42)).toBeNull();
  });

  it('never throws on a getter or a hostile object', () => {
    const evil = {
      get text(): string {
        throw new Error('boom');
      },
    };
    expect(() => snapshot(evil)).not.toThrow();
    expect(snapshot(evil)).toBeNull();
  });
});

describe('parseSelectionDetail: field caps', () => {
  it('caps text, context, label and book id', () => {
    const parsed = snapshot({
      text: 'x'.repeat(6_000),
      source: 'pdf',
      bookId: 'b'.repeat(400),
      page: 1,
      chapterLabel: 'l'.repeat(400),
      context: 'c'.repeat(900),
      createdAt: NOW,
    })!;

    expect(parsed.text).toHaveLength(SELECTION_TEXT_LIMIT);
    expect(parsed.context).toHaveLength(SELECTION_CONTEXT_LIMIT);
    expect(parsed.chapterLabel).toHaveLength(SELECTION_LABEL_LIMIT);
    expect(parsed.bookId).toHaveLength(SELECTION_BOOK_ID_LIMIT);
  });

  it('floors and clamps the page, and drops a non-positive or non-numeric page', () => {
    expect(snapshot({ text: 'q', page: 3.9, bookId: 'b' })!.page).toBe(3);
    expect(snapshot({ text: 'q', page: 2_000_000, bookId: 'b' })!.page).toBe(
      SELECTION_PAGE_LIMIT,
    );
    expect(snapshot({ text: 'q', page: 0, bookId: 'b' })!.page).toBeUndefined();
    expect(snapshot({ text: 'q', page: -4, bookId: 'b' })!.page).toBeUndefined();
    expect(snapshot({ text: 'q', page: '7', bookId: 'b' })!.page).toBeUndefined();
    expect(snapshot({ text: 'q', page: Number.NaN, bookId: 'b' })!.page).toBeUndefined();
  });

  it('drops an over-long CFI rather than keeping a truncated invalid one', () => {
    const parsed = snapshot({
      text: 'q',
      source: 'epub',
      bookId: 'b',
      cfiRange: `epubcfi(${'a'.repeat(3_000)})`,
      createdAt: NOW,
    });
    expect(parsed!.cfiRange).toBe('');
  });

  it('sanitises an untrusted rect and drops a malformed one', () => {
    const parsed = snapshot({
      text: 'q',
      bookId: 'b',
      rect: { top: -200_000, left: 10, width: -5, height: 20 },
    })!;
    expect(parsed.rect).toEqual({ top: -100_000, left: 10, width: 0, height: 20 });

    expect(
      snapshot({ text: 'q', bookId: 'b', rect: { top: 1, left: 2, width: 3, height: '4' } })!
        .rect,
    ).toBeUndefined();
  });

  it('uses a sane createdAt when the incoming one is unusable', () => {
    const before = Date.now();
    const parsed = snapshot({ text: 'q', bookId: 'b', createdAt: -1 })!;
    expect(parsed.createdAt).toBeGreaterThanOrEqual(before);
    expect(Number.isInteger(parsed.createdAt)).toBe(true);

    expect(snapshot({ text: 'q', bookId: 'b', createdAt: 1234.9 })!.createdAt).toBe(1234);
  });
});

describe('isEpubCfi', () => {
  it('accepts a plausible range CFI and rejects other shapes', () => {
    expect(isEpubCfi('epubcfi(/6/2[ch]!/4/2,/1:0,/1:5)')).toBe(true);
    expect(isEpubCfi('  epubcfi(/6/2!/4/2)  ')).toBe(true);
    expect(isEpubCfi('epubcfi()')).toBe(false);
    expect(isEpubCfi('epubcfi(/6/2')).toBe(false);
    expect(isEpubCfi('page:7')).toBe(false);
    expect(isEpubCfi(null)).toBe(false);
    expect(isEpubCfi(42)).toBe(false);
  });
});
