/**
 * Runtime stubs shared by phases while their real implementation does not
 * exist yet. Import-safe on the server: no browser APIs.
 *
 * These values are deliberately boring. A phase replaces the import, not the
 * contract, and a missing implementation must never crash a page.
 */
import {
  DEFAULT_APPEARANCE,
  type Appearance,
  type Bookmark,
  type BookRecord,
  type ChatMessage,
  type DictationState,
  type Note,
  type ReaderHandle,
  type ReaderLocation,
} from './index';

/** A real, valid appearance (the default), not an empty object. */
export const EMPTY_APPEARANCE: Appearance = { ...DEFAULT_APPEARANCE };

/** The reader handle before Phase 3 mounts a rendition. */
export const NOOP_READER: ReaderHandle = {
  goTo() {
    /* no-op until Phase 3 */
  },
  getLocation(): ReaderLocation {
    return {};
  },
  applyAppearance() {
    /* no-op until Phase 4 */
  },
  getChapterText() {
    return '';
  },
};

export const IDLE_DICTATION: DictationState = {
  supported: false,
  listening: false,
  interim: '',
  final: '',
  error: null,
};

/** Empty collections. Treat as read-only and replace instead of mutating. */
export const EMPTY_BOOKS: BookRecord[] = [];
export const EMPTY_BOOKMARKS: Bookmark[] = [];
export const EMPTY_NOTES: Note[] = [];
export const EMPTY_MESSAGES: ChatMessage[] = [];
