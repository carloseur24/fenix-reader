/**
 * Markdown → EPUB 3 orchestration.
 *
 * The pipeline is local and deterministic:
 *   decode → front matter → preprocess → markdown-it → chapter split
 *   → finalize fragment → XHTML/OPF/nav/NCX → ZIP
 *
 * No clock, random id or network request enters the package. The same Markdown
 * therefore produces the same bytes, and the ordinary import hash can dedupe a
 * re-imported file.
 */
import { splitMarkdownChapters, type ChapterSplit } from './chapters';
import {
  buildEpubDocuments,
  createEpubArchive,
  escapeXml,
  type EpubChapter,
  type EpubDocument,
} from './epub';
import { decodeEntities } from './entities';
import { MarkdownConvertError, isMarkdownConvertError } from './errors';
import { finalizeFragment } from './finalize';
import { parseFrontMatter } from './frontmatter';
import { preprocessMarkdown } from './preprocess';
import {
  MAX_CHAPTERS,
  MAX_CHAPTER_XHTML_BYTES,
  MAX_EPUB_BYTES,
  MAX_HEADINGS,
  MAX_MARKDOWN_BYTES,
  MAX_TOTAL_XHTML_BYTES,
} from './limits';

export type MarkdownWarning = 'no-title';

export interface MarkdownConvertOptions {
  sourceName: string;
  signal?: AbortSignal;
  /**
   * Original file bytes, when the caller already knows them. Prefer this over
   * re-encoding the decoded string: invalid UTF-8 (replaced with U+FFFD) can
   * make the decoded text look larger than the source file.
   */
  byteLength?: number;
  /**
   * Original source bytes, stored verbatim as `source.md` in the generated
   * archive. Without it the converter UTF-8-encodes `markdown`, which is
   * byte-identical for ordinary text but cannot preserve a BOM or invalid
   * byte sequences.
   */
  sourceBytes?: Uint8Array;
}

export interface MarkdownConvertResult {
  blob: Blob;
  title: string;
  author: string;
  language: string;
  chapterCount: number;
  warnings: MarkdownWarning[];
}

const MAX_TITLE_CHARS = 200;
const MAX_AUTHOR_CHARS = 200;
const DEFAULT_LANGUAGE = 'en';
const textEncoder = new TextEncoder();

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new MarkdownConvertError('aborted');
}

function detail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clean(value: string, maxChars: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

function titleFromFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const withoutExtension = base.replace(/\.(md|markdown)$/i, '');
  return clean(withoutExtension, MAX_TITLE_CHARS) || 'Untitled';
}

/** Two FNV-1a 32-bit passes over the source bytes; no crypto context needed. */
function contentIdentifier(bytes: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  for (const byte of bytes) {
    a = Math.imul(a ^ byte, 0x01000193) >>> 0;
    b = Math.imul(b ^ byte, 0x01000193) >>> 0;
  }
  return `urn:fenix-reader:md:${a.toString(16).padStart(8, '0')}${b
    .toString(16)
    .padStart(8, '0')}`;
}

function chapterId(index: number): string {
  return `chap-${String(index + 1).padStart(3, '0')}`;
}

export async function convertMarkdownToEpub(
  markdown: string,
  options: MarkdownConvertOptions,
): Promise<MarkdownConvertResult> {
  const { sourceName, signal } = options;
  throwIfAborted(signal);

  if (markdown.trim() === '') throw new MarkdownConvertError('empty', sourceName);

  // A UTF-16 length above the byte cap is definitely above it in UTF-8 too;
  // reject before allocating a 20 MiB encoder buffer for a fuzz input.
  if (markdown.length > MAX_MARKDOWN_BYTES) {
    throw new MarkdownConvertError('too-large', sourceName);
  }

  // One UTF-8 allocation is both the size gate and the identifier input. When
  // ingest supplies the original byte length, that is the authoritative cap.
  const bytes = textEncoder.encode(markdown);
  if ((options.byteLength ?? bytes.byteLength) > MAX_MARKDOWN_BYTES) {
    throw new MarkdownConvertError('too-large', sourceName);
  }

  const frontMatter = parseFrontMatter(markdown);
  if (frontMatter.body.trim() === '') throw new MarkdownConvertError('empty', sourceName);
  throwIfAborted(signal);

  // The preprocessor fixes list/metadata block boundaries that would otherwise
  // be glued to the previous paragraph; it never rewrites fenced code.
  const body = preprocessMarkdown(frontMatter.body);

  let split: ChapterSplit;
  try {
    split = splitMarkdownChapters(body);
  } catch (error) {
    throw new MarkdownConvertError('parse-failed', detail(error));
  }

  if (split.headingCount > MAX_HEADINGS) {
    throw new MarkdownConvertError(
      'too-many-headings',
      `${split.headingCount} headings (limit ${MAX_HEADINGS})`,
    );
  }
  if (split.chapters.length > MAX_CHAPTERS) {
    throw new MarkdownConvertError(
      'too-many-chapters',
      `${split.chapters.length} chapters (limit ${MAX_CHAPTERS})`,
    );
  }
  throwIfAborted(signal);

  const fallbackTitle = titleFromFileName(sourceName);
  const title =
    clean(decodeEntities(frontMatter.title ?? ''), MAX_TITLE_CHARS) ||
    clean(decodeEntities(split.title ?? ''), MAX_TITLE_CHARS) ||
    fallbackTitle;
  const author = clean(decodeEntities(frontMatter.author ?? ''), MAX_AUTHOR_CHARS);
  const language = frontMatter.lang || DEFAULT_LANGUAGE;
  const warnings: MarkdownWarning[] =
    frontMatter.title || split.title ? [] : ['no-title'];

  const rawChapters =
    split.chapters.length > 0
      ? split.chapters
      : [{ label: title, html: '' }];

  let totalXhtmlBytes = 0;
  const chapters: EpubChapter[] = rawChapters.map((chapter, index) => {
    const id = chapterId(index);
    const label =
      clean(decodeEntities(chapter.label ?? ''), MAX_TITLE_CHARS) ||
      (index === 0 ? title : `Chapter ${index + 1}`);
    // A completely empty document still gets a title page rather than a nav
    // entry that points at an empty body.
    const html = finalizeFragment(chapter.html) || `<h1>${escapeXml(title)}</h1>`;

    const htmlBytes = textEncoder.encode(html).byteLength;
    if (htmlBytes > MAX_CHAPTER_XHTML_BYTES) {
      throw new MarkdownConvertError(
        'epub-too-large',
        `chapter ${id} is ${htmlBytes} bytes (limit ${MAX_CHAPTER_XHTML_BYTES})`,
      );
    }
    totalXhtmlBytes += htmlBytes;
    if (totalXhtmlBytes > MAX_TOTAL_XHTML_BYTES) {
      throw new MarkdownConvertError(
        'epub-too-large',
        `${totalXhtmlBytes} chapter bytes (limit ${MAX_TOTAL_XHTML_BYTES})`,
      );
    }

    return { id, label, html };
  });

  let documents: EpubDocument[];
  try {
    documents = buildEpubDocuments({
      title,
      author,
      language,
      identifier: contentIdentifier(bytes),
      chapters,
      source: options.sourceBytes ?? bytes,
    });
  } catch (error) {
    throw new MarkdownConvertError('package-failed', detail(error));
  }
  throwIfAborted(signal);

  let blob: Blob;
  try {
    blob = await createEpubArchive(documents, signal);
  } catch (error) {
    if (isMarkdownConvertError(error)) throw error;
    throw new MarkdownConvertError('package-failed', detail(error));
  }
  throwIfAborted(signal);

  if (blob.size > MAX_EPUB_BYTES) {
    throw new MarkdownConvertError(
      'epub-too-large',
      `${blob.size} bytes (limit ${MAX_EPUB_BYTES})`,
    );
  }

  return {
    blob,
    title,
    author,
    language,
    chapterCount: chapters.length,
    warnings,
  };
}
