/**
 * Contract shared by extraction, sanitization and the document builder.
 *
 * HTML never crosses this boundary. `sanitize.ts` converts a detached DOM into
 * these structured blocks; the builder later writes Markdown/XHTML from the
 * blocks. There is no HTML string in the output.
 */

export type WebWarningCode =
  | 'readability-fallback'
  | 'empty-content'
  | 'truncated-blocks'
  | 'truncated-words'
  | 'truncated-code'
  | 'image-limit'
  | 'unsafe-image'
  | 'unsafe-link';

/** Inline content is text, links, inline code and explicit line breaks only. */
export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'link'; href: string; children: InlineNode[] }
  | { type: 'code'; text: string }
  | { type: 'break' };

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * One readable block. Lists keep their items as inline runs; images reference
 * an entry in `ExtractedImage` by `ref` so the builder can decide whether to
 * download it (Rich) or drop it (Text).
 */
export type BlockNode =
  | { type: 'heading'; level: HeadingLevel; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'quote'; children: InlineNode[] }
  | { type: 'code'; text: string; language: string | null }
  | { type: 'list'; ordered: boolean; items: InlineNode[][] }
  | { type: 'image'; ref: string };

export interface ExtractedImage {
  /** Stable within one extraction (`img-1`, `img-2`, …). */
  ref: string;
  /** Absolute `http:`/`https:` URL. */
  src: string;
  alt: string;
  title: string | null;
}

export interface SanitizedContent {
  blocks: BlockNode[];
  images: ExtractedImage[];
  wordCount: number;
  warnings: WebWarningCode[];
}

export interface ExtractedArticle extends SanitizedContent {
  title: string;
  byline: string | null;
  siteName: string | null;
  lang: string | null;
  /** Best `og:image` candidate, already absolute and safe to request. */
  coverImage: string | null;
  sourceUrl: string;
}
