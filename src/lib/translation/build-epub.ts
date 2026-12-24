/**
 * Derived translated EPUB builder.
 *
 * One job produces one private EPUB 3 archive: `mimetype` first and STORED,
 * container, OPF, EPUB 3 nav, an EPUB 2 NCX fallback, a small stylesheet, one
 * XHTML document per translated chapter and a closing colophon that repeats
 * the "machine translation · private copy" boundary.
 *
 * What is deliberately preserved from the source: the author, the chapter
 * labels and order, and one paragraph break per aligned pair. What is
 * deliberately not copied in v1: images, fonts, page layout and any other
 * asset from the source archive. PDF sources therefore read as text pages.
 *
 * The output is deterministic: every entry uses the same fixed ZIP date and
 * the OPF's `dcterms:modified` is fixed, so rebuilding an unchanged job
 * produces the same bytes and the same `BookRecord.hash`. That is what lets a
 * later re-run recognise "same translation" instead of silently adding a
 * duplicate.
 *
 * Nothing here touches IndexedDB, the network or the AI runtime. The storage
 * side lives in `storage/library.ts`; the studio UI lives in Phase 5.
 *
 * No browser API at module scope.
 */

import type { BookRecord } from '../contracts';
import { MAX_EPUB_BYTES } from '../markdown/core/limits';
import {
  assertWellFormedXml,
  createEpubArchive,
  escapeXml,
  type EpubDocument,
} from '../markdown/core/epub';
import type { TranslationChapter, TranslationJob, TranslationPair } from './types';

/** The same 64 MiB ceiling every generated archive in the app uses. */
export const MAX_TRANSLATED_EPUB_BYTES = MAX_EPUB_BYTES;

/**
 * Guard against building an archive that cannot possibly fit after ZIP.
 * The zip guard allows at most 256 MiB of inflated entries; refusing earlier
 * keeps a pathological job from allocating a gigabyte of strings first.
 */
export const MAX_TRANSLATED_EPUB_SOURCE_BYTES = MAX_TRANSLATED_EPUB_BYTES * 4;

const MODIFIED_AT = '1970-01-01T00:00:00Z';
const DEFAULT_LANGUAGE = 'und';
const DEFAULT_TITLE = 'Untitled';
const MAX_TITLE_CHARS = 200;
const MAX_AUTHOR_CHARS = 200;
const MAX_LABEL_CHARS = 300;
const MAX_LANGUAGE_CHARS = 35;

/** What the builder needs from the source book; a full `BookRecord` fits. */
export type TranslatedEpubSource = Pick<BookRecord, 'title' | 'author'>;

/**
 * What the builder needs from a finished job. The source book id is not used
 * inside the archive; provenance belongs to the stored `BookRecord`.
 */
export type TranslatedEpubJob = Pick<TranslationJob, 'id' | 'sourceLang' | 'targetLang'>;

/** One translated chapter, in the shape `loadChapters()` returns. */
export type TranslatedEpubChapter = Pick<TranslationChapter, 'index' | 'label'> & {
  pairs: readonly Pick<TranslationPair, 'original' | 'translation'>[];
};

export interface BuildTranslatedEpubOptions {
  source: TranslatedEpubSource;
  job: TranslatedEpubJob;
  chapters: readonly TranslatedEpubChapter[];
  /** Used when the source has no usable title; the studio passes localized copy. */
  fallbackTitle?: string;
  signal?: AbortSignal;
}

export interface BuiltTranslatedEpub {
  blob: Blob;
  /** `[<LANG>] <source title>` (or the localized fallback). */
  title: string;
  /** The source author, unchanged; '' when the source carries none. */
  author: string;
  /** Target language tag written into the OPF. */
  language: string;
  chapterCount: number;
}

export type TranslatedEpubErrorCode = 'empty' | 'too-large' | 'package-failed' | 'aborted';

const ERROR_MESSAGES: Record<TranslatedEpubErrorCode, string> = {
  empty: 'There are no translated chapters to build a book from.',
  'too-large': 'The translated book is too large to store in this browser.',
  'package-failed': 'The translated book could not be packaged as an EPUB.',
  aborted: 'The translated book was not built.',
};

export class TranslatedEpubError extends Error {
  readonly code: TranslatedEpubErrorCode;
  /** Developer detail for the console; never rendered as the reader's message. */
  readonly detail?: string;

  constructor(code: TranslatedEpubErrorCode, detail?: string) {
    super(ERROR_MESSAGES[code]);
    this.name = 'TranslatedEpubError';
    this.code = code;
    this.detail = detail;
    Object.setPrototypeOf(this, TranslatedEpubError.prototype);
  }
}

/** Cross-chunk-safe narrowing, matching the Markdown editor's error shape. */
export function isTranslatedEpubError(value: unknown): value is TranslatedEpubError {
  if (value instanceof TranslatedEpubError) return true;
  if (value === null || typeof value !== 'object') return false;
  const candidate = value as { name?: unknown; code?: unknown };
  return candidate.name === 'TranslatedEpubError' && typeof candidate.code === 'string';
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The translated book build was aborted.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
}

/** Collapse whitespace and cap by code point; stored/display metadata only. */
function cleanText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length <= limit ? text : Array.from(text).slice(0, limit).join('');
}

function languageTag(value: unknown): string {
  return cleanText(value, MAX_LANGUAGE_CHARS) || DEFAULT_LANGUAGE;
}

/**
 * The shelf-facing title: `[ES] Cien años de soledad`.
 *
 * A language tag is uppercased because it is a label, not prose; `pt-BR`
 * becomes `[PT-BR]`. The source title is kept verbatim otherwise.
 */
export function translatedEpubTitle(targetLang: string, sourceTitle: string): string {
  const language = (cleanText(targetLang, MAX_LANGUAGE_CHARS) || DEFAULT_LANGUAGE).toUpperCase();
  const title = cleanText(sourceTitle, MAX_TITLE_CHARS) || DEFAULT_TITLE;
  return `[${language}] ${title}`;
}

function chapterLabelOf(label: unknown, position: number): string {
  return cleanText(label, MAX_LABEL_CHARS) || `Chapter ${position}`;
}

/**
 * One paragraph's text as XHTML. Newlines inside a translated paragraph stay
 * visible as `<br />`; the pair boundary itself supplies the paragraph break.
 */
function paragraphXhtml(text: string): string {
  return escapeXml(text).replace(/\r\n|\r|\n/g, '<br />');
}

function paragraphForPair(
  pair: Pick<TranslationPair, 'original' | 'translation'>,
  sourceLang: string,
): string | null {
  const translation = typeof pair.translation === 'string' ? pair.translation.trim() : '';
  if (translation) return `<p>${paragraphXhtml(translation)}</p>`;

  // A done job should never hit this branch. If it does, keeping the source
  // paragraph is better than dropping a paragraph and breaking the alignment;
  // `lang` tells a screen reader and a hyphenator what language it is.
  const original = typeof pair.original === 'string' ? pair.original.trim() : '';
  if (!original) return null;
  return `<p class="source-fallback" lang="${escapeXml(sourceLang)}">${paragraphXhtml(original)}</p>`;
}

function xhtmlDocument(options: {
  title: string;
  language: string;
  body: string;
}): string {
  const { title, language, body } = options;
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(language)}" lang="${escapeXml(language)}">
<head>
<meta charset="utf-8" />
<title>${escapeXml(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css" />
</head>
<body>
${body}
</body>
</html>
`;
}

function containerDocument(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml" />
</rootfiles>
</container>
`;
}

interface ChapterDocument {
  id: string;
  label: string;
  xhtml: string;
}

function navDocument(chapters: ChapterDocument[], language: string): string {
  const items = chapters
    .map((chapter) => `<li><a href="${chapter.id}.xhtml">${escapeXml(chapter.label)}</a></li>`)
    .join('\n');
  const note = `<li><a href="notes.xhtml">About this translation</a></li>`;

  return xhtmlDocument({
    title: 'Contents',
    language,
    body: `<nav epub:type="toc" id="toc">
<h1>Contents</h1>
<ol>
${items}
${note}
</ol>
</nav>`,
  });
}

function ncxDocument(input: {
  title: string;
  identifier: string;
  language: string;
  chapters: ChapterDocument[];
}): string {
  const { title, identifier, language, chapters } = input;
  const navPoints = chapters
    .map(
      (chapter, index) =>
        `<navPoint id="navPoint-${index + 1}" playOrder="${index + 1}">` +
        `<navLabel><text>${escapeXml(chapter.label)}</text></navLabel>` +
        `<content src="${chapter.id}.xhtml" />` +
        `</navPoint>`,
    )
    .join('\n');
  const notePoint = `<navPoint id="navPoint-${chapters.length + 1}" playOrder="${
    chapters.length + 1
  }"><navLabel><text>About this translation</text></navLabel><content src="notes.xhtml" /></navPoint>`;

  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${escapeXml(language)}">
<head>
<meta name="dtb:uid" content="${escapeXml(identifier)}" />
<meta name="dtb:depth" content="1" />
<meta name="dtb:totalPageCount" content="0" />
<meta name="dtb:maxPageNumber" content="0" />
</head>
<docTitle><text>${escapeXml(title)}</text></docTitle>
<navMap>
${navPoints}
${notePoint}
</navMap>
</ncx>
`;
}

function opfDocument(input: {
  title: string;
  author: string;
  language: string;
  identifier: string;
  chapters: ChapterDocument[];
  description: string;
}): string {
  const { title, author, language, identifier, chapters, description } = input;
  const creator = author ? `<dc:creator>${escapeXml(author)}</dc:creator>\n` : '';
  const chapterItems = chapters
    .map(
      (chapter) =>
        `<item id="${chapter.id}" href="${chapter.id}.xhtml" media-type="application/xhtml+xml" />`,
    )
    .join('\n');
  const spineItems = chapters
    .map((chapter) => `<itemref idref="${chapter.id}" />`)
    .join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${escapeXml(language)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="pub-id">${escapeXml(identifier)}</dc:identifier>
<dc:title>${escapeXml(title)}</dc:title>
${creator}<dc:language>${escapeXml(language)}</dc:language>
<dc:description>${escapeXml(description)}</dc:description>
<meta property="dcterms:modified">${MODIFIED_AT}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />
<item id="style" href="style.css" media-type="text/css" />
<item id="notes" href="notes.xhtml" media-type="application/xhtml+xml" />
${chapterItems}
</manifest>
<spine toc="ncx">
${spineItems}
<itemref idref="notes" />
</spine>
</package>
`;
}

/**
 * A small reading stylesheet. Reader appearance still wins: the panel injects
 * its own font, size and line-height with `!important`, so no body typography
 * is set inline.
 */
const TRANSLATED_STYLESHEET = `/* Generated by fenix-reader for a private translated copy. */
body {
  margin: 0 auto;
  max-width: 46em;
  padding: 1.25em;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.6;
  text-align: left;
  hyphens: none;
}

h1.chapter-title {
  margin: 0 0 1.4em;
  font-size: 1.6em;
  line-height: 1.25;
  letter-spacing: -0.01em;
}

p {
  margin: 0 0 1em;
}

p.source-fallback {
  font-style: normal;
  opacity: 0.86;
}

.translation-note {
  margin: 0 0 1em;
  color: #5b6472;
  font-size: 0.92em;
}
`;

function notesDocument(input: {
  sourceTitle: string;
  sourceLang: string;
  targetLang: string;
  language: string;
}): string {
  const { sourceTitle, sourceLang, targetLang } = input;
  return xhtmlDocument({
    title: 'Machine translation · private copy',
    language: input.language,
    body: `<h1>Machine translation · private copy</h1>
<p class="translation-note">This edition was translated automatically from “${escapeXml(
      sourceTitle,
    )}” (${escapeXml(sourceLang)}) into ${escapeXml(targetLang)}.</p>
<p class="translation-note">It is a private copy for personal use only. Do not distribute this file.</p>
<p class="translation-note">Images, fonts and the original page layout are not included in this edition.</p>`,
  });
}

/* ------------------------------------------------------------------ */
/* Builder                                                             */
/* ------------------------------------------------------------------ */

/**
 * Build one deterministic EPUB 3 archive from a finished job's chapters.
 *
 * Chapters are sorted by their stored index (the reader's order), not by the
 * caller's array order. Every XML document is parsed in XML mode before JSZip
 * sees it, and the final archive is refused above 64 MiB.
 */
export async function buildTranslatedEpub(
  options: BuildTranslatedEpubOptions,
): Promise<BuiltTranslatedEpub> {
  throwIfAborted(options.signal);

  const source = options.source;
  const job = options.job;
  const targetLang = languageTag(job.targetLang);
  const sourceLang = languageTag(job.sourceLang);
  const author = cleanText(source.author, MAX_AUTHOR_CHARS);
  const sourceTitle =
    cleanText(source.title, MAX_TITLE_CHARS) ||
    cleanText(options.fallbackTitle, MAX_TITLE_CHARS) ||
    DEFAULT_TITLE;
  const title = translatedEpubTitle(targetLang, sourceTitle);

  const inputChapters: readonly TranslatedEpubChapter[] = Array.isArray(options.chapters)
    ? options.chapters
    : [];
  const ordered = [...inputChapters]
    .filter((chapter): chapter is TranslatedEpubChapter => Boolean(chapter))
    .sort((left, right) => {
      const leftIndex = Number.isFinite(left.index) ? left.index : 0;
      const rightIndex = Number.isFinite(right.index) ? right.index : 0;
      return leftIndex - rightIndex;
    });

  if (ordered.length === 0) {
    throw new TranslatedEpubError('empty', 'the job has no translated chapters');
  }

  const encoder = new TextEncoder();
  let sourceBytes = 0;
  let paragraphCount = 0;

  const chapterDocuments: ChapterDocument[] = [];

  for (const [position, chapter] of ordered.entries()) {
    throwIfAborted(options.signal);

    const label = chapterLabelOf(chapter.label, position + 1);
    const id = `chap-${String(position + 1).padStart(3, '0')}`;
    const paragraphs: string[] = [];

    for (const pair of Array.isArray(chapter.pairs) ? chapter.pairs : []) {
      if (!pair || typeof pair !== 'object') continue;
      const paragraph = paragraphForPair(pair, sourceLang);
      if (!paragraph) continue;
      paragraphs.push(paragraph);
    }

    paragraphCount += paragraphs.length;
    const body = `<h1 class="chapter-title">${escapeXml(label)}</h1>\n${paragraphs.join('\n')}`;
    const xhtml = xhtmlDocument({ title: label, language: targetLang, body });
    sourceBytes += encoder.encode(xhtml).byteLength;
    if (sourceBytes > MAX_TRANSLATED_EPUB_SOURCE_BYTES) {
      throw new TranslatedEpubError(
        'too-large',
        `generated XHTML passed ${MAX_TRANSLATED_EPUB_SOURCE_BYTES} bytes`,
      );
    }

    chapterDocuments.push({ id, label, xhtml });
  }

  // A book of headings with no body text is not a readable translation.
  if (paragraphCount === 0) {
    throw new TranslatedEpubError('empty', 'every translated chapter has no paragraphs');
  }

  throwIfAborted(options.signal);

  const identifier = `urn:fenix-reader:translation:${job.id || sourceTitle}`;
  const description =
    'machine translation · private copy. ' +
    `Translated from ${sourceLang} to ${targetLang}. ` +
    'Images and the original page layout are not preserved. Do not distribute.';

  const documents: EpubDocument[] = [
    { name: 'META-INF/container.xml', content: containerDocument() },
    {
      name: 'OEBPS/content.opf',
      content: opfDocument({
        title,
        author,
        language: targetLang,
        identifier,
        chapters: chapterDocuments,
        description,
      }),
    },
    { name: 'OEBPS/nav.xhtml', content: navDocument(chapterDocuments, targetLang) },
    {
      name: 'OEBPS/toc.ncx',
      content: ncxDocument({
        title,
        identifier,
        language: targetLang,
        chapters: chapterDocuments,
      }),
    },
    { name: 'OEBPS/style.css', content: TRANSLATED_STYLESHEET },
    {
      name: 'OEBPS/notes.xhtml',
      content: notesDocument({
        sourceTitle,
        sourceLang,
        targetLang,
        language: targetLang,
      }),
    },
    ...chapterDocuments.map((chapter) => ({
      name: `OEBPS/${chapter.id}.xhtml`,
      content: chapter.xhtml,
    })),
  ];

  // Same gate as every other generated archive: no malformed XML reaches JSZip.
  for (const document of documents) {
    if (typeof document.content !== 'string') continue;
    if (
      !document.name.endsWith('.xhtml') &&
      !document.name.endsWith('.opf') &&
      !document.name.endsWith('.ncx') &&
      !document.name.endsWith('.xml')
    ) {
      continue;
    }
    try {
      assertWellFormedXml(document.content, document.name);
    } catch (error) {
      throw new TranslatedEpubError(
        'package-failed',
        error instanceof Error ? error.message : 'invalid XML',
      );
    }
  }

  throwIfAborted(options.signal);

  let blob: Blob;
  try {
    blob = await createEpubArchive(documents, options.signal);
  } catch (error) {
    if (options.signal?.aborted) throw abortReason(options.signal);
    throw new TranslatedEpubError(
      'package-failed',
      error instanceof Error ? error.message : 'archive failed',
    );
  }

  if (blob.size > MAX_TRANSLATED_EPUB_BYTES) {
    throw new TranslatedEpubError(
      'too-large',
      `${blob.size} bytes (limit ${MAX_TRANSLATED_EPUB_BYTES})`,
    );
  }

  throwIfAborted(options.signal);

  return {
    blob,
    title,
    author,
    language: targetLang,
    chapterCount: chapterDocuments.length,
  };
}
