/**
 * Local-first MVH (Minimum Viable Habit) domain types.
 *
 * Everything here is device-local: a reading habit profile, per-day page
 * totals and per-book high-water marks. No account, network, AI or billing
 * dependency belongs in this module or any importer of it.
 */

export type MvhBookFormat = 'epub' | 'pdf';

/** Defaults from the retention handoff: 5-page floor, 12-page standard target. */
export const DEFAULT_MVH_FLOOR_PAGES = 5;
export const DEFAULT_MVH_TARGET_PAGES = 12;
export const DEFAULT_MVH_REMINDER_WINDOW = '20:00';

/** Reflowable formats normalize words into pages; PDFs count real pages. */
export const MVH_WORDS_PER_PAGE = 275;

/**
 * A normal page turn in EPUB can cover a couple of normalized pages on a large
 * screen; a TOC/citation jump is far larger. PDFs count two-page spreads.
 */
export const MVH_MAX_EPUB_STEP_PAGES = 5;
export const MVH_MAX_PDF_STEP_PAGES = 2;

/**
 * Fallback only for an older book whose `library:stats:<id>` row is missing.
 * New imports and Markdown/web conversions already persist a word estimate.
 */
export const MVH_FALLBACK_BOOK_WORDS = 60_000;

export interface MvhProfile {
  /** Minimum pages/day that protects the chain. */
  floorPages: number;
  /** Soft daily target shown beside the floor. */
  targetPages: number;
  /** Local `HH:MM` preferred reminder time; stored now for later push/email. */
  reminderWindow: string;
  /** True once the reader saved or skipped the first-run setup. */
  onboarded: boolean;
}

export interface MvhDay {
  /** Local calendar day, `YYYY-MM-DD`. */
  dayKey: string;
  /** Precise accumulated normalized pages for the day. */
  pagesRead: number;
  /** Pages read by book id today, for future breakdown/sync. */
  pagesByBook: Record<string, number>;
}

export interface MvhBookProgress {
  format: MvhBookFormat;
  /** Last observed content position, 0..1 (PDF: page / totalPages). */
  lastProgress: number;
  /** Furthest counted position. Prevents double-counting rereads. */
  highWater: number;
  /** Word estimate for reflowable books, when known. */
  totalWords?: number;
  /** Real page count for PDFs, when known. */
  totalPages?: number;
  updatedAt: number;
}

export interface MvhStreak {
  /** Consecutive completed floor days as of `lastCompletedDay`. */
  count: number;
  best: number;
  lastCompletedDay: string | null;
}

export interface MvhState {
  version: 1;
  profile: MvhProfile;
  today: MvhDay;
  streak: MvhStreak;
  books: Record<string, MvhBookProgress>;
  updatedAt: number;
}

export interface MvhSnapshot {
  readonly loaded: boolean;
  readonly state: MvhState;
}

export interface MvhSummary {
  readonly dayKey: string;
  readonly onboarded: boolean;
  readonly floorPages: number;
  readonly targetPages: number;
  readonly reminderWindow: string;
  readonly pagesToday: number;
  readonly pagesTodayWhole: number;
  readonly remainingFloor: number;
  readonly remainingTarget: number;
  readonly floorMet: boolean;
  readonly targetMet: boolean;
  /** 0 when the chain is broken; otherwise the active/pending chain length. */
  readonly streak: number;
  readonly bestStreak: number;
  /** True when yesterday was completed but today has not reached the floor yet. */
  readonly streakPendingToday: boolean;
}

export interface MvhProgressEvent {
  bookId: string;
  format: MvhBookFormat;
  /** 0..1 content position; PDFs should use page / totalPages. */
  progress: number;
  totalWords?: number;
  totalPages?: number;
  at?: number;
  /**
   * `advance` counts forward reading; `jump` moves the cursor/high-water mark
   * without counting skipped pages; `observe` only seeds/resumes the cursor.
   */
  mode?: 'advance' | 'jump' | 'observe';
}

export interface MvhProgressResult {
  state: MvhState;
  addedPages: number;
  floorUnlocked: boolean;
  targetUnlocked: boolean;
  jumped: boolean;
}

export interface MvhMilestoneDetail {
  kind: 'floor' | 'target';
  dayKey: string;
  pagesRead: number;
  floorPages: number;
  targetPages: number;
  streak: number;
}
