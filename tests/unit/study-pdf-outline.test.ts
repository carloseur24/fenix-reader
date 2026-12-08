/**
 * A PDF outline is one entry per page (that frozen shape is what resume and
 * citations resolve against), but the label comes from the derived contents so
 * a chunk cites "Ch 5: Warm Outreach" instead of "Page 50".
 */
import { describe, expect, it } from 'vitest';
import { buildPdfOutline, outlineLines } from '../../src/lib/study/outline';

const toc = [
  { id: 'a', label: 'How to use this edition', depth: 1, page: 2 },
  { id: 'b', label: 'Section I: Start Here', depth: 0, page: 9 },
  { id: 'c', label: 'Ch 1: How I Got Here', depth: 1, page: 13 },
];

describe('buildPdfOutline', () => {
  it('labels every page with the chapter it belongs to', () => {
    const outline = buildPdfOutline('book', 15, toc);

    expect(outline.entries).toHaveLength(15);
    expect(outline.entries[0]).toMatchObject({ label: 'Page 1', page: 1, number: 1 });
    expect(outline.entries[1]?.label).toBe('How to use this edition');
    expect(outline.entries[8]?.label).toBe('Section I: Start Here');
    expect(outline.entries[12]?.label).toBe('Ch 1: How I Got Here');
    expect(outline.entries[14]?.label).toBe('Ch 1: How I Got Here');
    expect(outline.entries[8]?.href).toBe('page:9');
  });

  it('falls back to page labels without a contents', () => {
    const outline = buildPdfOutline('book', 3);

    expect(outline.entries.map((entry) => entry.label)).toEqual([
      'Page 1',
      'Page 2',
      'Page 3',
    ]);
  });
});

describe('outlineLines', () => {
  it('lists named PDF chapters for the prompt', () => {
    const lines = outlineLines(buildPdfOutline('book', 20, toc), 2_000);

    expect(lines).toContain('Ch 1: How I Got Here — p. 13');
    expect(lines).toContain('Cite a page as [ch N · §Page N]');
    expect(lines).toContain('20 pages');
  });

  it('keeps the plain page contract when nothing is named', () => {
    const lines = outlineLines(buildPdfOutline('book', 20), 2_000);

    expect(lines).toBe(
      '20 pages. Cite a page as [ch N · §Page N], where N is the page number.',
    );
  });
});
