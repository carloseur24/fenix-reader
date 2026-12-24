/**
 * Hard limits for the Markdown → EPUB import.
 *
 * Every limit is checked before a `books` row is written. A rejected file
 * therefore never leaves a partial book behind.
 */

/** Source Markdown bytes. Books are stored in the browser, not on a server. */
export const MAX_MARKDOWN_BYTES = 8 * 1024 * 1024;

/** One XHTML document per chapter; more is a different kind of document. */
export const MAX_CHAPTERS = 500;

/** Every heading in the source, including nested ones. */
export const MAX_HEADINGS = 5_000;

/** The generated EPUB must still fit the ordinary ingest file budget. */
export const MAX_EPUB_BYTES = 64 * 1024 * 1024;

/**
 * Inline-code pills add a style attribute, wrap points and (sometimes) a word
 * joiner. A pathological source full of tiny spans can therefore expand many
 * times over before the archive exists.
 */
export const MAX_INLINE_CODE_SPANS = 10_000;

/** Task items each gain a checkbox span, class and inline style. */
export const MAX_TASK_ITEMS = 20_000;

/** Matches the zip guard's per-entry ceiling for one chapter document. */
export const MAX_CHAPTER_XHTML_BYTES = 32 * 1024 * 1024;

/** Total generated chapter XHTML; `source.md` is measured separately by the zip guard. */
export const MAX_TOTAL_XHTML_BYTES = 64 * 1024 * 1024;
