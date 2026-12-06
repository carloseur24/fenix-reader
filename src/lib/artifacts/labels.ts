/**
 * Chapter labels, excerpts and timestamps for bookmarks and notes.
 *
 * There is no "chapter title" API on the frozen `ReaderHandle`. The honest
 * source is the TOC outline Phase 6 writes to
 * `settings['study:outline:<bookId>']`: each entry carries the CFI of its
 * section start, and epub.js CFIs nest by text prefix:
 *
 *   outline entry  epubcfi(/6/14[ch3]!/4/2)
 *   bookmark       epubcfi(/6/14[ch3]!/4/2/2/1:0)
 *
 * The outline builder writes the entry CFI from `section.cfiBase`, which can
 * omit the `[ch3]` assertion the reader's live CFI carries. Comparing the
 * asserted forms with `startsWith` therefore fails for the very common case,
 * so both sides are stripped of `[...]` assertions before the prefix test.
 * The longest matching entry wins: a subsection beats its chapter.
 *
 * When no outline exists the label is the current percentage (or "Saved
 * place" when even progress is missing). That is deliberately boring: a
 * wrong chapter name is worse than a percentage.
 *
 * No browser API at module scope.
 */

import type { MessageKey, Vars } from '../../i18n';
import { clipText, pageNumber, percentNumber } from './guards';

/** Injected so this pure module never imports the locale store. */
export type ChapterLabelTranslate = (key: MessageKey, vars?: Vars) => string;

/**
 * English fallback for non-UI consumers (the model prompt digest). Components
 * pass `useT().t`, which is the source of truth for rendered labels.
 */
const plainEnglish: ChapterLabelTranslate = (key, vars) => {
  if (key === 'artifacts.pageLabel') return `Page ${vars?.page}`;
  if (key === 'artifacts.pdfLabel') return 'PDF';
  if (key === 'artifacts.percentLabel') return `${vars?.percent}%`;
  return 'Saved place';
};

export type BookKind = 'epub' | 'pdf';

/** The structural slice of `StudyOutline` this module needs. */
export interface OutlineLike {
  entries: ReadonlyArray<{ label: string; cfi?: string }>;
}

/** Strip epub.js assertions: `/6/14[ch3]` → `/6/14`. */
export function cfiWithoutAssertions(cfi: string): string {
  return cfi.replace(/\[[^\]]*\]/gu, '').trim();
}

function isPathBoundary(rest: string): boolean {
  if (rest === '') return true;
  return rest.startsWith('/') || rest.startsWith('!') || rest.startsWith(':') || rest.startsWith(',');
}

/**
 * True when `prefix` names the same or an ancestor path as `target`.
 *
 * The boundary check matters: `epubcfi(/6/14!/4/2)` must not match
 * `epubcfi(/6/14!/4/20/...)`, where the next character is `0`.
 */
export function isCfiPrefix(prefix: string, target: string): boolean {
  const left = cfiWithoutAssertions(prefix);
  const right = cfiWithoutAssertions(target);
  if (!left || !right || !right.startsWith(left)) return false;
  return isPathBoundary(right.slice(left.length));
}

/** The TOC label for a CFI, or null when the outline cannot name it. */
export function outlineLabelForCfi(outline: OutlineLike | null | undefined, cfi: string): string | null {
  if (!outline || !cfi) return null;

  let bestLabel = '';
  let bestLength = 0;
  for (const entry of outline.entries) {
    if (!entry || typeof entry.cfi !== 'string' || typeof entry.label !== 'string') continue;
    const label = entry.label.trim();
    const candidate = entry.cfi.trim();
    if (!label || !candidate) continue;
    if (!isCfiPrefix(candidate, cfi)) continue;
    const length = cfiWithoutAssertions(candidate).length;
    if (length > bestLength) {
      bestLength = length;
      bestLabel = label;
    }
  }

  return bestLabel || null;
}

export interface ChapterLabelInput {
  kind: BookKind | null;
  cfi?: string;
  page?: number;
  /** Reader progress 0–1, used only when the outline cannot name the CFI. */
  percent?: number;
  outline?: OutlineLike | null;
}

/**
 * The label a bookmark stores and a note row derives. PDF always says
 * `Page N`; EPUB asks the outline first, then falls back to the percentage.
 */
export function resolveChapterLabel(
  input: ChapterLabelInput,
  translate: ChapterLabelTranslate = plainEnglish,
): string {
  const page = pageNumber(input.page);

  if (input.kind === 'pdf') {
    return page
      ? translate('artifacts.pageLabel', { page })
      : translate('artifacts.pdfLabel');
  }

  const cfi = typeof input.cfi === 'string' ? input.cfi.trim() : '';
  if (cfi) {
    const fromOutline = outlineLabelForCfi(input.outline, cfi);
    if (fromOutline) return fromOutline;
  }

  // A row whose book vanished has `kind: null`. A PDF-looking row (page, no
  // CFI) still deserves the only honest label available.
  if (input.kind === null && page && !cfi) {
    return translate('artifacts.pageLabel', { page });
  }

  const percent = percentNumber(input.percent);
  if (percent !== null) {
    return translate('artifacts.percentLabel', { percent: Math.round(percent * 100) });
  }
  if (page) return translate('artifacts.pageLabel', { page });
  return translate('artifacts.savedPlace');
}

/**
 * First ~60 characters of a chapter/page for the bookmark card. If the text
 * cannot be read the caller passes the chapter label instead; this function
 * returns '' rather than inventing a sentence.
 */
export function excerptFromText(text: unknown, limit = 60): string {
  return clipText(text, limit);
}

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});
const monthFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});
const fullFormat = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

/** A compact saved-at stamp: time today, "12 Mar" this year, full date before. */
export function formatSavedAt(timestamp: number, now = Date.now()): string {
  if (!Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date(now);

  if (date.toDateString() === today.toDateString()) return timeFormat.format(date);
  if (date.getFullYear() === today.getFullYear()) return monthFormat.format(date);
  return fullFormat.format(date);
}

/** Full timestamp for a `title` attribute (the compact stamp stays readable). */
export function fullTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString();
}

/** ISO string for `<time dateTime>`; '' when the row is corrupt. */
export function isoTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

/** "42%" from a 0–1 value, or '' when progress is absent. */
export function formatPercent(
  percent: number | undefined | null,
  translate: ChapterLabelTranslate = plainEnglish,
): string {
  const value = percentNumber(percent);
  return value === null
    ? ''
    : translate('artifacts.percentLabel', { percent: Math.round(value * 100) });
}
