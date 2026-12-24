/**
 * Chapter split.
 *
 * H1 is the chapter level when the document actually uses it as one (two or
 * more H1s). A lone H1 is the book title, so the split falls back to H2; with
 * neither, the whole document is one chapter. A heading nested inside a
 * blockquote or a list is content, not a chapter boundary, so only top-level
 * headings split.
 *
 * The first H1 is also the title source. `label` is null when a range has no
 * heading; the converter fills it with the book title or "Chapter N".
 */
import type { Token } from 'markdown-it';
import { createMarkdownRenderer, plainTextFromInline } from './render';

export interface RawChapter {
  /** Heading text, or null when the range has no heading. */
  label: string | null;
  /** XHTML fragment, no document shell. */
  html: string;
}

export interface ChapterSplit {
  /** First top-level H1, cleaned. Null when there is no H1. */
  title: string | null;
  chapters: RawChapter[];
  /** Every heading in the source, including nested ones. */
  headingCount: number;
}

const MAX_HEADING_CHARS = 200;

function cleanHeading(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_HEADING_CHARS);
}

function headingText(tokens: Token[], index: number): string {
  const inline = tokens[index + 1];
  return inline?.type === 'inline' ? cleanHeading(plainTextFromInline(inline)) : '';
}

function headingIndices(tokens: Token[], tag: string): number[] {
  const indices: number[] = [];
  tokens.forEach((token, index) => {
    if (token.type === 'heading_open' && token.tag === tag && token.level === 0) {
      indices.push(index);
    }
  });
  return indices;
}

export function splitMarkdownChapters(source: string): ChapterSplit {
  const md = createMarkdownRenderer();
  const tokens = md.parse(source, {});

  const headingCount = tokens.reduce(
    (count, token) => count + (token.type === 'heading_open' ? 1 : 0),
    0,
  );

  const h1Indices = headingIndices(tokens, 'h1');
  const h2Indices = headingIndices(tokens, 'h2');
  const title = h1Indices.length > 0 ? headingText(tokens, h1Indices[0]) || null : null;

  // A single H1 is normally the title, not a one-chapter book; in that case the
  // H2 headings are the chapters. Multiple H1s are chapter markers themselves.
  const boundaries = h1Indices.length > 1 ? h1Indices : h2Indices;
  const chapters: RawChapter[] = [];

  const renderRange = (start: number, end: number): string =>
    md.renderer.render(tokens.slice(start, end), md.options, { links: [] }).trim();

  if (boundaries.length === 0) {
    const firstHeading = tokens.findIndex((token) => token.type === 'heading_open');
    chapters.push({
      label: firstHeading >= 0 ? headingText(tokens, firstHeading) || null : null,
      html: renderRange(0, tokens.length),
    });
  } else {
    // Content before the first boundary belongs to the first chapter. It is
    // not discarded and it does not add an extra chapter: 500 H1s still means
    // 500 chapters, not 501. The label comes from the boundary heading, not
    // from a title H1 that happens to sit before it.
    for (let index = 0; index < boundaries.length; index += 1) {
      const start = index === 0 ? 0 : boundaries[index];
      const end = index + 1 < boundaries.length ? boundaries[index + 1] : tokens.length;
      chapters.push({
        label: headingText(tokens, boundaries[index]) || null,
        html: renderRange(start, end),
      });
    }
  }

  return { title, chapters, headingCount };
}
