/**
 * PDF contents that the file itself does not publish.
 *
 * A PDF may carry an embedded outline (`doc.getOutline()`), but plenty do not:
 * anything printed by a browser, Word, LaTeX or a "save as PDF" dialog usually
 * drops it. The pages still know their own structure, so the fallback reads
 * text and derives a table of contents in two passes:
 *
 *   1. A printed contents page ("Contents", "Índice", "C O N T E N T S")
 *      whose rows end in a page number. This is exact: the author already
 *      numbered everything.
 *   2. Failing that, the running headings at the top of each page. A heading
 *      that only changes between groups of pages marks a chapter start;
 *      labels that recur on most pages are running headers, not chapters, and
 *      are dropped.
 *
 * Both passes are pure functions over extracted lines, so the heuristics can
 * be tested without a PDF. `loadPdfToc` is the only part that touches pdf.js.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ReaderTocEntry } from '../reader/toc';
import { loadPdfOutline } from './outline';

export interface PdfPageLines {
  /** 1-based page number, matching the reader's own page numbering. */
  page: number;
  lines: string[];
}

/** How far into a book a printed contents page can plausibly sit. */
const CONTENTS_SCAN_PAGES = 24;
/** How far the running-heading fallback looks before giving up. */
const HEADING_SCAN_PAGES = 120;
/** A contents page may spill onto the next page or two. */
const CONTENTS_CONTINUATION_PAGES = 2;

const SECTION_LIKE =
  /^(section|part|book|volume|act|parte|secci[oó]n|libro|volumen)\b/i;
/** Rows end in a page number; the title is whatever precedes it. */
const NUMBERED_ROW = /^(.{2,200}?)\s+(\d{1,4})$/;
/** A leading heading marker, used by the no-contents-page fallback. */
const HEADING_MARKER = /^(chapter|cap[ií]tulo|ch\.?\s*\d|section|part|lesson|lecci[oó]n|appendix)\b/i;

function compact(value: string): string {
  return value.toLowerCase().replace(/[^a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00fc\u00f1]/g, '');
}

function isContentsHeading(line: string): boolean {
  const key = compact(line);
  if (key.length > 24) return false;
  return (
    key === 'contents' ||
    key === 'tableofcontents' ||
    key === 'indice' ||
    key === 'contenido' ||
    key === 'contenidos' ||
    key === 'sumario'
  );
}

function isPageNumberOnly(line: string): boolean {
  return /^\d{1,4}$/.test(line.trim());
}

function cleanLabel(value: string): string {
  return value
    .replace(/[\u2026.\u00b7\u2022]{2,}\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ParsedRow {
  label: string;
  page: number;
}

/** One line → one contents row, or null when the line is not a numbered row. */
function parseRow(line: string, pageCount: number, lastPage: number): ParsedRow | null {
  const trimmed = line.trim();
  if (!trimmed || isPageNumberOnly(trimmed)) return null;

  const match = NUMBERED_ROW.exec(trimmed);
  if (!match) return null;
  const label = cleanLabel(match[1] ?? '');
  const page = Number(match[2]);
  if (label.length < 2 || /^\d+$/.test(label)) return null;
  if (!Number.isFinite(page) || page < 1 || page > pageCount) return null;
  // Contents rows ascend. A number that does not means a wrapped line or a
  // year, not a destination.
  if (page <= lastPage) return null;
  return { label, page };
}

function rowsToEntries(rows: ParsedRow[]): ReaderTocEntry[] {
  if (rows.length < 2) return [];
  const hasSections = rows.some((row) => SECTION_LIKE.test(row.label));
  return rows.map((row, index) => ({
    id: `pdf-toc-${index}`,
    label: row.label,
    depth: hasSections && !SECTION_LIKE.test(row.label) ? 1 : 0,
    page: row.page,
  }));
}

/** Pass 1: a printed contents page with page numbers. */
export function derivePdfTocFromContents(
  pages: readonly PdfPageLines[],
  pageCount: number,
): ReaderTocEntry[] {
  const start = pages.findIndex(({ lines }) =>
    lines.slice(0, 8).some((line) => isContentsHeading(line)),
  );
  if (start === -1) return [];

  const rows: ParsedRow[] = [];
  let lastPage = 0;
  let scanned = 0;
  for (let index = start; index < pages.length; index += 1) {
    if (scanned > CONTENTS_CONTINUATION_PAGES) break;
    let before = rows.length;
    for (const line of pages[index]?.lines ?? []) {
      const row = parseRow(line, pageCount, lastPage);
      if (row) {
        rows.push(row);
        lastPage = row.page;
      }
    }
    if (rows.length === before && scanned > 0) break;
    scanned += 1;
  }

  if (rows.length < 2) return [];
  // Page numbers must be plausible book destinations, not a year or a count.
  const span = rows[rows.length - 1]!.page - rows[0]!.page;
  if (span <= 0) return [];
  return rowsToEntries(rows);
}

function isHeadingLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length < 4 || trimmed.length > 90) return false;
  if (isPageNumberOnly(trimmed)) return false;
  if (HEADING_MARKER.test(trimmed)) return true;

  const letters = trimmed.replace(/[^\p{L}]/gu, '');
  if (letters.length < 4) return false;
  // Running headings are set in caps far more often than body text is.
  return letters === letters.toUpperCase() && letters !== letters.toLowerCase();
}

function firstHeading(lines: readonly string[]): string | null {
  for (const line of lines.slice(0, 5)) {
    if (isHeadingLine(line)) return cleanLabel(line);
  }
  return null;
}

/** Pass 2: chapter starts inferred from the running heading of each page. */
export function derivePdfTocFromHeadings(
  pages: readonly PdfPageLines[],
  pageCount: number,
): ReaderTocEntry[] {
  const groups: Array<{ label: string; page: number }> = [];
  const occurrences = new Map<string, number>();
  let previous = '';
  for (const { page, lines } of pages) {
    if (page < 1 || page > pageCount) continue;
    const heading = firstHeading(lines);
    if (!heading) continue;
    occurrences.set(heading, (occurrences.get(heading) ?? 0) + 1);
    if (heading === previous) continue;
    // A heading that changes on every page is likely body text in caps, not a
    // chapter title. Requiring at least two pages a group keeps it honest.
    groups.push({ label: heading, page });
    previous = heading;
  }
  if (groups.length < 2) return [];

  // Running headers repeat across a large share of the book; chapter titles
  // repeat only while their chapter runs. Frequency separates the two.
  const repeatedLimit = Math.max(2, Math.ceil(pages.length * 0.2));
  const kept = groups.filter((group) => (occurrences.get(group.label) ?? 0) <= repeatedLimit);
  if (kept.length < 2) return [];

  const seen = new Set<number>();
  const entries: ReaderTocEntry[] = [];
  for (const group of kept) {
    if (seen.has(group.page)) continue;
    seen.add(group.page);
    entries.push({
      id: `pdf-toc-${entries.length}`,
      label: group.label,
      depth: SECTION_LIKE.test(group.label) ? 0 : 1,
      page: group.page,
    });
  }
  return entries.length >= 2 ? entries : [];
}

export function derivePdfToc(
  pages: readonly PdfPageLines[],
  pageCount: number,
): ReaderTocEntry[] {
  const total = Math.max(0, Math.floor(pageCount));
  if (total < 2) return [];
  return (
    derivePdfTocFromContents(pages, total) || derivePdfTocFromHeadings(pages, total)
  );
}

/** Split pdf.js text items into visual lines, keeping `hasEOL` boundaries. */
export function linesFromTextItems(
  items: ReadonlyArray<{ str?: unknown; hasEOL?: unknown }>,
): string[] {
  const lines: string[] = [];
  let current = '';
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    current += item.str;
    if (item.hasEOL === true) {
      if (current.trim()) lines.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines;
}

async function readPageLines(
  doc: PDFDocumentProxy,
  page: number,
): Promise<PdfPageLines> {
  try {
    const pdfPage = await doc.getPage(page);
    const content = await pdfPage.getTextContent();
    const lines = linesFromTextItems(
      content.items as ReadonlyArray<{ str?: unknown; hasEOL?: unknown }>,
    );
    return { page, lines };
  } catch {
    return { page, lines: [] };
  }
}

/**
 * The reader's contents adapter: the PDF's own outline first (it is authored
 * and exact), then a derived one. Never throws: a book without a table of
 * contents still reads, it just has an empty drawer.
 */
export async function loadPdfToc(doc: PDFDocumentProxy): Promise<ReaderTocEntry[]> {
  const outline = await loadPdfOutline(doc);
  if (outline.length > 0) return outline;

  const total = Math.max(0, Math.floor(doc.numPages));
  if (total < 2) return [];

  const pages: PdfPageLines[] = [];
  const contentsLimit = Math.min(total, CONTENTS_SCAN_PAGES + CONTENTS_CONTINUATION_PAGES);
  for (let page = 1; page <= contentsLimit; page += 1) {
    pages.push(await readPageLines(doc, page));
  }

  const fromContents = derivePdfTocFromContents(pages, total);
  if (fromContents.length > 0) return fromContents;

  const headingLimit = Math.min(total, HEADING_SCAN_PAGES);
  for (let page = contentsLimit + 1; page <= headingLimit; page += 1) {
    pages.push(await readPageLines(doc, page));
  }
  return derivePdfTocFromHeadings(pages, total);
}
