/**
 * Derived PDF contents: a book without an embedded outline still gets a table
 * of contents from its printed contents page, or failing that from the running
 * headings at the top of each page.
 */
import { describe, expect, it } from 'vitest';
import {
  derivePdfToc,
  derivePdfTocFromContents,
  derivePdfTocFromHeadings,
  linesFromTextItems,
  type PdfPageLines,
} from '../../src/lib/pdf/toc';

const page = (number: number, ...lines: string[]): PdfPageLines => ({
  page: number,
  lines,
});

describe('linesFromTextItems', () => {
  it('joins items until hasEOL and keeps visual lines', () => {
    expect(
      linesFromTextItems([
        { str: 'Ch 1: ', hasEOL: false },
        { str: 'Start', hasEOL: true },
        { str: 'Body text', hasEOL: true },
        { str: 'tail', hasEOL: false },
      ]),
    ).toEqual(['Ch 1: Start', 'Body text', 'tail']);
  });
});

describe('derivePdfTocFromContents', () => {
  it('reads a contents page whose heading is letter-spaced', () => {
    const toc = derivePdfTocFromContents(
      [
        page(1, '$100M Leads'),
        page(3, '3', 'C O N T E N T S', 'How to use this edition 2', 'Section I: Start Here 9', 'Ch 1: How I Got Here 13', 'Ch 2: The Problem 23'),
      ],
      200,
    );

    expect(toc).toEqual([
      { id: 'pdf-toc-0', label: 'How to use this edition', depth: 1, page: 2 },
      { id: 'pdf-toc-1', label: 'Section I: Start Here', depth: 0, page: 9 },
      { id: 'pdf-toc-2', label: 'Ch 1: How I Got Here', depth: 1, page: 13 },
      { id: 'pdf-toc-3', label: 'Ch 2: The Problem', depth: 1, page: 23 },
    ]);
  });

  it('strips dot leaders and ignores non-ascending rows', () => {
    const toc = derivePdfTocFromContents(
      [
        page(2, 'Contents', 'Introduction .......... 1', 'Chapter One ....... 12', '12', 'Appendix 40'),
      ],
      80,
    );

    expect(toc.map((entry) => [entry.label, entry.page])).toEqual([
      ['Introduction', 1],
      ['Chapter One', 12],
      ['Appendix', 40],
    ]);
  });

  it('returns nothing when a contents heading has no usable rows', () => {
    expect(
      derivePdfTocFromContents([page(2, 'Contents', 'Nothing numbered here')], 20),
    ).toEqual([]);
  });

  it('rejects destinations outside the document', () => {
    expect(
      derivePdfTocFromContents(
        [page(2, 'Contents', 'Free Goodies 500', 'End Credits 900')],
        100,
      ),
    ).toEqual([]);
  });
});

describe('derivePdfTocFromHeadings', () => {
  it('turns heading changes into chapter starts and drops running headers', () => {
    const pages = [
      page(4, 'STUDY EDITION', '4', 'Framework Atlas'),
      page(5, 'STUDY EDITION', '5', 'Count in hundreds'),
      page(6, 'STUDY EDITION', '6', 'Posting content'),
      page(7, 'CH 1: HOW I GOT HERE', '7', 'body'),
      page(8, 'CH 1: HOW I GOT HERE', '8', 'more body'),
      page(9, 'CH 2: THE PROBLEM', '9', 'body'),
    ];

    const toc = derivePdfTocFromHeadings(pages, 20);

    expect(toc.map((entry) => [entry.label, entry.page])).toEqual([
      ['CH 1: HOW I GOT HERE', 7],
      ['CH 2: THE PROBLEM', 9],
    ]);
  });

  it('needs at least two chapter starts', () => {
    expect(
      derivePdfTocFromHeadings(
        [page(1, 'CH 1: ONLY ONE', 'body'), page(2, 'CH 1: ONLY ONE', 'body')],
        10,
      ),
    ).toEqual([]);
  });
});

describe('derivePdfToc', () => {
  it('prefers the printed contents page over headings', () => {
    const toc = derivePdfToc(
      [
        page(2, 'Contents', 'One 1', 'Two 5'),
        page(3, 'CH 1: ONE', 'body'),
        page(6, 'CH 2: TWO', 'body'),
      ],
      10,
    );

    expect(toc.map((entry) => entry.label)).toEqual(['One', 'Two']);
  });

  it('has no opinion about a one-page document', () => {
    expect(derivePdfToc([page(1, 'Contents', 'One 1', 'Two 2')], 1)).toEqual([]);
  });
});
