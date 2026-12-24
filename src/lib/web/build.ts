/**
 * Web article → comfortable EPUB 3.
 *
 * The builder never sees page HTML. It receives the strict document shape the
 * AI cleanup produces (or the heuristic shape derived from `ExtractedArticle`)
 * and writes escaped XHTML, a nav, a small stylesheet, validated raster images
 * and `source.md` for provenance.
 *
 * The archive is handed to the ordinary `ingestFile` path, so a web book gets
 * the same id, digest shape, zip guard, duplicate-title decision and word
 * stats as every other import. Only `sourceFormat: 'web'` plus the source URL
 * and fetch timestamp distinguish it afterwards.
 */
import type { ConflictDecision, ImportConflict, ImportResult } from '../epub/ingest';
import { ingestFile } from '../epub/ingest';
import { renderCover } from '../cover/render';
import { renderGeneratedCover } from '../cover/sources/generated';
import {
  assertWellFormedXml,
  createEpubArchive,
  escapeXml,
  type EpubDocument,
} from '../markdown/core/epub';
import { MAX_EPUB_BYTES, MAX_MARKDOWN_BYTES } from '../markdown/core/limits';
import { saveBookStats, saveWebBookProvenance } from '../storage/library';
import {
  fetchWebImage,
  prepareWebImages,
  WEB_IMAGE_MAX_BYTES,
  WEB_IMAGE_MAX_COUNT,
  WEB_IMAGE_MAX_TOTAL_BYTES,
  type FailedWebImage,
  type PreparedWebImage,
  type WebImageCandidate,
  type WebImageFetcher,
  type WebImageWarning,
} from './images';
import { cleanText, countWords } from './sanitize';
import type { BlockNode, ExtractedArticle, InlineNode } from './types';

/* ------------------------------------------------------------------ */
/* Public document contract                                            */
/* ------------------------------------------------------------------ */

export type WebBuildMode = 'text' | 'rich';

export interface WebDocumentImage {
  ref: string;
  alt: string;
  caption?: string;
}

export interface WebParagraph {
  text: string;
  /** References one entry in `WebDocument.images`. */
  imageRef?: string;
}

export interface WebSection {
  heading?: string;
  paragraphs: WebParagraph[];
}

/**
 * The strict, HTML-free document the builder consumes. It deliberately
 * matches the Phase 3 cleanup output: title, optional author, sections of
 * paragraphs, and image metadata keyed by the extractor's stable refs.
 */
export interface WebDocument {
  title: string;
  author?: string;
  language?: string | null;
  sections: WebSection[];
  images?: WebDocumentImage[];
}

export interface WebEpubImage {
  ref: string;
  blob: Blob;
}

export interface BuildWebEpubOptions {
  document: WebDocument;
  /** Defaults to Text: no image entries and no image placeholders. */
  mode?: WebBuildMode;
  images?: readonly WebEpubImage[];
  /** Refs whose download/validation failed; rendered as placeholders. */
  failedImageRefs?: readonly string[];
  /** Validated 2:3 cover; embedded as the EPUB cover image. */
  cover?: Blob;
  sourceUrl?: string;
  fetchedAt?: number;
  signal?: AbortSignal;
}

export type WebBuildWarning =
  | 'empty-document'
  | 'image-missing'
  | 'image-unsupported'
  | 'cover-unsupported';

export interface BuiltWebEpub {
  blob: Blob;
  title: string;
  author: string;
  language: string;
  sectionCount: number;
  imageCount: number;
  warnings: WebBuildWarning[];
}

export type WebBuildErrorCode =
  | 'too-large'
  | 'too-many-images'
  | 'images-too-large'
  | 'package-failed'
  | 'aborted';

export class WebBuildError extends Error {
  readonly code: WebBuildErrorCode;

  constructor(code: WebBuildErrorCode, detail?: string) {
    super(detail ?? code);
    this.name = 'WebBuildError';
    this.code = code;
  }
}

export const MAX_WEB_EPUB_BYTES = MAX_EPUB_BYTES;
export const MAX_WEB_SOURCE_BYTES = MAX_MARKDOWN_BYTES;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const MODIFIED_AT = '1970-01-01T00:00:00Z';
const DEFAULT_LANGUAGE = 'en';
const MAX_TITLE_CHARS = 200;
const MAX_AUTHOR_CHARS = 200;
const MAX_HEADING_CHARS = 200;
const MAX_NAV_LABEL_CHARS = 200;

function pad3(value: number): string {
  return String(value).padStart(3, '0');
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The web import was aborted.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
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

interface WebChapter {
  id: string;
  label: string;
  body: string;
}

interface WebImageEntry {
  id: string;
  href: string;
  mediaType: string;
  bytes: Uint8Array;
}

function navDocument(chapters: WebChapter[], language: string): string {
  const items = chapters
    .map((chapter) => `<li><a href="${chapter.id}.xhtml">${escapeXml(chapter.label)}</a></li>`)
    .join('\n');

  return xhtmlDocument({
    title: 'Contents',
    language,
    body: `<nav epub:type="toc" id="toc">
<h1>Contents</h1>
<ol>
${items}
</ol>
</nav>`,
  });
}

function ncxDocument(input: {
  title: string;
  identifier: string;
  language: string;
  chapters: WebChapter[];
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
</navMap>
</ncx>
`;
}

function opfDocument(input: {
  title: string;
  author: string;
  language: string;
  identifier: string;
  chapters: WebChapter[];
  images: WebImageEntry[];
  cover?: WebImageEntry;
  sourceUrl?: string;
}): string {
  const { title, author, language, identifier, chapters, images, cover, sourceUrl } = input;
  const creator = author ? `<dc:creator>${escapeXml(author)}</dc:creator>\n` : '';
  const source = sourceUrl ? `<dc:source>${escapeXml(sourceUrl)}</dc:source>\n` : '';

  const chapterItems = chapters
    .map(
      (chapter) =>
        `<item id="${chapter.id}" href="${chapter.id}.xhtml" media-type="application/xhtml+xml" />`,
    )
    .join('\n');
  const imageItems = images
    .map(
      (image) =>
        `<item id="${image.id}" href="${image.href}" media-type="${image.mediaType}" />`,
    )
    .join('\n');
  const coverItem = cover
    ? `<item id="${cover.id}" href="${cover.href}" media-type="${cover.mediaType}" properties="cover-image" />`
    : '';
  const spineItems = chapters
    .map((chapter) => `<itemref idref="${chapter.id}" />`)
    .join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id" xml:lang="${escapeXml(language)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="pub-id">${escapeXml(identifier)}</dc:identifier>
<dc:title>${escapeXml(title)}</dc:title>
${creator}<dc:language>${escapeXml(language)}</dc:language>
${source}<meta property="dcterms:modified">${MODIFIED_AT}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />
<item id="style" href="style.css" media-type="text/css" />
<item id="source" href="../source.md" media-type="text/markdown" />
${chapterItems}
${imageItems}
${coverItem}
</manifest>
<spine toc="ncx">
${spineItems}
</spine>
</package>
`;
}

/**
 * Small reading stylesheet. Body typography stays in the reader's hands: the
 * appearance panel injects its own font, size and line-height with
 * `!important`, so nothing here may set those inline.
 */
const WEB_STYLESHEET = `/* Generated by fenix-reader for a web article. */
body {
  margin: 0 auto;
  max-width: 46em;
  padding: 1.25em;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.6;
  text-align: left;
  hyphens: none;
}

.web-header {
  margin: 0 0 2.25em;
  padding-bottom: 1.25em;
  border-bottom: 1px solid rgba(128, 128, 128, 0.35);
}

.web-title {
  margin: 0;
  font-size: 1.9em;
  line-height: 1.18;
  letter-spacing: -0.01em;
}

.web-byline {
  margin: 0.65em 0 0;
  font-size: 0.85em;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #5b6472;
}

h2 {
  margin: 1.8em 0 0.7em;
  font-size: 1.35em;
  line-height: 1.25;
}

p {
  margin: 0 0 1em;
}

figure {
  margin: 1.5em 0;
}

img {
  max-width: 100%;
  height: auto;
}

figcaption {
  margin-top: 0.5em;
  font-size: 0.85em;
  line-height: 1.45;
  color: #5b6472;
}

.web-image-missing {
  padding: 0.65em 0.85em;
  border-left: 3px solid rgba(128, 128, 128, 0.45);
  background: rgba(128, 128, 128, 0.08);
  font-style: italic;
  color: #5b6472;
}
`;

function chapterDocument(chapter: WebChapter, language: string): string {
  return xhtmlDocument({
    title: chapter.label,
    language,
    body: chapter.body,
  });
}

function sectionLabel(section: WebSection, index: number, title: string): string {
  const heading = cleanText(section.heading ?? '').slice(0, MAX_NAV_LABEL_CHARS);
  if (heading) return heading;
  return index === 0 ? title : `Section ${index + 1}`;
}

function xhtmlText(value: string): string {
  return escapeXml(value).replace(/\r\n|\r|\n/g, '<br />');
}

function imageExtension(blob: Blob): 'webp' | 'jpg' | null {
  const type = (blob.type || '').split(';')[0].trim().toLowerCase();
  if (type === 'image/webp') return 'webp';
  if (type === 'image/jpeg') return 'jpg';
  return null;
}

function coverExtension(blob: Blob): 'webp' | 'jpg' | 'png' | null {
  const type = (blob.type || '').split(';')[0].trim().toLowerCase();
  if (type === 'image/webp') return 'webp';
  if (type === 'image/jpeg') return 'jpg';
  if (type === 'image/png') return 'png';
  return null;
}

function sectionBody(input: {
  title: string;
  author: string;
  section: WebSection;
  index: number;
  mode: WebBuildMode;
  imageMeta: Map<string, WebDocumentImage>;
  fileByRef: Map<string, WebImageEntry>;
  failedRefs: Set<string>;
  warnings: Set<WebBuildWarning>;
}): string {
  const { title, author, section, index, mode, imageMeta, fileByRef, failedRefs, warnings } =
    input;
  const parts: string[] = [];

  if (index === 0) {
    const byline = author ? `<p class="web-byline">${escapeXml(author)}</p>` : '';
    parts.push(
      `<header class="web-header"><h1 class="web-title">${escapeXml(title)}</h1>${byline}</header>`,
    );
  }

  const heading = cleanText(section.heading ?? '').slice(0, MAX_HEADING_CHARS);
  if (heading && heading.toLowerCase() !== title.toLowerCase()) {
    parts.push(`<h2>${escapeXml(heading)}</h2>`);
  }

  for (const paragraph of section.paragraphs) {
    const text = paragraph.text ?? '';
    if (text.trim()) parts.push(`<p>${xhtmlText(text)}</p>`);
    if (!paragraph.imageRef || mode !== 'rich') continue;

    const ref = paragraph.imageRef;
    const meta = imageMeta.get(ref);
    const altText = cleanText(meta?.alt ?? '');
    const caption = cleanText(meta?.caption ?? '');
    const alt = altText || caption || 'Image';
    const file = fileByRef.get(ref);

    if (file) {
      const figcaption = caption ? `<figcaption>${escapeXml(caption)}</figcaption>` : '';
      parts.push(
        `<figure class="web-figure"><img src="${file.href}" alt="${escapeXml(alt)}" />${figcaption}</figure>`,
      );
      continue;
    }

    if (failedRefs.has(ref)) {
      const label = `Image unavailable${altText ? `: ${altText}` : ''}${
        caption ? ` — ${caption}` : ''
      }`;
      parts.push(`<p class="web-image-missing">${escapeXml(label)}</p>`);
    } else {
      // A ref over the 20-image cap was deliberately skipped, not failed.
      warnings.add('image-missing');
    }
  }

  return parts.join('\n');
}

function escapeMarkdownText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/([`*_\[\]<>])/g, '\\$1')
    .replace(/^(\s*)([#+\-!>])/gm, '$1\\$2');
}

function isoDate(value: number | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  try {
    return new Date(value).toISOString();
  } catch {
    return null;
  }
}

function buildSourceMarkdown(input: {
  title: string;
  author: string;
  sourceUrl?: string;
  fetchedAt?: number;
  sections: WebSection[];
  mode: WebBuildMode;
  imageMeta: Map<string, WebDocumentImage>;
  fileByRef: Map<string, WebImageEntry>;
  failedRefs: Set<string>;
}): string {
  const { title, author, sourceUrl, fetchedAt, sections, mode, imageMeta, fileByRef, failedRefs } =
    input;
  const lines: string[] = ['---', `title: ${JSON.stringify(title)}`];

  if (author) lines.push(`author: ${JSON.stringify(author)}`);
  if (sourceUrl) lines.push(`source: ${JSON.stringify(sourceUrl)}`);
  const fetched = isoDate(fetchedAt);
  if (fetched) lines.push(`fetched: ${JSON.stringify(fetched)}`);
  lines.push('---', '', `# ${escapeMarkdownText(title)}`, '');

  if (author) lines.push(`By ${escapeMarkdownText(author)}`, '');

  for (const section of sections) {
    const heading = cleanText(section.heading ?? '').slice(0, MAX_HEADING_CHARS);
    if (heading) lines.push(`## ${escapeMarkdownText(heading)}`, '');

    for (const paragraph of section.paragraphs) {
      const text = paragraph.text ?? '';
      if (text.trim()) lines.push(escapeMarkdownText(text), '');

      if (!paragraph.imageRef || mode !== 'rich') continue;
      const ref = paragraph.imageRef;
      const meta = imageMeta.get(ref);
      const alt = cleanText(meta?.alt || meta?.caption || '');
      const file = fileByRef.get(ref);

      if (file) {
        lines.push(`![${escapeMarkdownText(alt)}](OEBPS/${file.href})`, '');
      } else if (failedRefs.has(ref)) {
        lines.push(`*Image unavailable${alt ? `: ${escapeMarkdownText(alt)}` : ''}*`, '');
      }
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

function webIdentifier(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `urn:fenix-reader:web:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

async function readCover(
  cover: Blob | undefined,
  warnings: Set<WebBuildWarning>,
  signal: AbortSignal | undefined,
): Promise<WebImageEntry | undefined> {
  if (!cover) return undefined;
  if (cover.size === 0 || cover.size > WEB_IMAGE_MAX_BYTES) {
    warnings.add('cover-unsupported');
    return undefined;
  }

  const extension = coverExtension(cover);
  if (!extension) {
    warnings.add('cover-unsupported');
    return undefined;
  }

  throwIfAborted(signal);
  const bytes = new Uint8Array(await cover.arrayBuffer());
  throwIfAborted(signal);

  const mediaType =
    extension === 'webp' ? 'image/webp' : extension === 'png' ? 'image/png' : 'image/jpeg';

  return {
    id: 'cover-image',
    href: `images/cover.${extension}`,
    mediaType,
    bytes,
  };
}

/* ------------------------------------------------------------------ */
/* Builder                                                             */
/* ------------------------------------------------------------------ */

/**
 * Build one deterministic EPUB 3 archive. `mimetype` is written STORED by the
 * shared archive writer; every XML document is parsed in XML mode before it
 * reaches JSZip.
 */
export async function buildWebEpub(options: BuildWebEpubOptions): Promise<BuiltWebEpub> {
  throwIfAborted(options.signal);

  const document = options.document;
  const title = cleanText(document.title).slice(0, MAX_TITLE_CHARS) || 'Untitled';
  const author = cleanText(document.author ?? '').slice(0, MAX_AUTHOR_CHARS);
  const language = cleanText(document.language ?? '').slice(0, 35) || DEFAULT_LANGUAGE;
  const mode = options.mode ?? 'text';
  const warnings = new Set<WebBuildWarning>();
  const sections =
    document.sections && document.sections.length > 0
      ? document.sections
      : [{ paragraphs: [] } satisfies WebSection];

  const hasContent = sections.some(
    (section) =>
      cleanText(section.heading ?? '') ||
      section.paragraphs.some((paragraph) => paragraph.text?.trim() || paragraph.imageRef),
  );
  if (!hasContent) warnings.add('empty-document');

  const imageMeta = new Map<string, WebDocumentImage>();
  for (const image of Array.isArray(document.images) ? document.images : []) {
    if (!imageMeta.has(image.ref)) imageMeta.set(image.ref, image);
  }

  const referenced = new Set<string>();
  for (const section of sections) {
    for (const paragraph of section.paragraphs) {
      if (paragraph.imageRef) referenced.add(paragraph.imageRef);
    }
  }

  const failedRefs = new Set(options.failedImageRefs ?? []);
  const preparedByRef = new Map<string, WebEpubImage>();
  for (const image of options.images ?? []) {
    if (!preparedByRef.has(image.ref)) preparedByRef.set(image.ref, image);
  }

  const imageEntries: WebImageEntry[] = [];
  const fileByRef = new Map<string, WebImageEntry>();

  if (mode === 'rich') {
    let totalBytes = 0;
    let index = 0;

    for (const [ref, image] of preparedByRef) {
      if (!referenced.has(ref)) continue;
      if (image.blob.size === 0) {
        warnings.add('image-unsupported');
        continue;
      }
      if (image.blob.size > WEB_IMAGE_MAX_BYTES) {
        throw new WebBuildError('images-too-large');
      }

      const extension = imageExtension(image.blob);
      if (!extension) {
        warnings.add('image-unsupported');
        continue;
      }
      if (imageEntries.length >= WEB_IMAGE_MAX_COUNT) {
        throw new WebBuildError('too-many-images');
      }

      totalBytes += image.blob.size;
      if (totalBytes > WEB_IMAGE_MAX_TOTAL_BYTES) {
        throw new WebBuildError('images-too-large');
      }

      index += 1;
      const stem = `img-${pad3(index)}`;
      const entry: WebImageEntry = {
        id: stem,
        href: `images/${stem}.${extension}`,
        mediaType: extension === 'webp' ? 'image/webp' : 'image/jpeg',
        bytes: new Uint8Array(await image.blob.arrayBuffer()),
      };
      imageEntries.push(entry);
      fileByRef.set(ref, entry);
      throwIfAborted(options.signal);
    }
  }

  const cover = await readCover(options.cover, warnings, options.signal);
  throwIfAborted(options.signal);

  const chapters: WebChapter[] = sections.map((section, index) => {
    const id = `sec-${pad3(index + 1)}`;
    return {
      id,
      label: sectionLabel(section, index, title),
      body: sectionBody({
        title,
        author,
        section,
        index,
        mode,
        imageMeta,
        fileByRef,
        failedRefs,
        warnings,
      }),
    };
  });

  const identifier = webIdentifier(`${options.sourceUrl ?? ''}\u0000${title}\u0000${author}`);
  const sourceMarkdown = buildSourceMarkdown({
    title,
    author,
    sourceUrl: options.sourceUrl,
    fetchedAt: options.fetchedAt,
    sections,
    mode,
    imageMeta,
    fileByRef,
    failedRefs,
  });

  if (new TextEncoder().encode(sourceMarkdown).byteLength > MAX_WEB_SOURCE_BYTES) {
    throw new WebBuildError('too-large');
  }

  const documents: EpubDocument[] = [
    { name: 'META-INF/container.xml', content: containerDocument() },
    {
      name: 'OEBPS/content.opf',
      content: opfDocument({
        title,
        author,
        language,
        identifier,
        chapters,
        images: imageEntries,
        cover,
        sourceUrl: options.sourceUrl,
      }),
    },
    { name: 'OEBPS/nav.xhtml', content: navDocument(chapters, language) },
    {
      name: 'OEBPS/toc.ncx',
      content: ncxDocument({ title, identifier, language, chapters }),
    },
    { name: 'OEBPS/style.css', content: WEB_STYLESHEET },
    // Forward-compatible provenance. It is never in the spine, and web books
    // deliberately have no editor entry.
    { name: 'source.md', content: sourceMarkdown },
    ...chapters.map((chapter) => ({
      name: `OEBPS/${chapter.id}.xhtml`,
      content: chapterDocument(chapter, language),
    })),
    ...imageEntries.map((image) => ({
      name: `OEBPS/${image.href}`,
      content: image.bytes,
    })),
    ...(cover ? [{ name: `OEBPS/${cover.href}`, content: cover.bytes }] : []),
  ];

  for (const entry of documents) {
    if (typeof entry.content !== 'string') continue;
    if (
      entry.name.endsWith('.xhtml') ||
      entry.name.endsWith('.opf') ||
      entry.name.endsWith('.ncx') ||
      entry.name.endsWith('.xml')
    ) {
      try {
        assertWellFormedXml(entry.content, entry.name);
      } catch (error) {
        throw new WebBuildError(
          'package-failed',
          error instanceof Error ? error.message : 'invalid XML',
        );
      }
    }
  }

  throwIfAborted(options.signal);

  let blob: Blob;
  try {
    blob = await createEpubArchive(documents, options.signal);
  } catch (error) {
    if (options.signal?.aborted) throw abortReason(options.signal);
    throw new WebBuildError(
      'package-failed',
      error instanceof Error ? error.message : 'archive failed',
    );
  }

  if (blob.size > MAX_WEB_EPUB_BYTES) throw new WebBuildError('too-large');
  throwIfAborted(options.signal);

  return {
    blob,
    title,
    author,
    language,
    sectionCount: chapters.length,
    imageCount: imageEntries.length,
    warnings: [...warnings],
  };
}

/* ------------------------------------------------------------------ */
/* Heuristic document                                                   */
/* ------------------------------------------------------------------ */

function inlineText(nodes: readonly InlineNode[]): string {
  let text = '';
  for (const node of nodes) {
    switch (node.type) {
      case 'text':
      case 'code':
        text += node.text;
        break;
      case 'link':
        text += inlineText(node.children);
        break;
      case 'break':
        text += ' ';
        break;
    }
  }
  return cleanText(text);
}

/**
 * A readable document when no AI cleanup is available.
 *
 * H1/H2 headings start a section; deeper headings become paragraphs. Lists,
 * quotes and code are flattened to text because the comfortable document has
 * one paragraph shape; links keep their label, never their destination.
 */
export function webDocumentFromArticle(article: ExtractedArticle): WebDocument {
  const sections: WebSection[] = [];
  let current: WebSection | undefined;

  const ensure = (): WebSection => {
    if (current) return current;
    const section: WebSection = { paragraphs: [] };
    current = section;
    sections.push(section);
    return section;
  };

  for (const block of article.blocks as readonly BlockNode[]) {
    if (block.type === 'heading') {
      const text = inlineText(block.children);
      if (!text) continue;
      if (block.level <= 2) {
        current = { heading: text, paragraphs: [] };
        sections.push(current);
      } else {
        ensure().paragraphs.push({ text });
      }
      continue;
    }

    if (block.type === 'image') {
      if (block.ref) ensure().paragraphs.push({ text: '', imageRef: block.ref });
      continue;
    }

    if (block.type === 'list') {
      block.items.forEach((item, index) => {
        const text = inlineText(item);
        if (!text) return;
        ensure().paragraphs.push({
          text: block.ordered ? `${index + 1}. ${text}` : `• ${text}`,
        });
      });
      continue;
    }

    if (block.type === 'code') {
      const text = block.text.trim();
      if (text) ensure().paragraphs.push({ text });
      continue;
    }

    const text = inlineText(block.children);
    if (text) ensure().paragraphs.push({ text });
  }

  if (sections.length === 0) sections.push({ paragraphs: [] });

  return {
    title: cleanText(article.title) || 'Untitled',
    author: cleanText(article.byline ?? article.siteName ?? ''),
    language: article.lang ?? undefined,
    sections,
    images: article.images.map((image) => ({
      ref: image.ref,
      alt: cleanText(image.alt || image.title || ''),
      caption: image.title ? cleanText(image.title) : undefined,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Shelf import                                                        */
/* ------------------------------------------------------------------ */

export type WebImportPhase = 'images' | 'building' | 'saving';

export interface WebImportOptions {
  /** Phase 3 cleanup output. Omitted → the heuristic document above. */
  document?: WebDocument;
  /** Defaults to Text; Rich downloads and embeds the selected images. */
  mode?: WebBuildMode;
  /** Restrict Rich mode to these extractor refs. Defaults to the document. */
  imageRefs?: readonly string[];
  onConflict?: (conflict: ImportConflict) => Promise<ConflictDecision>;
  onPhase?: (phase: WebImportPhase) => void;
  onImageProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  fetchedAt?: number;
  /** Tests and previews: do not download or render a cover. */
  skipCover?: boolean;
  /** Tests: replace the guarded image proxy. */
  fetchImage?: WebImageFetcher;
}

export interface WebImportResult extends ImportResult {
  document: WebDocument;
  imageCount: number;
  imageWarnings: WebImageWarning[];
  /** Per-image failures, for a preview/progress panel that wants detail. */
  failedImages: FailedWebImage[];
  /** Non-fatal builder notes (unsupported cover, skipped refs, empty doc). */
  buildWarnings: WebBuildWarning[];
}

function resolveDocument(document: WebDocument, article: ExtractedArticle): WebDocument {
  const fallbackImages: WebDocumentImage[] = article.images.map((image) => ({
    ref: image.ref,
    alt: cleanText(image.alt || image.title || ''),
    caption: image.title ? cleanText(image.title) : undefined,
  }));

  return {
    title: cleanText(document.title) || cleanText(article.title) || 'Untitled',
    author:
      cleanText(document.author ?? '') ||
      cleanText(article.byline ?? article.siteName ?? ''),
    language: cleanText(document.language ?? '') || cleanText(article.lang ?? '') || DEFAULT_LANGUAGE,
    sections: Array.isArray(document.sections) ? document.sections : [],
    images: Array.isArray(document.images) ? document.images : fallbackImages,
  };
}

function imageCandidates(
  article: ExtractedArticle,
  document: WebDocument,
  refs: readonly string[] | undefined,
): WebImageCandidate[] {
  const meta = new Map<string, WebDocumentImage>();
  for (const image of Array.isArray(document.images) ? document.images : []) {
    if (!meta.has(image.ref)) meta.set(image.ref, image);
  }

  const wanted = refs ? new Set(refs) : null;
  const referenced = new Set<string>();
  for (const section of Array.isArray(document.sections) ? document.sections : []) {
    for (const paragraph of section.paragraphs) {
      if (paragraph.imageRef) referenced.add(paragraph.imageRef);
    }
  }

  const candidates: WebImageCandidate[] = [];

  for (const image of article.images) {
    if (wanted) {
      if (!wanted.has(image.ref)) continue;
    } else if (!referenced.has(image.ref)) {
      continue;
    }

    const entry = meta.get(image.ref);
    candidates.push({
      ref: image.ref,
      src: image.src,
      alt: cleanText(entry?.alt || image.alt || image.title || ''),
      caption: entry?.caption ?? (image.title ? cleanText(image.title) : undefined),
    });
  }

  return candidates;
}

async function resolveWebCover(
  document: WebDocument,
  article: ExtractedArticle,
  options: WebImportOptions,
): Promise<Blob | undefined> {
  if (article.coverImage) {
    try {
      const source = options.fetchImage
        ? await options.fetchImage(article.coverImage, options.signal)
        : await fetchWebImage(article.coverImage, { signal: options.signal });
      const rendered = await renderCover({ blob: source, signal: options.signal });
      if (rendered.blob.size > 0) return rendered.blob;
    } catch {
      if (options.signal?.aborted) throw abortReason(options.signal);
      // A bad og:image falls through to the generated plate.
    }
  }

  try {
    return await renderGeneratedCover({
      title: document.title,
      author: document.author ?? '',
      kind: 'epub',
    });
  } catch {
    return undefined;
  }
}

function webEpubFileName(title: string): string {
  const base = cleanText(title)
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return `${base || 'web-article'}.epub`;
}

function documentWordCount(document: WebDocument): number {
  const meta = new Map<string, WebDocumentImage>();
  for (const image of Array.isArray(document.images) ? document.images : []) {
    if (!meta.has(image.ref)) meta.set(image.ref, image);
  }

  const parts: string[] = [];
  for (const section of Array.isArray(document.sections) ? document.sections : []) {
    if (section.heading) parts.push(section.heading);
    for (const paragraph of section.paragraphs) {
      if (paragraph.text) parts.push(paragraph.text);
      if (paragraph.imageRef) {
        const alt = meta.get(paragraph.imageRef)?.alt;
        if (alt) parts.push(alt);
      }
    }
  }
  return countWords(parts.join(' '));
}

/**
 * Build, save and tag one web article.
 *
 * The generated EPUB goes through `ingestFile`, which owns the id, digest,
 * zip guard, duplicate-title dialog (replace/rename/cancel) and initial word
 * stats. This function then writes the provenance fields, embeds a cover and
 * replaces the sampled word count with the document's exact count.
 */
export async function importWebArticle(
  article: ExtractedArticle,
  options: WebImportOptions = {},
): Promise<WebImportResult> {
  const fetchedAt =
    typeof options.fetchedAt === 'number' && Number.isFinite(options.fetchedAt)
      ? options.fetchedAt
      : Date.now();
  const mode = options.mode ?? 'text';
  const document = resolveDocument(options.document ?? webDocumentFromArticle(article), article);

  let prepared: PreparedWebImage[] = [];
  let failed: FailedWebImage[] = [];
  const imageWarnings: WebImageWarning[] = [];

  if (mode === 'rich') {
    const candidates = imageCandidates(article, document, options.imageRefs);
    if (candidates.length > 0) {
      options.onPhase?.('images');
      const set = await prepareWebImages(candidates, {
        signal: options.signal,
        fetchImage: options.fetchImage,
        onProgress: options.onImageProgress,
      });
      prepared = set.images;
      failed = set.failed;
      imageWarnings.push(...set.warnings);
    }
  }

  options.onPhase?.('building');
  const cover = options.skipCover
    ? undefined
    : await resolveWebCover(document, article, options);
  throwIfAborted(options.signal);

  const built = await buildWebEpub({
    document,
    mode,
    images: prepared.map((image) => ({ ref: image.ref, blob: image.blob })),
    failedImageRefs: failed.map((image) => image.ref),
    cover,
    sourceUrl: article.sourceUrl,
    fetchedAt,
    signal: options.signal,
  });

  const file = new File([built.blob], webEpubFileName(built.title), {
    type: 'application/epub+zip',
    lastModified: fetchedAt,
  });

  options.onPhase?.('saving');
  const result = await ingestFile(file, {
    onConflict: options.onConflict,
    signal: options.signal,
  });

  const book = await saveWebBookProvenance(result.book.id, {
    sourceUrl: article.sourceUrl,
    sourceFetchedAt: fetchedAt,
    // The EPUB carries the cover, so ingest normally stores it. If the parser
    // could not read it, the rendered blob is still available as a fallback.
    coverBlob: result.book.coverBlob ? undefined : cover,
  });

  const warnings: ImportResult['warnings'] = [];
  const words = documentWordCount(document);
  if (words > 0) {
    try {
      await saveBookStats(book.id, {
        words,
        sampledAt: fetchedAt,
        source: 'full',
      });
    } catch {
      warnings.push('errors.ingestStatsWarning');
    }
  }

  const imageProblem =
    failed.length > 0 ||
    imageWarnings.length > 0 ||
    built.warnings.includes('image-missing') ||
    built.warnings.includes('image-unsupported');
  if (imageProblem) warnings.push('shelf.webImagesSkipped');

  const coverStored = Boolean(result.book.coverBlob) || Boolean(cover);
  const merged = new Set<ImportResult['warnings'][number]>(
    coverStored
      ? result.warnings.filter((warning) => warning !== 'errors.ingestNoCover')
      : result.warnings,
  );
  for (const warning of warnings) merged.add(warning);

  return {
    ...result,
    book,
    document,
    imageCount: built.imageCount,
    imageWarnings,
    failedImages: failed,
    buildWarnings: built.warnings,
    warnings: [...merged],
  };
}
