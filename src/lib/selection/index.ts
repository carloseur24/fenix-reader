/**
 * Public surface of the selection module.
 *
 * Readers normalise and dispatch; the bridge parses; the panel and artifacts
 * read the transient quote. Keep this file free of browser API at module scope
 * so Astro can import types during SSR.
 */

export {
  capCharacters,
  extractSurroundingSentence,
  normalizeContext,
  normalizeSelection,
  SELECTION_BOOK_ID_LIMIT,
  SELECTION_CFI_LIMIT,
  SELECTION_CONTEXT_LIMIT,
  SELECTION_LABEL_LIMIT,
  SELECTION_PAGE_LIMIT,
  SELECTION_TEXT_LIMIT,
} from './text';
export { isEpubCfi, parseSelectionDetail } from './parse';
export {
  clearActiveSelection,
  getActiveSelection,
  selectionKey,
  setActiveSelection,
  subscribeActiveSelection,
  toSelectionQuote,
  type ActiveSelection,
} from './store';
