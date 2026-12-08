/**
 * The book outline: the frozen bridge between the TOC, the chunk table and a
 * citation.
 *
 * A chunk row may not carry a chapter number or a CFI (that shape is frozen at
 * `{bookId, href, chapterTitle, index, text, tokens}`), so the outline owns
 * everything a citation needs: the number the model is told to cite, the label
 * a chip shows, and the CFI/page a click jumps to.
 *
 * Lives in `settings['study:outline:<bookId>']`, written once per book by the
 * chunker and read on every send. `loaded` in-memory cache keeps sends
 * synchronous after the first read.
 *
 * No browser API at module scope.
 */

import type { ReaderLocation } from '../contracts';
import type { ReaderTocEntry } from '../reader/toc';
import { get, put } from '../db';
import { flattenToc, labelFromHref, normalizeHref } from '../epub/location';
import type { EpubNavItem } from '../epub/epub-types';
import { spineIndexFromCfi } from './reader-bridge';
import { normalizeText, oneLine } from './text';

import type { MessageKey, Vars } from '../../i18n';

export interface OutlineEntry {
  /** 1-based citation number, in reading order. */
  number: number;
  label: string;
  /** Set for synthetic rows ("Front matter", "Section N"); real TOC labels stay literal. */
  labelKey?: MessageKey;
  labelVars?: Vars;
  /** Spine href for EPUB, `page:N` for PDF. */
  href: string;
  /** EPUB section start, derived from epub.js' own cfiBase. */
  cfi?: string;
  /** EPUB spine index. */
  spineIndex?: number;
  /** PDF page (also set for EPUB as `spineIndex + 1`, for the goTo fallback). */
  page?: number;
  /** TOC nesting; 0 is a chapter. */
  depth: number;
}

export interface StudyOutline {
  bookId: string;
  kind: 'epub' | 'pdf';
  entries: OutlineEntry[];
  /** True once the chunker has finished (even if it produced zero chunks). */
  chunked: boolean;
  chunkCount: number;
  words: number;
  generatedAt: number;
}

export const OUTLINE_KEY_PREFIX = 'study:outline:';

export function outlineKey(bookId: string): string {
  return `${OUTLINE_KEY_PREFIX}${bookId}`;
}

const CACHE_LIMIT = 8;
const cache = new Map<string, StudyOutline>();

function remember(outline: StudyOutline): StudyOutline {
  cache.delete(outline.bookId);
  cache.set(outline.bookId, outline);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (typeof oldest !== 'string') break;
    cache.delete(oldest);
  }
  return outline;
}

function isEntry(value: unknown): value is OutlineEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.number === 'number' &&
    Number.isFinite(entry.number) &&
    typeof entry.label === 'string' &&
    typeof entry.href === 'string' &&
    typeof entry.depth === 'number'
  );
}

export function sanitizeOutline(raw: unknown, bookId: string): StudyOutline | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.entries)) return null;
  const entries = record.entries.filter(isEntry);
  if (entries.length === 0 && record.kind !== 'pdf') return null;

  return {
    bookId,
    kind: record.kind === 'pdf' ? 'pdf' : 'epub',
    entries,
    chunked: record.chunked === true,
    chunkCount:
      typeof record.chunkCount === 'number' && Number.isFinite(record.chunkCount)
        ? Math.max(0, Math.floor(record.chunkCount))
        : 0,
    words:
      typeof record.words === 'number' && Number.isFinite(record.words)
        ? Math.max(0, Math.floor(record.words))
        : 0,
    generatedAt:
      typeof record.generatedAt === 'number' && Number.isFinite(record.generatedAt)
        ? record.generatedAt
        : 0,
  };
}

export async function loadOutline(bookId: string): Promise<StudyOutline | null> {
  if (!bookId) return null;
  const cached = cache.get(bookId);
  if (cached) return cached;

  try {
    const row = await get('settings', outlineKey(bookId));
    const outline = sanitizeOutline(row?.value, bookId);
    return outline ? remember(outline) : null;
  } catch {
    return null;
  }
}

export async function saveOutline(outline: StudyOutline): Promise<void> {
  remember(outline);
  try {
    await put('settings', {
      key: outlineKey(outline.bookId),
      value: outline,
      updatedAt: Date.now(),
    });
  } catch {
    // The chunk rows are the durable part; the outline is rebuilt next open.
  }
}

export function forgetOutline(bookId: string): void {
  cache.delete(bookId);
}

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

/**
 * The chapter a spine section belongs to: the nearest TOC entry at or before
 * it, with the earliest entry winning inside one section (a chapter beats its
 * own subsections). Mirrors `activeTocEntry` in lib/epub/location.ts.
 */
export function entryForSpine(
  outline: StudyOutline | null,
  spineIndex: number | null,
): OutlineEntry | null {
  if (!outline || spineIndex === null || !Number.isFinite(spineIndex)) return null;
  let best: OutlineEntry | null = null;
  for (const entry of outline.entries) {
    if (typeof entry.spineIndex !== 'number') continue;
    if (entry.spineIndex > spineIndex) continue;
    if (!best || entry.spineIndex > (best.spineIndex ?? -1)) best = entry;
  }
  return best;
}

export function entryForNumber(
  outline: StudyOutline | null,
  chapter: number,
): OutlineEntry | null {
  if (!outline) return null;
  return outline.entries.find((entry) => entry.number === chapter) ?? null;
}

export function entryForPage(
  outline: StudyOutline | null,
  page: number,
): OutlineEntry | null {
  if (!outline || !Number.isFinite(page)) return null;
  return outline.entries.find((entry) => entry.page === page) ?? null;
}

function foldLabel(label: string): string {
  return label
    .toLocaleLowerCase()
    .replace(/§/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Chunk rows store the label, not the number; resolve it back. */
export function entryForLabel(
  outline: StudyOutline | null,
  label: string,
): OutlineEntry | null {
  if (!outline) return null;
  const wanted = foldLabel(label);
  if (!wanted) return null;

  const exact = outline.entries.find((entry) => foldLabel(entry.label) === wanted);
  if (exact) return exact;

  // "Chapter 3: The Loop" vs "The Loop" — accept a contained label when it is
  // distinctive enough that it cannot be the book's own title heading.
  let best: OutlineEntry | null = null;
  let bestScore = 0;
  for (const entry of outline.entries) {
    const candidate = foldLabel(entry.label);
    if (candidate.length < 6) continue;
    if (wanted.includes(candidate) || candidate.includes(wanted)) {
      const score = Math.min(candidate.length, wanted.length) / Math.max(candidate.length, wanted.length);
      if (score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }
  }
  return bestScore >= 0.6 ? best : null;
}

/** The chapter the reader is in, from a CFI (EPUB) or a page (PDF). */
export function currentChapter(
  outline: StudyOutline | null,
  location: ReaderLocation | null,
): OutlineEntry | null {
  if (!outline) return null;
  if (outline.kind === 'pdf') {
    const page = location?.page;
    return typeof page === 'number' ? entryForPage(outline, page) : null;
  }
  const spineIndex = spineIndexFromCfi(location?.cfi);
  return entryForSpine(outline, spineIndex);
}

/* ------------------------------------------------------------------ */
/* Builders (used by the chunker)                                      */
/* ------------------------------------------------------------------ */

export interface SpineSectionRef {
  index: number;
  href: string;
  /** epub.js `section.cfiBase`, e.g. `/6/14`. */
  cfiBase?: string;
}

function sectionCfi(section: SpineSectionRef | undefined): string | undefined {
  const base = section?.cfiBase?.trim();
  if (!base || !base.startsWith('/')) return undefined;
  // Body's first element child: a valid, stable start-of-section CFI that does
  // not depend on how many words the section has.
  return `epubcfi(${base}!/4/2)`;
}

/** Stable ordering: reading position first, nav order for entries sharing one. */
function orderEntries(entries: OutlineEntry[]): OutlineEntry[] {
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => {
      const left = a.entry.spineIndex;
      const right = b.entry.spineIndex;
      const leftKey = typeof left === 'number' ? left : Number.MAX_SAFE_INTEGER;
      const rightKey = typeof right === 'number' ? right : Number.MAX_SAFE_INTEGER;
      return leftKey - rightKey || a.index - b.index;
    })
    .map(({ entry }) => entry)
    .map((entry, index) => ({ ...entry, number: index + 1 }));
}

/**
 * Turn the nav tree + the spine into numbered entries.
 *
 * Three shapes are handled: a normal EPUB 3 nav, an EPUB 2 NCX (same nav
 * object after epub.js parses it), and a book with no usable nav at all —
 * where each spine section becomes a numbered entry so citations and retrieval
 * still work.
 */
export function buildEpubOutline(
  bookId: string,
  nav: readonly EpubNavItem[] | undefined,
  spine: readonly SpineSectionRef[],
): StudyOutline {
  const sectionAt = (index: number | null): SpineSectionRef | undefined =>
    index === null ? undefined : spine[index];

  const resolved = flattenToc(nav ?? [], (href) => {
    const clean = href.split('#')[0]?.trim() ?? '';
    if (!clean) return null;
    const wanted = normalizeHref(clean);
    const wantedBase = wanted.split('/').pop() ?? wanted;
    for (const section of spine) {
      const actual = normalizeHref(section.href);
      if (actual === wanted || (actual.split('/').pop() ?? actual) === wantedBase) {
        return section.index;
      }
    }
    return null;
  }).filter((entry) => entry.spineIndex !== null);

  let entries: OutlineEntry[];

  if (resolved.length > 0) {
    entries = resolved.map((entry) => {
      const section = sectionAt(entry.spineIndex);
      return {
        number: 0,
        label: entry.label,
        href: section?.href ?? entry.href,
        ...(sectionCfi(section) ? { cfi: sectionCfi(section) } : {}),
        ...(typeof entry.spineIndex === 'number' ? { spineIndex: entry.spineIndex } : {}),
        page: (entry.spineIndex ?? 0) + 1,
        depth: entry.depth,
      };
    });

    const firstNav = Math.min(...entries.map((entry) => entry.spineIndex ?? Number.MAX_SAFE_INTEGER));
    if (Number.isFinite(firstNav) && firstNav > 0) {
      const first = spine[0];
      if (first) {
        entries.unshift({
          number: 0,
          label: 'Front matter',
          labelKey: 'study.frontMatter',
          href: first.href,
          ...(sectionCfi(first) ? { cfi: sectionCfi(first) } : {}),
          spineIndex: first.index,
          page: first.index + 1,
          depth: 0,
        });
      }
    }
  } else {
    // No nav: one entry per section. The label is the file stem, which is the
    // only honest name available; the reader's own TOC drawer does the same.
    entries = spine.map((section) => ({
      number: 0,
      ...(oneLine(labelFromHref(section.href), 72)
        ? { label: oneLine(labelFromHref(section.href), 72) }
        : {
            label: `Section ${section.index + 1}`,
            labelKey: 'study.sectionLabel',
            labelVars: { number: section.index + 1 },
          }),
      href: section.href,
      ...(sectionCfi(section) ? { cfi: sectionCfi(section) } : {}),
      spineIndex: section.index,
      page: section.index + 1,
      depth: 0,
    }));
  }

  return {
    bookId,
    kind: 'epub',
    entries: orderEntries(entries),
    chunked: false,
    chunkCount: 0,
    words: 0,
    generatedAt: Date.now(),
  };
}

export function buildPdfOutline(
  bookId: string,
  pageCount: number,
  toc: readonly ReaderTocEntry[] = [],
): StudyOutline {
  const total = Math.max(0, Math.floor(pageCount));
  // A derived/embedded contents row names the chapter that starts on its page;
  // every page until the next row inherits that label. Pages before the first
  // row (cover, copyright, contents itself) stay "Page N".
  const starts = toc
    .filter((entry): entry is ReaderTocEntry & { page: number } =>
      typeof entry.page === 'number' && entry.page >= 1 && entry.page <= total,
    )
    .sort((a, b) => a.page - b.page);
  const entries: OutlineEntry[] = [];
  let current: ReaderTocEntry | null = null;
  let next = 0;
  for (let page = 1; page <= total; page += 1) {
    while (next < starts.length && starts[next]!.page <= page) {
      current = starts[next]!;
      next += 1;
    }
    entries.push({
      number: page,
      label: current?.label ?? `Page ${page}`,
      href: `page:${page}`,
      page,
      depth: current?.depth ?? 0,
    });
  }
  return {
    bookId,
    kind: 'pdf',
    entries,
    chunked: false,
    chunkCount: 0,
    words: 0,
    generatedAt: Date.now(),
  };
}

/** Compact TOC block for the system prompt. */
export function outlineLines(outline: StudyOutline | null, maxChars: number): string {
  if (!outline) return '';
  if (outline.kind === 'pdf') {
    const total = outline.entries.length;
    const named = outline.entries.filter((entry) => !/^Page \d+$/.test(entry.label));
    if (named.length === 0) {
      return `${total} pages. Cite a page as [ch N · §Page N], where N is the page number.`;
    }
    // One row per chapter, not per page: the prompt budget stays bounded even
    // when the derived contents names 200 chapters.
    const lines: string[] = [];
    let used = 0;
    let previous = '';
    for (const entry of named) {
      if (entry.label === previous) continue;
      previous = entry.label;
      const line = `${entry.label} — p. ${entry.page ?? entry.number}`;
      if (used + line.length + 1 > maxChars - 90) break;
      lines.push(line);
      used += line.length + 1;
    }
    return `${total} pages. Chapters:\n${lines.join('\n')}\nCite a page as [ch N · §Page N], where N is the page number.`;
  }

  const lines: string[] = [];
  let used = 0;
  const indent = (depth: number) => '  '.repeat(Math.min(2, Math.max(0, depth)));

  for (let index = 0; index < outline.entries.length; index += 1) {
    const entry = outline.entries[index];
    if (!entry) continue;
    const line = `${entry.number}. ${indent(entry.depth)}${normalizeText(entry.label)}`;
    if (used + line.length + 1 > maxChars) {
      lines.push(`… (${outline.entries.length - index} more chapters)`);
      break;
    }
    lines.push(line);
    used += line.length + 1;
  }

  return lines.join('\n');
}
