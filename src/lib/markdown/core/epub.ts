/**
 * EPUB 3 package builder and ZIP writer.
 *
 * The archive is deliberately minimal: `mimetype` first and STORED, then the
 * container, OPF, EPUB 3 nav, an EPUB 2 NCX fallback, one XHTML document per
 * chapter and a small stylesheet. Every XML/XHTML document is parsed in XML
 * mode before it reaches JSZip, so a malformed chapter can never produce a
 * "successful" import that the reader cannot open.
 */
import JSZip from 'jszip';
import { normalizeEntities, sanitizeXmlChars } from './entities';
import { MarkdownConvertError } from './errors';
import { MAX_MARKDOWN_BYTES } from './limits';

export interface EpubChapter {
  /** Stable XHTML file stem, for example `chap-001`. */
  id: string;
  label: string;
  /** XHTML fragment produced by markdown-it. */
  html: string;
}

export interface EpubInput {
  title: string;
  author: string;
  language: string;
  identifier: string;
  chapters: EpubChapter[];
  /**
   * The original Markdown bytes, stored verbatim as `source.md`. A string is
   * encoded as UTF-8 by JSZip; ingest passes the original `Uint8Array` so a
   * BOM or non-canonical UTF-8 survives byte-for-byte.
   */
  source: string | Uint8Array;
}

export interface EpubDocument {
  name: string;
  /** XML documents are strings; `source.md` may be the original bytes. */
  content: string | Uint8Array;
}

const MIMETYPE = 'application/epub+zip';
const PACKAGE_LANGUAGE_FALLBACK = 'en';
const MODIFIED_AT = '1970-01-01T00:00:00Z';
const FIXED_ZIP_DATE = new Date('1980-01-01T00:00:00Z');

const XML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

const FORBIDDEN_ELEMENTS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'style',
]);

/** Escape a string for XML text or a quoted attribute value. */
export function escapeXml(value: string): string {
  return sanitizeXmlChars(value).replace(/[&<>"']/g, (character) => XML_ESCAPES[character]);
}

/**
 * Make markdown-it's HTML safe to embed in XHTML.
 *
 * markdown-it already escapes text and attributes; this is the last line of
 * defence for a bare `&` (XML has no error recovery) and for control
 * characters that survived the source. Known named entities become numeric
 * references, unknown names are escaped literally, and the five XML built-ins
 * are preserved, so valid references are never double-escaped.
 */
export function sanitizeHtmlFragment(html: string): string {
  return normalizeEntities(sanitizeXmlChars(html));
}

/**
 * Reject executable/interactive markup and event-handler attributes.
 *
 * Runs on the parsed XHTML document rather than a raw tag regex. An `on…=`
 * substring inside a quoted attribute value (for example a link title) is
 * text, not an event handler, so a valid import must not be rejected. The
 * caller has already proved the document parses.
 */
function assertNoForbiddenMarkup(document: Document, label: string): void {
  for (const element of Array.from(document.getElementsByTagName('*'))) {
    const name = (element.localName ?? element.nodeName).toLowerCase();
    if (FORBIDDEN_ELEMENTS.has(name)) {
      throw new Error(`${label} contains a forbidden <${name}> element`);
    }
    for (const attribute of Array.from(element.attributes)) {
      const attributeName = (attribute.localName ?? attribute.name).toLowerCase();
      if (/^on[a-z]+$/.test(attributeName)) {
        throw new Error(`${label} contains a forbidden event-handler attribute`);
      }
    }
  }
}

/**
 * Fail when `xml` is not well-formed XML.
 *
 * Browsers reject an undefined named entity; happy-dom is more lenient, so the
 * entity references are checked explicitly before parsing. Comments, CDATA
 * sections and processing instructions are stripped first: an `&` there is
 * not a character reference and must not trip the check. A missing
 * `DOMParser` is a hard failure, never a silent skip.
 */
export function assertWellFormedXml(xml: string, label: string): Document {
  if (typeof DOMParser === 'undefined') {
    throw new Error(`Cannot validate ${label}: DOMParser is unavailable`);
  }

  const withoutTextSections = xml.replace(
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>/g,
    '',
  );
  const leftovers = withoutTextSections.replace(
    /&(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g,
    '',
  );
  if (leftovers.includes('&')) {
    throw new Error(`${label} contains an invalid or undefined entity reference`);
  }

  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const rootName = document.documentElement?.nodeName.toLowerCase() ?? '';
  if (
    document.documentElement === null ||
    rootName === 'parsererror' ||
    document.getElementsByTagName('parsererror').length > 0
  ) {
    throw new Error(`${label} is not well-formed XML`);
  }

  return document;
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

function navDocument(chapters: EpubChapter[], language: string): string {
  const items = chapters
    .map(
      (chapter) =>
        `<li><a href="${chapter.id}.xhtml">${escapeXml(chapter.label)}</a></li>`,
    )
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

/**
 * EPUB 2 navigation fallback. EPUB 3 readers use `nav.xhtml`, but older
 * reading systems only follow the NCX declared by the OPF spine.
 */
function ncxDocument(input: EpubInput): string {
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

function opfDocument(input: EpubInput): string {
  const { title, author, language, identifier, chapters } = input;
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
<meta property="dcterms:modified">${MODIFIED_AT}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav" />
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml" />
<item id="style" href="style.css" media-type="text/css" />
<item id="source" href="../source.md" media-type="text/markdown" />
${chapterItems}
</manifest>
<spine toc="ncx">
${spineItems}
</spine>
</package>
`;
}

/**
 * External stylesheet. It carries the supplied rules and never puts body
 * typography inline: fenixReader's appearance panel injects its own
 * `!important` font, size and line-height, and an inline style would beat it.
 */
const EPUB_STYLESHEET = `/* Generated by fenix-reader. Reader appearance wins over body typography. */
body {
  margin: 0 auto;
  max-width: 46em;
  padding: 1.25em;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.55;
  text-align: left;
  hyphens: none;
}

h1, h2, h3, h4, h5, h6 {
  line-height: 1.25;
  margin: 1.4em 0 0.6em;
  text-align: left;
}

p {
  margin: 0 0 1em;
}

li {
  margin-bottom: 0.85em !important;
}

ul.task-list {
  list-style: none !important;
  padding-left: 0 !important;
  margin-left: 0 !important;
}

li.task-item {
  display: block !important;
  list-style: none !important;
  margin-left: 0 !important;
  padding-left: 1.5em !important;
  text-indent: -1.5em !important;
  margin-bottom: 0.85em !important;
}

li.task-item > span.checkbox {
  display: inline-block !important;
  width: 1.5em !important;
  text-indent: 0 !important;
}

code {
  font-family: Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 0.88em;
  background-color: rgba(128, 128, 128, 0.16);
  border: 1px solid rgba(128, 128, 128, 0.28);
  border-radius: 4px;
  padding: 0.1em 0.35em;
  overflow-wrap: break-word;
  word-break: break-word;
}

pre {
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: break-word;
  background-color: rgba(128, 128, 128, 0.1);
  border: 1px solid rgba(128, 128, 128, 0.22);
  border-radius: 6px;
  padding: 0.85em 1em;
  margin: 1em 0;
  overflow-x: auto;
}

pre code {
  display: inline;
  background: none;
  border: 0;
  border-radius: 0;
  padding: 0;
  font-size: 1em;
  overflow-wrap: normal;
  word-break: normal;
  white-space: pre-wrap;
}

table {
  border-collapse: collapse;
  width: 100%;
  margin: 1em 0;
}

th, td {
  border: 1px solid rgba(128, 128, 128, 0.45);
  padding: 0.35em 0.55em;
  text-align: left;
  vertical-align: top;
}

blockquote {
  margin: 1em 0;
  padding-left: 1em;
  border-left: 3px solid rgba(128, 128, 128, 0.45);
}

hr {
  border: 0;
  border-top: 1px solid rgba(128, 128, 128, 0.4);
  margin: 1.5em 0;
}

img {
  max-width: 100%;
  height: auto;
}
`;

function chapterDocument(chapter: EpubChapter, language: string): string {
  return xhtmlDocument({
    title: chapter.label,
    language,
    body: sanitizeHtmlFragment(chapter.html),
  });
}

/**
 * Build every archive document except `mimetype`, in a deterministic order.
 * Each XML document is validated before the ZIP writer can see it.
 */
export function buildEpubDocuments(input: EpubInput): EpubDocument[] {
  const language = input.language || PACKAGE_LANGUAGE_FALLBACK;
  const resolved: EpubInput = { ...input, language };
  const documents: EpubDocument[] = [
    { name: 'META-INF/container.xml', content: containerDocument() },
    { name: 'OEBPS/content.opf', content: opfDocument(resolved) },
    { name: 'OEBPS/nav.xhtml', content: navDocument(resolved.chapters, language) },
    { name: 'OEBPS/toc.ncx', content: ncxDocument(resolved) },
    { name: 'OEBPS/style.css', content: EPUB_STYLESHEET },
    // Forward-compatible editing source. It is deliberately not in the spine:
    // the reader must never paginate it, but a later editor can recover it
    // without a database migration.
    { name: 'source.md', content: resolved.source },
    ...resolved.chapters.map((chapter) => ({
      name: `OEBPS/${chapter.id}.xhtml`,
      content: chapterDocument(chapter, language),
    })),
  ];

  for (const document of documents) {
    if (typeof document.content !== 'string') continue;
    const isXhtml = document.name.endsWith('.xhtml');
    if (
      isXhtml ||
      document.name.endsWith('.opf') ||
      document.name.endsWith('.ncx') ||
      document.name.endsWith('.xml')
    ) {
      const parsed = assertWellFormedXml(document.content, document.name);
      if (isXhtml) assertNoForbiddenMarkup(parsed, document.name);
    }
  }

  return documents;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new MarkdownConvertError('aborted');
}

/**
 * `mimetype` must be the first entry and STORED so a reader can identify the
 * container without inflating anything. Every other entry is DEFLATE-compressed
 * and all entries share a fixed date, which keeps the archive deterministic.
 */
export async function createEpubArchive(
  documents: EpubDocument[],
  signal?: AbortSignal,
): Promise<Blob> {
  throwIfAborted(signal);

  const zip = new JSZip();
  zip.file('mimetype', MIMETYPE, {
    compression: 'STORE',
    date: FIXED_ZIP_DATE,
    createFolders: false,
  });

  for (const document of documents) {
    throwIfAborted(signal);
    zip.file(document.name, document.content, {
      compression: 'DEFLATE',
      date: FIXED_ZIP_DATE,
      createFolders: false,
    });
  }

  throwIfAborted(signal);
  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    platform: 'DOS',
    streamFiles: false,
    mimeType: MIMETYPE,
  });
  throwIfAborted(signal);

  return new Blob([bytes as unknown as BlobPart], { type: MIMETYPE });
}

/** Archive entry that carries the original Markdown for a later editor. */
export const MARKDOWN_SOURCE_ENTRY = 'source.md';

/**
 * Read back the original Markdown from a generated EPUB.
 *
 * Returns `null` when the entry is absent, empty or whitespace-only, larger
 * than the 8 MiB source budget, not valid UTF-8, or the archive cannot be
 * opened. The editor needs a total contract: a damaged archive must look like
 * "no editable source", never throw into the shelf.
 *
 * `fatal: true` rejects invalid UTF-8 instead of substituting U+FFFD, and
 * `ignoreBOM: true` keeps a source BOM in the string so the next save can
 * reproduce the exact bytes the importer stored.
 */
export async function readMarkdownSource(blob: Blob): Promise<string | null> {
  const bytes = await readMarkdownSourceBytes(blob);
  if (!bytes) return null;
  try {
    const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    // Import rejects an empty or whitespace-only document before writing a
    // row, so an archive carrying one has no editable source either.
    return source.trim() ? source : null;
  } catch {
    return null;
  }
}

/**
 * Read the raw `source.md` bytes from a generated EPUB.
 *
 * Same entry lookup as `readMarkdownSource`, but the bytes are returned so a
 * caller can prove they are valid UTF-8 and within its own size budget before
 * decoding. The contract is total: `null` for an absent, empty, oversized or
 * unreadable entry, and a malformed archive never throws.
 */
export async function readMarkdownSourceBytes(
  blob: Blob,
  maxBytes = MAX_MARKDOWN_BYTES,
): Promise<Uint8Array | null> {
  try {
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const entry =
      zip.file(MARKDOWN_SOURCE_ENTRY) ?? zip.file(`OEBPS/${MARKDOWN_SOURCE_ENTRY}`);
    if (!entry) return null;
    const bytes = await entry.async('uint8array');
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) return null;
    return bytes;
  } catch {
    return null;
  }
}
