/**
 * PDF contents adapter: the outline tree becomes flat drawer rows with a
 * 1-based page target. Named destinations, explicit page numbers and
 * `{ num, gen }` references all resolve through the same path.
 */
import { describe, expect, it } from 'vitest';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadPdfOutline } from '../../src/lib/pdf/outline';

interface FakeDoc {
  getOutline: () => Promise<unknown>;
  getDestination: (id: string) => Promise<unknown>;
  getPageIndex: (ref: { num: number; gen: number }) => Promise<number>;
}

function doc(overrides: Partial<FakeDoc> = {}): PDFDocumentProxy {
  const fake: FakeDoc = {
    getOutline: async () => null,
    getDestination: async () => null,
    getPageIndex: async (ref) => ref.num,
    ...overrides,
  };
  return fake as unknown as PDFDocumentProxy;
}

describe('loadPdfOutline', () => {
  it('flattens nested rows and resolves every destination shape', async () => {
    const result = await loadPdfOutline(
      doc({
        getOutline: async () => [
          { title: 'Chapter 1', dest: [3], items: [] },
          {
            title: 'Chapter 2',
            dest: 'chapter-2',
            items: [{ title: 'Section 2.1', dest: [{ num: 9, gen: 0 }], items: [] }],
          },
        ],
        getDestination: async (id) => (id === 'chapter-2' ? [5] : null),
      }),
    );

    expect(result).toEqual([
      { id: 'pdf-outline-0', label: 'Chapter 1', depth: 0, page: 4 },
      { id: 'pdf-outline-1', label: 'Chapter 2', depth: 0, page: 6 },
      { id: 'pdf-outline-2', label: 'Section 2.1', depth: 1, page: 10 },
    ]);
  });

  it('skips rows whose destination cannot be resolved', async () => {
    const result = await loadPdfOutline(
      doc({
        getOutline: async () => [
          { title: 'Nowhere', dest: null, items: [] },
          { title: 'Also nowhere', dest: 'missing', items: [] },
          { title: 'Real', dest: [0], items: [] },
        ],
        getDestination: async () => null,
      }),
    );

    expect(result).toEqual([{ id: 'pdf-outline-0', label: 'Real', depth: 0, page: 1 }]);
  });

  it('treats a missing, empty or broken outline as no contents', async () => {
    await expect(loadPdfOutline(doc({ getOutline: async () => null }))).resolves.toEqual([]);
    await expect(loadPdfOutline(doc({ getOutline: async () => [] }))).resolves.toEqual([]);
    await expect(
      loadPdfOutline(
        doc({
          getOutline: async () => {
            throw new Error('bad outline');
          },
        }),
      ),
    ).resolves.toEqual([]);
  });

  it('drops a row whose reference lookup fails', async () => {
    const result = await loadPdfOutline(
      doc({
        getOutline: async () => [{ title: 'Broken ref', dest: [{ num: 2, gen: 0 }], items: [] }],
        getPageIndex: async () => {
          throw new Error('no such page');
        },
      }),
    );

    expect(result).toEqual([]);
  });
});
