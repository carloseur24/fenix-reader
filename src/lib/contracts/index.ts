/**
 * FROZEN CONTRACTS — fenixReader
 *
 * Every parallel phase codes against this file. Do not rename fields, do not
 * turn required fields into optional ones, do not add a second definition of
 * these types anywhere else in the app.
 *
 * The only things that belong here are shapes shared across phases and the
 * constant tables that keep the CSS values in one place.
 *
 * This module must stay import-safe for SSR and for Astro's build: no
 * `window`, `document`, `indexedDB` or other browser API at module scope.
 */

/* ------------------------------------------------------------------ */
/* Appearance                                                          */
/* ------------------------------------------------------------------ */

export type FontId = 'literata' | 'source-serif-4' | 'lora' | 'merriweather' | 'inter';

export interface FontDef {
  id: FontId;
  label: string;
  /** The CSS `font-family` name used by the reader's @font-face. */
  family: string;
  /** Full CSS stack, ready to drop into `font-family`. */
  stack: string;
}

/** Literata is first on purpose: it is the e-reading default. */
export const FONTS: readonly FontDef[] = [
  {
    id: 'literata',
    label: 'Literata',
    family: 'Literata',
    stack: "'Literata', 'Source Serif 4', Georgia, 'Times New Roman', serif",
  },
  {
    id: 'source-serif-4',
    label: 'Source Serif 4',
    family: 'Source Serif 4',
    stack: "'Source Serif 4', 'Source Serif Pro', Georgia, 'Times New Roman', serif",
  },
  {
    id: 'lora',
    label: 'Lora',
    family: 'Lora',
    stack: "'Lora', Georgia, 'Times New Roman', serif",
  },
  {
    id: 'merriweather',
    label: 'Merriweather',
    family: 'Merriweather',
    stack: "'Merriweather', Georgia, 'Times New Roman', serif",
  },
  {
    id: 'inter',
    label: 'Inter',
    family: 'Inter',
    stack: "'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  },
];

export interface Appearance {
  font: FontId;
  /** Body text size in px. Phase 4 slider: 16–26, default 19. */
  size: number;
  /** Unitless line-height. Phase 4 slider: 1.4–1.9, default 1.6. */
  lineHeight: number;
  margin: 'narrow' | 'medium' | 'wide';
  justify: boolean;
  /**
   * Reading zoom as a percentage of `size`: 100 keeps the chosen size, 150 is
   * one and a half times larger. EPUB has no bitmap to scale, so zoom is applied
   * to `font-size`; PDF owns its own pixel zoom and never reads this field.
   */
  zoom: number;
}

export const DEFAULT_APPEARANCE: Appearance = {
  font: 'literata',
  size: 19,
  lineHeight: 1.6,
  margin: 'medium',
  justify: false,
  zoom: 100,
};

/* ------------------------------------------------------------------ */
/* Themes                                                              */
/* ------------------------------------------------------------------ */

export type ThemeId = 'paper' | 'sepia' | 'night';

export interface ThemeDef {
  id: ThemeId;
  label: string;
  scheme: 'light' | 'dark';
  paper: string;
  paperSunk: string;
  ink: string;
  inkSoft: string;
  rule: string;
  accent: string;
  accentInk: string;
  /** Value for `<meta name="theme-color">` and the manifest. */
  themeColor: string;
}

/** Default is sepia; the first-run script switches to night on a dark OS. */
export const DEFAULT_THEME: ThemeId = 'sepia';

/** localStorage key read by the no-flash inline script in AppShell.astro. */
export const THEME_STORAGE_KEY = 'rr:theme';

/**
 * Desktop study-rail width in px. Written by the rail resizer and read by the
 * no-flash inline script in AppShell.astro before the first paint.
 */
export const RAIL_WIDTH_STORAGE_KEY = 'rr:rail-width';

/** `'1'` when the desktop study rail is collapsed; restored before paint. */
export const RAIL_COLLAPSED_STORAGE_KEY = 'rr:rail-collapsed';

export const THEMES: readonly ThemeDef[] = [
  {
    id: 'paper',
    label: 'Paper',
    scheme: 'light',
    paper: '#FFFFFF',
    paperSunk: '#F8FAFC',
    ink: '#071836',
    inkSoft: '#475569',
    rule: '#D8DEE4',
    accent: '#D9B15F',
    accentInk: '#071836',
    themeColor: '#FFFFFF',
  },
  {
    id: 'sepia',
    label: 'Sepia',
    scheme: 'light',
    paper: '#F6F2E9',
    paperSunk: '#EDE7DA',
    ink: '#071836',
    inkSoft: '#4A5262',
    rule: '#D9D1C1',
    accent: '#D9B15F',
    accentInk: '#071836',
    themeColor: '#F6F2E9',
  },
  {
    id: 'night',
    label: 'Night',
    scheme: 'dark',
    paper: '#040B1A',
    paperSunk: '#081226',
    ink: '#E8EDF5',
    inkSoft: '#9AA7BE',
    rule: '#1D2A42',
    accent: '#D9B15F',
    accentInk: '#040B1A',
    themeColor: '#040B1A',
  },
];

/* ------------------------------------------------------------------ */
/* Domain records                                                      */
/* ------------------------------------------------------------------ */

export interface BookRecord {
  id: string;
  kind: 'epub' | 'pdf';
  title: string;
  author: string;
  coverBlob?: Blob;
  fileBlob: Blob;
  size: number;
  addedAt: number;
  lastOpenedAt: number;
  hash: string;
}

export interface Progress {
  bookId: string;
  cfi?: string;
  /** 0–1, as returned by epub.js `percentageFromCfi`. */
  percent: number;
  page?: number;
  updatedAt: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  /** EPUB CFI. Required by the contract; PDF bookmarks pass '' and set `page`. */
  cfi: string;
  page?: number;
  chapterLabel: string;
  excerpt: string;
  createdAt: number;
}

export interface Note {
  id: string;
  bookId: string;
  cfi?: string;
  page?: number;
  quote?: string;
  body: string;
  source: 'typed' | 'voice' | 'chat';
  /**
   * `bm_…` ids this note is linked to. Many-to-many is stored one-way here;
   * bookmark→notes is derived. Unknown or deleted ids are tolerated on read
   * and dropped on the next write. Capped at 32, deduped, trimmed. Optional:
   * rows written before links existed load without it.
   */
  bookmarkIds?: string[];
  /**
   * The Ask task that proposed this note, when `source === 'chat'`. Together
   * with `proposalId` it makes "Save" idempotent across remounts and reloads.
   * Optional: notes written before provenance existed load without it.
   */
  taskId?: string;
  /** The proposal card within `taskId` that produced this note. */
  proposalId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  /**
   * Artifact ids or citation labels that grounded this message. The same
   * array may hold `bm_…` bookmark ids and `note_…` note ids; an id that no
   * longer resolves is rendered as an inert "unavailable" chip.
   */
  refs?: string[];
  /** The agent task that produced this message, when it came from Ask. */
  taskId?: string;
  createdAt: number;
}

/* ------------------------------------------------------------------ */
/* Reader boundary                                                     */
/* ------------------------------------------------------------------ */

export interface ReaderLocation {
  cfi?: string;
  page?: number;
}

/**
 * The only surface the rail, appearance panel and chat may use to drive the
 * reader. Exposed by Phase 3 through a context provider; the rail must never
 * import the reader's internals.
 */
export interface ReaderHandle {
  goTo(loc: ReaderLocation): void | Promise<void>;
  getLocation(): ReaderLocation;
  applyAppearance(a: Appearance): void;
  /** May be loaded lazily from the rendition; always `await` it. */
  getChapterText(): string | Promise<string>;
}

export interface DictationState {
  supported: boolean;
  listening: boolean;
  /** Live, uncommitted text. Never persisted on its own. */
  interim: string;
  /** Committed text; the user still edits before saving the note. */
  final: string;
  /** One actionable sentence, or null when healthy. */
  error: string | null;
}
