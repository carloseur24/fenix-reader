/**
 * `[ch N · §Title]` — the citation grammar.
 *
 * The model cites chapter numbers it can see in the context blocks; the chip
 * resolves the number against the outline and only accepts the match when the
 * entry number is exactly the cited number. The title is a display hint and a
 * weak anti-spoof check, never a primary key. Everything here is pure so
 * Phase 10 and the unit tests can use it without a DOM.
 */

import type { ReaderHandle } from '../contracts';
import type { OutlineEntry, StudyOutline } from './outline';
import { entryForNumber } from './outline';
import { goToEpubSection, goToPdfPage, peekReaderHandle } from './reader-bridge';

export interface Citation {
  /** Chapter number as written by the model. */
  chapter: number;
  /** Label as written by the model (without the leading §). */
  title: string;
  /** The exact matched text, for debugging and tests. */
  raw: string;
}

/** Tolerant on separators and spacing; strict on the bracket shape. */
const CITATION_RE =
  /\[\s*ch(?:apter)?\.?\s*(\d{1,4})\s*(?:[·•∙⋅]|[-–—|])\s*§?\s*([^\]\n]{1,120}?)\s*\]/gi;

/**
 * Split a reply into its citable markers and the prose with them removed.
 * Dedupes identical chapter+title pairs while preserving first appearance.
 */
export function parseCitations(input: string): { body: string; citations: Citation[] } {
  const seen = new Set<string>();
  const citations: Citation[] = [];

  const body = input.replace(CITATION_RE, (raw, chapterText: string, title: string) => {
    const chapter = Number.parseInt(chapterText, 10);
    const cleanTitle = title.replace(/^§\s*/, '').replace(/\s+/g, ' ').trim();
    if (!Number.isFinite(chapter) || chapter < 0) return raw;
    const key = `${chapter}|${cleanTitle.toLocaleLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      citations.push({ chapter, title: cleanTitle, raw });
    }
    return '';
  });

  return { body: tidy(body), citations };
}

export function stripCitations(input: string): string {
  return parseCitations(input).body;
}

/**
 * Removing an inline marker leaves doubled spaces and a stranded space before
 * punctuation. Fix only that; never reflow the model's own paragraphs.
 */
function tidy(input: string): string {
  return input
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function fold(value: string): string {
  return value
    .toLocaleLowerCase()
    .replace(/§/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Resolve a citation strictly by the number the model wrote. A title is a
 * display hint, never an identity: `[ch 9999 · §A Real Title]` must resolve to
 * nothing, not to the real chapter that happens to share the title.
 */
export function resolveCitation(
  outline: StudyOutline | null,
  citation: Citation,
): OutlineEntry | null {
  if (!outline || !Number.isFinite(citation.chapter)) return null;
  const entry = entryForNumber(outline, citation.chapter);
  if (!entry || entry.number !== citation.chapter) return null;

  // A non-empty title that shares nothing with the resolved entry is a spoof
  // attempt, not a citation with a paraphrased label.
  if (citation.title && !titleAgrees(entry.label, citation.title)) return null;
  return entry;
}

/** True when two labels share a meaningful word (or one contains the other). */
function titleAgrees(entryLabel: string, citationTitle: string): boolean {
  const entry = fold(entryLabel);
  const cited = fold(citationTitle);
  if (!entry || !cited) return true;
  if (entry.includes(cited) || cited.includes(entry)) return true;
  const wanted = new Set(cited.split(' ').filter(Boolean));
  if (wanted.size === 0) return true;
  let shared = 0;
  for (const word of entry.split(' ')) if (wanted.has(word)) shared += 1;
  return shared > 0;
}

export interface CitationTarget {
  kind: 'epub' | 'pdf';
  cfi?: string;
  spineIndex?: number;
  page?: number;
}

/**
 * What a click should do. The resolved entry is the only target: the model's
 * number is never used raw. For a PDF the resolved page is checked against the
 * real page count, so a hallucinated `page 99999` cannot drive the viewer.
 */
export function citationTarget(
  bookId: string,
  outline: StudyOutline | null,
  citation: Citation,
): CitationTarget | null {
  void bookId;
  const entry = resolveCitation(outline, citation);
  if (!outline || !entry) return null;

  if (outline.kind === 'pdf') {
    const page = entry.page ?? entry.number;
    const total = outline.entries.length;
    if (!Number.isFinite(page) || page < 1 || page > total) return null;
    return { kind: 'pdf', page };
  }

  return {
    kind: 'epub',
    ...(entry.cfi ? { cfi: entry.cfi } : {}),
    ...(typeof entry.spineIndex === 'number' ? { spineIndex: entry.spineIndex } : {}),
    ...(typeof entry.page === 'number' ? { page: entry.page } : {}),
  };
}

/**
 * Move the open reader. The frozen `ReaderHandle` is the normal path for both
 * formats now; the PDF `rr:go-to-page` event remains as the fallback for a
 * surface that mounted before the PDF handle did. Returns false when the chip
 * is inert (no reader for this book), so the UI can say so.
 */
export function jumpToCitation(
  bookId: string,
  outline: StudyOutline | null,
  citation: Citation,
  handle: ReaderHandle | null = peekReaderHandle(),
): boolean {
  const target = citationTarget(bookId, outline, citation);
  if (!target) return false;

  if (target.kind === 'pdf') {
    const page = target.page;
    if (page === undefined || !Number.isFinite(page)) return false;
    if (handle) {
      void handle.goTo({ page });
      return true;
    }
    goToPdfPage(page);
    return true;
  }

  if (!handle) return false;
  if (target.cfi || typeof target.spineIndex === 'number') {
    goToEpubSection(handle, target.cfi, target.spineIndex);
    return true;
  }
  return false;
}
