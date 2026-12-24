/**
 * Phase 1 Markdown → EPUB engine.
 *
 * `src/lib/epub/ingest.ts` lazily imports `convert` so the ordinary EPUB/PDF
 * path never downloads `markdown-it` or `jszip` for a non-Markdown import.
 */
export * from './limits';
export * from './errors';
export * from './frontmatter';
export * from './entities';
export * from './preprocess';
export * from './render';
export * from './finalize';
export * from './chapters';
export * from './epub';
export * from './convert';
