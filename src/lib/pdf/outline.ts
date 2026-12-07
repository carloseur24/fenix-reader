/**
 * PDF outline → reader contents entries.
 *
 * A PDF's table of contents is optional and its destinations come in two
 * shapes: a named destination string, or an explicit array whose first item is
 * either a 1-based page number or a `{ num, gen }` reference. `getPageIndex`
 * is the only correct way to turn a reference into a page.
 *
 * A broken or absent outline is an empty contents list, never an error: the
 * book still reads.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ReaderTocEntry } from '../reader/toc';

interface PdfOutlineNode {
  title?: string;
  dest?: string | unknown[] | null;
  items?: PdfOutlineNode[];
}

interface PdfRef {
  num: number;
  gen: number;
}

function isRef(value: unknown): value is PdfRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    'num' in value &&
    typeof (value as PdfRef).num === 'number'
  );
}

async function destinationPage(
  doc: PDFDocumentProxy,
  dest: PdfOutlineNode['dest'],
): Promise<number | null> {
  let explicit: unknown = dest;
  if (typeof dest === 'string') {
    try {
      explicit = await doc.getDestination(dest);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(explicit) || explicit.length === 0) return null;

  const first = explicit[0];
  if (typeof first === 'number' && Number.isFinite(first)) {
    return Math.max(1, Math.floor(first) + 1);
  }
  if (isRef(first)) {
    try {
      const index = await doc.getPageIndex(first);
      if (Number.isFinite(index) && index >= 0) return Math.floor(index) + 1;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Flatten the outline tree in reading order. Entries whose destination cannot
 * be resolved are skipped: a contents row that goes nowhere is worse than a
 * shorter list.
 */
export async function loadPdfOutline(doc: PDFDocumentProxy): Promise<ReaderTocEntry[]> {
  let tree: PdfOutlineNode[] | null = null;
  try {
    tree = (await doc.getOutline()) as PdfOutlineNode[] | null;
  } catch {
    return [];
  }
  if (!tree || tree.length === 0) return [];

  const entries: ReaderTocEntry[] = [];
  let nextId = 0;

  const walk = async (nodes: PdfOutlineNode[], depth: number): Promise<void> => {
    for (const node of nodes) {
      const label = typeof node.title === 'string' ? node.title.trim() : '';
      if (label) {
        const page = await destinationPage(doc, node.dest);
        if (page !== null) {
          entries.push({ id: `pdf-outline-${nextId}`, label, depth, page });
          nextId += 1;
        }
      }
      if (Array.isArray(node.items) && node.items.length > 0) {
        await walk(node.items, depth + 1);
      }
    }
  };

  await walk(tree, 0);
  return entries;
}
