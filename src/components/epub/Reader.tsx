/**
 * Compatibility entry point for the reader route.
 *
 * The book load, format switch and compare pane tree now live in
 * `src/components/reader/ReaderWorkspace.tsx`. This module stays so any older
 * import of the EPUB entry keeps working; it is no longer mounted by
 * `/read/[id]` directly.
 */
export { default } from '../reader/ReaderWorkspace';
