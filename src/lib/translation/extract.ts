/**
 * Source extraction for the translation studio.
 *
 * Two book families, one output shape:
 *
 *  - EPUB (including an EPUB generated from Markdown): open the stored bytes
 *    with the same epub.js engine the reader uses, walk the spine in order and
 *    turn each content document into paragraph blocks. Headings keep their
 *    level; scripts, styles, SVG and ruby annotations are never text. A chapter
 *    is capped at 40,000 characters and 500 paragraphs (the store's ceiling).
 *  - PDF: read each page's text layer with pdf.js, group text items into lines
 *    by their vertical position, then into paragraphs by vertical gaps and
 *    indentation. One page is one chapter (`page:<n>`), because PDF has no
 *    reliable chapter structure without a full layout engine.
 *
 * Extraction is deliberately local: only `BookRecord.fileBlob` is read. It
 * never re-downloads the book, never trusts a remote URL and never renders a
 * page just to get its text.
 *
 * Empty chapters are skipped, not stored as blank rows. Every returned
 * paragraph already has its stable `p<chapter>.<index>` id, so a resumed job
 * can match a stored row to the same source paragraph.
 *
 * Heavy parsers are dynamic imports inside the branch that needs them: this
 * module is import-safe during the Astro static build.
 */

import type { BookRecord } from '../contracts';
import { loadEpubEngine } from '../epub/engine';
import type { EpubNavItem } from '../epub/epub-types';
import { flattenToc, labelFromHref, normalizeHref } from '../epub/location';
import { withTimeout } from '../storage/timeout';
import {
  assignParagraphIds,
  sourceUnits,
  type ParagraphBlock,
  type SourceParagraph,
} from './chunk';
import { TRANSLATION_WORDS_PER_REQUEST } from './cost';
import {
  MAX_TRANSLATION_CHAPTERS,
  MAX_TRANSLATION_HREF_CHARS,
  MAX_TRANSLATION_LABEL_CHARS,
  MAX_TRANSLATION_PAIRS,
} from './types';

/** A translated chapter never needs more source text than this per request set. */
export const TRANSLATION_CHAPTER_MAX_CHARS = 40_000;
/** One paragraph block; larger blocks are split at a sentence boundary. */
export const TRANSLATION_PARAGRAPH_MAX_CHARS = 4_000;
export const TRANSLATION_MAX_PARAGRAPHS_PER_CHAPTER = MAX_TRANSLATION_PAIRS;

const EPUB_OPEN_TIMEOUT_MS = 30_000;
const NAV_TIMEOUT_MS = 10_000;
const SECTION_TIMEOUT_MS = 20_000;
const PDF_PAGE_TIMEOUT_MS = 20_000;

/** Bound a hostile DOM: a 200k-node chapter is not a book chapter. */
const MAX_DOM_NODES = 200_000;
/** Flush the inline buffer before a single text node can grow without bound. */
const MAX_BUFFER_CHARS = TRANSLATION_PARAGRAPH_MAX_CHARS * 2;

const IGNORED_TAGS = new Set([
  'script',
  'style',
  'template',
  'noscript',
  'svg',
  'math',
  'iframe',
  'object',
  'embed',
  'canvas',
  'audio',
  'video',
  'source',
  'track',
  'map',
  'area',
  'rt',
  'rp',
  'head',
  'title',
  'meta',
  'link',
  'base',
]);

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'body',
  'caption',
  'dd',
  'details',
  'dialog',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'header',
  'hgroup',
  'hr',
  'html',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul',
]);

export interface ExtractedChapter {
  /** Zero-based reading-order position after empty chapters were skipped. */
  index: number;
  /** Spine href for EPUB, `page:<n>` for PDF. */
  sourceHref: string;
  /** Display label from the TOC, or `Page N`/a file stem. */
  label: string;
  paragraphs: SourceParagraph[];
  /** Source units (space-delimited words plus unspsaced-script characters). */
  words: number;
  /** True when the 40,000-character or 500-paragraph cap cut this chapter. */
  truncated: boolean;
}

export interface ExtractionResult {
  kind: 'epub' | 'pdf';
  chapters: ExtractedChapter[];
  /** Total source units across every extracted chapter. */
  wordCount: number;
  /** Spine sections/pages that produced no readable text. */
  skippedChapters: number;
  /** Chapters whose cap cut text off. */
  truncatedChapters: number;
}

export interface ExtractOptions {
  /** Defaults to the store's 300-chapter ceiling. */
  maxChapters?: number;
  /** Defaults to 40,000 characters. */
  maxChapterChars?: number;
  /** Defaults to the store's 500-pair ceiling. */
  maxParagraphs?: number;
  signal?: AbortSignal;
}

export type ExtractionFailure = 'open' | 'engine' | 'unsupported' | 'empty';

/** A failure the studio can show as one sentence and retry later. */
export class TranslationExtractionError extends Error {
  readonly code: ExtractionFailure;

  constructor(code: ExtractionFailure, message: string) {
    super(message);
    this.name = 'TranslationExtractionError';
    this.code = code;
    Object.setPrototypeOf(this, TranslationExtractionError.prototype);
  }
}

export function isTranslationExtractionError(
  value: unknown,
): value is TranslationExtractionError {
  return value instanceof TranslationExtractionError;
}

/* ------------------------------------------------------------------ */
/* Options and small helpers                                           */
/* ------------------------------------------------------------------ */

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function capCodePoints(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return Array.from(value).slice(0, limit).join('');
}

function normalizeBlockText(value: string): string {
  return value
    .replace(/\u00a0/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  const error = new Error('Extraction was cancelled.');
  error.name = 'AbortError';
  throw error;
}

function abortError(): Error {
  const error = new Error('Extraction was cancelled.');
  error.name = 'AbortError';
  return error;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === 'AbortError') ||
    (typeof DOMException !== 'undefined' &&
      error instanceof DOMException &&
      error.name === 'AbortError')
  );
}

/**
 * Choose a piece size that keeps one paragraph near the request's source-unit
 * budget. A 4,000-character Latin paragraph stays whole (~650 words); a CJK or
 * mixed paragraph is cut smaller so its output still fits ~1,200 tokens.
 */
function unitAwareSize(text: string, requested: number): number {
  const units = sourceUnits(text);
  if (units <= TRANSLATION_WORDS_PER_REQUEST) return requested;

  const ratio = units / Math.max(1, text.length);
  const chars = Math.max(
    200,
    Math.floor(TRANSLATION_WORDS_PER_REQUEST / Math.max(ratio, 1 / 8)),
  );
  return Math.max(1, Math.min(requested, chars));
}

/** Last sentence boundary before `limit`, else the last space, else `limit`. */
function findCut(text: string, limit: number): number {
  const window = text.slice(0, limit);

  // CJK sentences end with a full-width mark and no following space.
  const cjk = /[。！？]/g;
  let match: RegExpExecArray | null;
  let cjkCut = -1;
  while ((match = cjk.exec(window)) !== null) {
    const at = match.index + match[0].length;
    if (at >= limit * 0.45) cjkCut = at;
  }
  if (cjkCut > 0) return cjkCut;

  const sentence = /[.!?…](?:["'”’»)\]]+)?\s/g;
  let sentenceCut = -1;
  while ((match = sentence.exec(window)) !== null) {
    const at = match.index + match[0].length;
    if (at > limit) break;
    if (at >= limit * 0.45) sentenceCut = at;
  }
  if (sentenceCut > 0) return sentenceCut;

  const space = window.lastIndexOf(' ');
  if (space > limit * 0.5) return space + 1;

  let cut = limit;
  const code = text.charCodeAt(cut - 1);
  // Never split a surrogate pair.
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return Math.max(1, cut);
}

/** Split one long block without losing text; pieces are trimmed. */
export function splitOversizedBlock(text: string, limit: number): string[] {
  const clean = normalizeBlockText(text);
  if (!clean) return [];
  const size = unitAwareSize(clean, Math.max(1, Math.floor(limit)));

  const pieces: string[] = [];
  let rest = clean;
  while (rest.length > size) {
    const cut = findCut(rest, size);
    const piece = rest.slice(0, cut).trim();
    if (piece) pieces.push(piece);
    const next = rest.slice(cut).trim();
    if (next === rest) break; // Defensive: a zero-progress cut never loops.
    rest = next;
  }
  if (rest) pieces.push(rest);
  return pieces;
}

/* ------------------------------------------------------------------ */
/* Public entry points                                                 */
/* ------------------------------------------------------------------ */

export async function extractBook(
  book: Pick<BookRecord, 'kind' | 'fileBlob'>,
  options: ExtractOptions = {},
): Promise<ExtractionResult> {
  throwIfAborted(options.signal);
  if (!book || !book.fileBlob || typeof book.fileBlob.arrayBuffer !== 'function') {
    throw new TranslationExtractionError(
      'unsupported',
      'This book has no readable file to translate.',
    );
  }
  if (book.kind === 'pdf') return extractPdf(book.fileBlob, options);
  return extractEpub(book.fileBlob, options);
}

/* ------------------------------------------------------------------ */
/* EPUB                                                                */
/* ------------------------------------------------------------------ */

interface ExtractionEpubSection {
  index: number;
  href: string;
  document?: Document;
  contents?: Element;
  load(request?: (path: string) => Promise<unknown>): Promise<Element | Document | string>;
}

interface ExtractionEpubBook {
  open(input: ArrayBuffer): Promise<unknown>;
  loaded: { navigation: Promise<{ toc: EpubNavItem[] }> };
  spine: {
    length?: number;
    get(target?: string | number): ExtractionEpubSection | null;
  };
  load(path: string): Promise<unknown>;
  destroy(): void;
}

interface SpineRef {
  index: number;
  href: string;
}

function emptyResult(kind: 'epub' | 'pdf'): ExtractionResult {
  return {
    kind,
    chapters: [],
    wordCount: 0,
    skippedChapters: 0,
    truncatedChapters: 0,
  };
}

function releaseSection(section: ExtractionEpubSection): void {
  // epub.js caches the parsed document on the spine item; a 300-section book
  // must not stay resident after extraction.
  try {
    section.document = undefined;
    section.contents = undefined;
  } catch {
    // A read-only spine item is still safe to forget.
  }
}

function nodeTypeOf(value: unknown): number {
  if (!value || typeof value !== 'object') return 0;
  const type = (value as { nodeType?: unknown }).nodeType;
  return typeof type === 'number' ? type : 0;
}

function documentRoot(
  loaded: unknown,
  section: ExtractionEpubSection,
): Element | null {
  const document =
    section.document ?? (nodeTypeOf(loaded) === 9 ? (loaded as Document) : undefined);

  if (document) {
    const body = document.body;
    if (body) return body;
    const root = document.documentElement;
    if (root) return root;
  }

  if (nodeTypeOf(loaded) === 1) return loaded as Element;

  if (typeof loaded === 'string' && typeof DOMParser !== 'undefined') {
    try {
      const parsed = new DOMParser().parseFromString(loaded, 'text/html');
      return parsed.body ?? parsed.documentElement;
    } catch {
      return null;
    }
  }

  return null;
}

/** Inline text for one heading, ignoring nested markup containers' scripts. */
function inlineText(root: Element, maxChars: number): string {
  const parts: string[] = [];
  const stack: Node[] = [root];
  let nodes = 0;
  let length = 0;

  while (stack.length > 0 && length < maxChars && nodes < 5_000) {
    const node = stack.pop();
    if (!node) break;
    nodes += 1;

    if (node.nodeType === 3) {
      const value = node.nodeValue ?? '';
      if (value) {
        parts.push(value);
        length += value.length;
      }
      continue;
    }
    if (node.nodeType !== 1) continue;

    const element = node as Element;
    const tag = (element.localName ?? element.tagName ?? '').toLowerCase();
    if (IGNORED_TAGS.has(tag)) continue;
    if (tag === 'br') {
      parts.push(' ');
      continue;
    }

    const children = element.childNodes;
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child) stack.push(child);
    }
  }

  return capCodePoints(normalizeBlockText(parts.join('')), maxChars);
}

interface RawBlocks {
  blocks: ParagraphBlock[];
  truncated: boolean;
}

/**
 * Walk one content document and collect paragraph-shaped blocks.
 *
 * A block element flushes the inline buffer on the way in and on the way out;
 * that yields one block per `<p>`, `<li>`, table cell, etc. while still keeping
 * text that sits directly inside a `<div>` or `<section>`. Headings are handled
 * as their own block and never recursively split.
 */
function blocksFromRoot(
  root: Element,
  maxChars: number,
  maxParagraphs: number,
  maxDomNodes: number,
): RawBlocks {
  const blocks: ParagraphBlock[] = [];
  const pieceLimit = Math.max(
    1,
    Math.min(TRANSLATION_PARAGRAPH_MAX_CHARS, maxChars),
  );
  const maxRawBlocks = Math.max(maxParagraphs * 2, 16);

  let buffer = '';
  let chars = 0;
  let scanned = 0;
  let truncated = false;
  let stop = false;
  let nodes = 0;

  const push = (value: string, headingLevel?: number): boolean => {
    const clean = normalizeBlockText(value);
    if (!clean) return true;

    const pieces =
      headingLevel !== undefined
        ? [capCodePoints(clean, Math.min(pieceLimit, 1_000))]
        : splitOversizedBlock(clean, pieceLimit);

    for (const piece of pieces) {
      if (blocks.length >= maxParagraphs || chars + piece.length > maxChars) {
        truncated = true;
        return false;
      }
      blocks.push({
        text: piece,
        ...(headingLevel !== undefined ? { headingLevel } : {}),
      });
      chars += piece.length;
    }
    return true;
  };

  const flush = (): void => {
    const text = buffer;
    buffer = '';
    if (!text) return;
    if (!push(text)) stop = true;
  };

  const append = (value: string): void => {
    if (!value) return;
    let offset = 0;
    // A hostile chapter can be one multi-megabyte text node; keep the inline
    // buffer bounded instead of copying the whole node before flushing.
    while (offset < value.length && !stop) {
      const room = Math.max(1, MAX_BUFFER_CHARS - buffer.length);
      const take = Math.min(room, value.length - offset);
      buffer += value.slice(offset, offset + take);
      offset += take;
      scanned += take;
      if (buffer.length >= MAX_BUFFER_CHARS) flush();
      if (scanned >= maxChars * 3) {
        // Enough evidence was seen; the hard cap already stops the output.
        truncated = true;
        stop = true;
      }
    }
  };

  const stack: Array<{ node?: Node; exit?: boolean }> = [{ node: root }];

  while (stack.length > 0 && !stop) {
    if (nodes >= maxDomNodes || blocks.length >= maxRawBlocks) {
      truncated = true;
      break;
    }

    const frame = stack.pop();
    if (!frame) break;

    if (frame.exit) {
      flush();
      if (stop) break;
      continue;
    }

    const node = frame.node;
    if (!node) continue;

    if (node.nodeType === 3) {
      append(node.nodeValue ?? '');
      if (stop) break;
      continue;
    }
    if (node.nodeType !== 1) continue;

    nodes += 1;
    const element = node as Element;
    const tag = (element.localName ?? element.tagName ?? '').toLowerCase();
    if (IGNORED_TAGS.has(tag)) continue;

    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      flush();
      if (stop) break;
      const level = Number.parseInt(heading[1] ?? '', 10);
      const text = inlineText(element, Math.min(pieceLimit, 1_000));
      if (text && Number.isFinite(level)) {
        if (!push(text, level)) stop = true;
      }
      continue;
    }

    if (tag === 'br') {
      append(' ');
      continue;
    }

    const block = BLOCK_TAGS.has(tag);
    if (block) {
      flush();
      if (stop) break;
      stack.push({ exit: true });
    }

    const children = element.childNodes;
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child) stack.push({ node: child });
    }
  }

  flush();
  return { blocks, truncated };
}

function resolveSpineIndex(
  href: string,
  sections: readonly SpineRef[],
): number | null {
  const wanted = normalizeHref(href);
  if (!wanted) return null;
  const wantedBase = wanted.split('/').pop() ?? wanted;

  for (const section of sections) {
    const actual = normalizeHref(section.href);
    if (actual === wanted || (actual.split('/').pop() ?? actual) === wantedBase) {
      return section.index;
    }
  }
  return null;
}

function navLabels(
  nav: readonly EpubNavItem[],
  sections: readonly SpineRef[],
): Map<number, string> {
  const labels = new Map<number, string>();
  let entries: ReturnType<typeof flattenToc> = [];
  try {
    entries = flattenToc(nav, (href) => resolveSpineIndex(href, sections));
  } catch {
    entries = [];
  }

  for (const entry of entries) {
    if (typeof entry.spineIndex !== 'number') continue;
    if (labels.has(entry.spineIndex)) continue;
    const label = capCodePoints(
      normalizeBlockText(entry.label ?? ''),
      MAX_TRANSLATION_LABEL_CHARS,
    );
    if (label) labels.set(entry.spineIndex, label);
  }

  return labels;
}

export async function extractEpub(
  blob: Blob,
  options: ExtractOptions = {},
): Promise<ExtractionResult> {
  throwIfAborted(options.signal);

  const maxChapters = boundedInteger(
    options.maxChapters,
    MAX_TRANSLATION_CHAPTERS,
    1,
    MAX_TRANSLATION_CHAPTERS,
  );
  const maxChars = boundedInteger(
    options.maxChapterChars,
    TRANSLATION_CHAPTER_MAX_CHARS,
    1,
    TRANSLATION_CHAPTER_MAX_CHARS,
  );
  const maxParagraphs = boundedInteger(
    options.maxParagraphs,
    TRANSLATION_MAX_PARAGRAPHS_PER_CHAPTER,
    1,
    TRANSLATION_MAX_PARAGRAPHS_PER_CHAPTER,
  );

  let factory: Awaited<ReturnType<typeof loadEpubEngine>>;
  try {
    factory = await loadEpubEngine();
  } catch {
    throw new TranslationExtractionError(
      'engine',
      'The EPUB engine could not be loaded. Reload the page and try again.',
    );
  }

  const epub = factory({ replacements: 'none' }) as unknown as ExtractionEpubBook;

  try {
    const buffer = await blob.arrayBuffer();
    throwIfAborted(options.signal);
    if (buffer.byteLength === 0) {
      throw new TranslationExtractionError('empty', 'This book file is empty.');
    }

    try {
      await withTimeout(
        epub.open(buffer),
        EPUB_OPEN_TIMEOUT_MS,
        'The EPUB took too long to open.',
      );
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) throw abortError();
      throw new TranslationExtractionError(
        'open',
        'This EPUB could not be opened for translation.',
      );
    }

    const length = Number.isFinite(epub.spine.length) ? (epub.spine.length as number) : 0;
    const sections: SpineRef[] = [];
    for (let index = 0; index < length; index += 1) {
      const section = epub.spine.get(index);
      if (!section) continue;
      sections.push({
        index,
        href: typeof section.href === 'string' ? section.href : '',
      });
    }

    if (sections.length === 0) {
      return emptyResult('epub');
    }

    let nav: EpubNavItem[] = [];
    try {
      const navigation = await withTimeout(
        epub.loaded.navigation,
        NAV_TIMEOUT_MS,
        'Navigation took too long to load.',
      );
      nav = Array.isArray(navigation?.toc) ? navigation.toc : [];
    } catch {
      // A book with no usable nav still has a spine; labels fall back to hrefs.
      nav = [];
    }

    const labels = navLabels(nav, sections);
    const chapters: ExtractedChapter[] = [];
    let skipped = 0;
    let truncatedCount = 0;
    let words = 0;

    for (const ref of sections) {
      if (chapters.length >= maxChapters) break;
      throwIfAborted(options.signal);

      const section = epub.spine.get(ref.index);
      if (!section) {
        skipped += 1;
        continue;
      }

      let loaded: Element | Document | string;
      try {
        loaded = await withTimeout(
          section.load(epub.load.bind(epub)),
          SECTION_TIMEOUT_MS,
          'This section took too long to load.',
        );
      } catch (error) {
        releaseSection(section);
        if (isAbortError(error) || options.signal?.aborted) throw abortError();
        skipped += 1;
        continue;
      }

      try {
        throwIfAborted(options.signal);
        const root = documentRoot(loaded, section);
        if (!root) {
          skipped += 1;
          continue;
        }

        const limited = blocksFromRoot(
          root,
          maxChars,
          maxParagraphs,
          MAX_DOM_NODES,
        );
        const paragraphs = assignParagraphIds(
          chapters.length,
          limited.blocks,
          maxParagraphs,
        );

        if (paragraphs.length === 0) {
          skipped += 1;
          continue;
        }

        const chapterWords = paragraphs.reduce(
          (total, paragraph) => total + sourceUnits(paragraph.text),
          0,
        );
        const hrefLabel = ref.href ? labelFromHref(ref.href) : '';
        const label =
          labels.get(ref.index) ||
          capCodePoints(
            normalizeBlockText(hrefLabel),
            MAX_TRANSLATION_LABEL_CHARS,
          ) ||
          `Section ${ref.index + 1}`;

        chapters.push({
          index: chapters.length,
          sourceHref: capCodePoints(ref.href, MAX_TRANSLATION_HREF_CHARS),
          label,
          paragraphs,
          words: chapterWords,
          truncated: limited.truncated,
        });
        words += chapterWords;
        if (limited.truncated) truncatedCount += 1;
      } finally {
        releaseSection(section);
      }
    }

    return {
      kind: 'epub',
      chapters,
      wordCount: words,
      skippedChapters: skipped,
      truncatedChapters: truncatedCount,
    };
  } finally {
    try {
      epub.destroy();
    } catch {
      // A half-open archive may fail to tear down; nothing to recover.
    }
  }
}

/* ------------------------------------------------------------------ */
/* PDF                                                                 */
/* ------------------------------------------------------------------ */

interface PdfItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
  positioned: boolean;
}

interface PdfLine {
  text: string;
  x: number;
  y: number;
  height: number;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readPdfItems(raw: unknown): PdfItem[] {
  if (!Array.isArray(raw)) return [];
  const items: PdfItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const str = typeof record.str === 'string' ? record.str : '';
    if (!str) continue;

    const transform = Array.isArray(record.transform) ? record.transform : null;
    const x = finiteNumber(transform?.[4]);
    const y = finiteNumber(transform?.[5]);
    const width = finiteNumber(record.width);
    const height = finiteNumber(record.height);
    const positioned = x !== null && y !== null;

    items.push({
      str,
      x: x ?? 0,
      y: y ?? 0,
      width: width !== null && width > 0 ? width : 0,
      height: height !== null && height > 0 ? height : 0,
      hasEOL: record.hasEOL === true,
      positioned,
    });
  }

  return items;
}

function median(values: readonly number[]): number {
  const list = values.filter((value) => Number.isFinite(value) && value > 0);
  if (list.length === 0) return 0;
  list.sort((left, right) => left - right);
  const middle = Math.floor(list.length / 2);
  return list.length % 2 === 1
    ? (list[middle] as number)
    : ((list[middle - 1] as number) + (list[middle] as number)) / 2;
}

function joinPdfLine(items: readonly PdfItem[]): string {
  const sorted = [...items].sort((left, right) => left.x - right.x);
  let text = '';

  for (const [index, item] of sorted.entries()) {
    if (!text) {
      text = item.str;
      continue;
    }

    const previous = sorted[index - 1];
    const previousHeight = previous?.height || item.height || 10;
    const gap = previous ? item.x - (previous.x + previous.width) : 0;
    const punctuation = /[,.;:!?…]$/.test(text);
    const nextPunctuation = /^[,.;:!?…)\]}"'”’»]/.test(item.str);
    const hasSpace = /\s$/.test(text) || /^\s/.test(item.str);
    const needsSpace =
      !hasSpace &&
      !nextPunctuation &&
      (punctuation || gap > Math.max(0.5, previousHeight * 0.12));

    text += needsSpace ? ` ${item.str}` : item.str;
  }

  return normalizeBlockText(text);
}

function fallbackLines(items: readonly PdfItem[]): PdfLine[] {
  const text = items
    .map((item) => `${item.str}${item.hasEOL ? '\n' : ' '}`)
    .join('');
  return text
    .split('\n')
    .map((line) => normalizeBlockText(line))
    .filter(Boolean)
    .map((line, index) => ({
      text: line,
      x: 0,
      y: -index,
      height: 1,
    }));
}

/** Group positioned text items into reading-order lines. */
function pdfLines(items: readonly PdfItem[]): PdfLine[] {
  const positioned = items.filter((item) => item.positioned);
  // A partially positioned page is unusual; item order keeps every word
  // instead of dropping the items pdf.js did not give a transform for.
  if (positioned.length === 0 || positioned.length !== items.length) {
    return fallbackLines(items);
  }

  const lineHeight = median(positioned.map((item) => item.height)) || 12;
  const tolerance = Math.max(1, lineHeight * 0.45);

  const sorted = [...positioned].sort(
    (left, right) => right.y - left.y || left.x - right.x,
  );

  const groups: Array<{ y: number; height: number; items: PdfItem[] }> = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (!last || Math.abs(last.y - item.y) > tolerance) {
      groups.push({ y: item.y, height: item.height, items: [item] });
    } else {
      last.items.push(item);
      if (item.height > 0) last.height = Math.max(last.height, item.height);
    }
  }

  return groups
    .map((group) => ({
      text: joinPdfLine(group.items),
      x: Math.min(
        ...group.items.map((item) => (Number.isFinite(item.x) ? item.x : 0)),
      ),
      y: group.y,
      height: group.height || lineHeight,
    }))
    .filter((line) => line.text);
}

function joinPdfText(block: string, next: string): string {
  if (!block) return next;
  if (!next) return block;
  // De-hyphenate a line break only when the next line starts like a word.
  if (block.endsWith('-') && /^[\p{Ll}]/u.test(next)) {
    return `${block.slice(0, -1)}${next}`;
  }
  return `${block} ${next}`;
}

/** Turn page lines into paragraph-shaped raw blocks. */
function pdfRawBlocks(lines: readonly PdfLine[]): ParagraphBlock[] {
  if (lines.length === 0) return [];

  const lineHeight = median(lines.map((line) => line.height)) || 12;
  const positioned = lines.filter((line) => Number.isFinite(line.y));
  const baseline =
    positioned.length > 0
      ? Math.min(...positioned.map((line) => line.x))
      : null;

  const blocks: ParagraphBlock[] = [];
  let block = '';
  let previous: PdfLine | null = null;

  const flush = (): void => {
    const text = normalizeBlockText(block);
    if (text) blocks.push({ text });
    block = '';
  };

  for (const line of lines) {
    if (!block) {
      block = line.text;
      previous = line;
      continue;
    }

    const gap =
      previous && Number.isFinite(previous.y) && Number.isFinite(line.y)
        ? previous.y - line.y
        : Number.NaN;
    const indented =
      baseline !== null &&
      Number.isFinite(line.x) &&
      line.x - baseline > lineHeight * 1.2;
    const previousEnds = previous
      ? /[.!?…。！？:;]["'”’»)\]]*$/.test(previous.text)
      : false;
    const tooLong = block.length + line.text.length > TRANSLATION_PARAGRAPH_MAX_CHARS;

    const newParagraph =
      (Number.isFinite(gap) && gap > lineHeight * 1.6) ||
      (indented && previousEnds) ||
      tooLong;

    if (newParagraph) {
      flush();
      block = line.text;
    } else {
      block = joinPdfText(block, line.text);
    }
    previous = line;
  }

  flush();
  return blocks;
}

/* ------------------------------------------------------------------ */
/* Shared chapter shaping                                              */
/* ------------------------------------------------------------------ */

interface LimitedBlocks {
  blocks: ParagraphBlock[];
  truncated: boolean;
}

/** Apply the chapter char/paragraph caps and split oversized blocks. */
function limitChapterBlocks(
  raw: readonly ParagraphBlock[],
  maxChars: number,
  maxParagraphs: number,
): LimitedBlocks {
  const pieceLimit = Math.max(1, Math.min(TRANSLATION_PARAGRAPH_MAX_CHARS, maxChars));
  const blocks: ParagraphBlock[] = [];
  let chars = 0;
  let truncated = false;

  outer: for (const entry of raw) {
    const text = normalizeBlockText(entry.text);
    if (!text) continue;

    const pieces =
      entry.headingLevel !== undefined
        ? [capCodePoints(text, Math.min(pieceLimit, 1_000))]
        : splitOversizedBlock(text, pieceLimit);

    for (const piece of pieces) {
      if (blocks.length >= maxParagraphs || chars + piece.length > maxChars) {
        truncated = true;
        break outer;
      }
      blocks.push({
        text: piece,
        ...(entry.headingLevel !== undefined
          ? { headingLevel: entry.headingLevel }
          : {}),
      });
      chars += piece.length;
    }
  }

  return { blocks, truncated };
}

export async function extractPdf(
  blob: Blob,
  options: ExtractOptions = {},
): Promise<ExtractionResult> {
  throwIfAborted(options.signal);

  const maxChapters = boundedInteger(
    options.maxChapters,
    MAX_TRANSLATION_CHAPTERS,
    1,
    MAX_TRANSLATION_CHAPTERS,
  );
  const maxChars = boundedInteger(
    options.maxChapterChars,
    TRANSLATION_CHAPTER_MAX_CHARS,
    1,
    TRANSLATION_CHAPTER_MAX_CHARS,
  );
  const maxParagraphs = boundedInteger(
    options.maxParagraphs,
    TRANSLATION_MAX_PARAGRAPHS_PER_CHAPTER,
    1,
    TRANSLATION_MAX_PARAGRAPHS_PER_CHAPTER,
  );

  let pdfModule: typeof import('../pdf/document');
  try {
    pdfModule = await import('../pdf/document');
  } catch {
    throw new TranslationExtractionError(
      'engine',
      'The PDF engine could not be loaded. Reload the page and try again.',
    );
  }

  const buffer = await blob.arrayBuffer();
  throwIfAborted(options.signal);
  if (buffer.byteLength === 0) {
    throw new TranslationExtractionError('empty', 'This book file is empty.');
  }

  let handle: import('../pdf/document').PdfLoadHandle | undefined;
  try {
    const opened = await pdfModule.beginPdfDocument(new Uint8Array(buffer));
    handle = opened;
    const doc = await withTimeout(
      pdfModule.awaitPdfDocument(opened),
      30_000,
      'The PDF took too long to open.',
    );

    const pageCount = Math.min(doc.numPages, maxChapters);
    const chapters: ExtractedChapter[] = [];
    let skipped = 0;
    let truncatedCount = 0;
    let words = 0;

    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
      throwIfAborted(options.signal);

      let items: PdfItem[] = [];
      let page: Awaited<ReturnType<typeof doc.getPage>> | undefined;
      try {
        page = await doc.getPage(pageNumber);
        const content = await withTimeout(
          page.getTextContent(),
          PDF_PAGE_TIMEOUT_MS,
          'This page took too long to read.',
        );
        items = readPdfItems(
          (content as unknown as { items?: unknown }).items,
        );
      } catch (error) {
        if (isAbortError(error) || options.signal?.aborted) throw abortError();
        skipped += 1;
        continue;
      } finally {
        try {
          page?.cleanup();
        } catch {
          // A page already released by pdf.js needs no cleanup.
        }
      }

      if (items.length === 0) {
        skipped += 1;
        continue;
      }

      const raw = pdfRawBlocks(pdfLines(items));
      const limited = limitChapterBlocks(raw, maxChars, maxParagraphs);
      const paragraphs = assignParagraphIds(
        chapters.length,
        limited.blocks,
        maxParagraphs,
      );

      if (paragraphs.length === 0) {
        skipped += 1;
        continue;
      }

      const chapterWords = paragraphs.reduce(
        (total, paragraph) => total + sourceUnits(paragraph.text),
        0,
      );

      chapters.push({
        index: chapters.length,
        sourceHref: `page:${pageNumber}`,
        label: `Page ${pageNumber}`,
        paragraphs,
        words: chapterWords,
        truncated: limited.truncated,
      });
      words += chapterWords;
      if (limited.truncated) truncatedCount += 1;
    }

    return {
      kind: 'pdf',
      chapters,
      wordCount: words,
      skippedChapters: skipped,
      truncatedChapters: truncatedCount,
    };
  } catch (error) {
    if (error instanceof TranslationExtractionError) throw error;
    if (isAbortError(error) || options.signal?.aborted) throw abortError();
    throw new TranslationExtractionError(
      'open',
      'This PDF could not be opened for translation.',
    );
  } finally {
    try {
      await handle?.task.destroy();
    } catch {
      // Already destroyed, or the worker never started.
    }
  }
}
