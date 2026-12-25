/**
 * Pure MVH habit rules: normalization, local day keys, streak state,
 * milestones and the state transition applied for each reading progress event.
 *
 * No IndexedDB, DOM, locale or clock reads at module scope. Callers pass
 * `now`/`at` so tests can pin midnight and DST boundaries.
 */
import {
  DEFAULT_MVH_FLOOR_PAGES,
  DEFAULT_MVH_REMINDER_WINDOW,
  DEFAULT_MVH_TARGET_PAGES,
  MVH_FALLBACK_BOOK_WORDS,
  MVH_MAX_EPUB_STEP_PAGES,
  MVH_MAX_PDF_STEP_PAGES,
  MVH_WORDS_PER_PAGE,
  type MvhBookFormat,
  type MvhBookProgress,
  type MvhDay,
  type MvhProfile,
  type MvhProgressEvent,
  type MvhProgressResult,
  type MvhState,
  type MvhStreak,
  type MvhSummary,
} from './types';

const EPSILON = 1e-6;
const MIN_FLOOR_PAGES = 1;
const MAX_FLOOR_PAGES = 100;
const MIN_TARGET_PAGES = 1;
const MAX_TARGET_PAGES = 500;
const REMINDER_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function integerInRange(value: unknown, fallback: number, min: number, max: number): number {
  const number = finiteNumber(value);
  if (number === null) return fallback;
  return clamp(Math.round(number), min, max);
}

function roundPages(value: number): number {
  return Math.round(Math.max(0, value) * 1000) / 1000;
}

/* ------------------------------------------------------------------ */
/* Local calendar days                                                 */
/* ------------------------------------------------------------------ */

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Local-timezone day key. The habit resets at the reader's midnight. */
export function localDayKey(at: number = Date.now()): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function isDayKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DAY_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/** Previous local calendar day, computed on UTC components to survive DST. */
export function previousDayKey(dayKey: string): string {
  if (!isDayKey(dayKey)) return dayKey;
  const [year, month, day] = dayKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day - 1));
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/* ------------------------------------------------------------------ */
/* Profile                                                             */
/* ------------------------------------------------------------------ */

export const DEFAULT_MVH_PROFILE: MvhProfile = Object.freeze({
  floorPages: DEFAULT_MVH_FLOOR_PAGES,
  targetPages: DEFAULT_MVH_TARGET_PAGES,
  reminderWindow: DEFAULT_MVH_REMINDER_WINDOW,
  onboarded: false,
});

export function normalizeReminderWindow(value: unknown): string {
  return typeof value === 'string' && REMINDER_PATTERN.test(value)
    ? value
    : DEFAULT_MVH_REMINDER_WINDOW;
}

/** Clamp every field and keep the standard target at or above the floor. */
export function normalizeProfile(raw: unknown): MvhProfile {
  if (!isRecord(raw)) return { ...DEFAULT_MVH_PROFILE };

  const floorPages = integerInRange(
    raw.floorPages,
    DEFAULT_MVH_FLOOR_PAGES,
    MIN_FLOOR_PAGES,
    MAX_FLOOR_PAGES,
  );
  const targetPages = Math.max(
    floorPages,
    integerInRange(
      raw.targetPages,
      DEFAULT_MVH_TARGET_PAGES,
      MIN_TARGET_PAGES,
      MAX_TARGET_PAGES,
    ),
  );

  return {
    floorPages,
    targetPages,
    reminderWindow: normalizeReminderWindow(raw.reminderWindow),
    onboarded: raw.onboarded === true,
  };
}

/* ------------------------------------------------------------------ */
/* State normalization                                                 */
/* ------------------------------------------------------------------ */

function emptyDay(dayKey: string): MvhDay {
  return { dayKey, pagesRead: 0, pagesByBook: {} };
}

function normalizeBookProgress(raw: unknown, now: number): MvhBookProgress | null {
  if (!isRecord(raw)) return null;
  if (raw.format !== 'epub' && raw.format !== 'pdf') return null;
  const last = finiteNumber(raw.lastProgress);
  const high = finiteNumber(raw.highWater);
  if (last === null || high === null) return null;

  const format: MvhBookFormat = raw.format;
  const lastProgress = clamp(last, 0, 1);
  const highWater = clamp(Math.max(high, lastProgress), 0, 1);
  const totalWords = finiteNumber(raw.totalWords);
  const totalPages = finiteNumber(raw.totalPages);
  const updatedAt = finiteNumber(raw.updatedAt) ?? now;

  return {
    format,
    lastProgress,
    highWater,
    ...(totalWords !== null && totalWords > 0 ? { totalWords } : {}),
    ...(totalPages !== null && totalPages > 0 ? { totalPages } : {}),
    updatedAt,
  };
}

function normalizeDay(raw: unknown, fallbackDay: string): MvhDay {
  if (!isRecord(raw) || !isDayKey(raw.dayKey)) return emptyDay(fallbackDay);
  const pagesRead = roundPages(Math.max(0, finiteNumber(raw.pagesRead) ?? 0));
  const pagesByBook: Record<string, number> = {};
  if (isRecord(raw.pagesByBook)) {
    for (const [bookId, value] of Object.entries(raw.pagesByBook)) {
      const pages = finiteNumber(value);
      if (bookId && pages !== null && pages > 0) {
        pagesByBook[bookId] = roundPages(pages);
      }
    }
  }
  return { dayKey: raw.dayKey, pagesRead, pagesByBook };
}

function normalizeStreak(raw: unknown, fallbackDay: string): MvhStreak {
  if (!isRecord(raw)) {
    return { count: 0, best: 0, lastCompletedDay: null };
  }
  const count = Math.max(0, Math.floor(finiteNumber(raw.count) ?? 0));
  const best = Math.max(count, Math.floor(finiteNumber(raw.best) ?? 0));
  const lastCompletedDay =
    isDayKey(raw.lastCompletedDay) && raw.lastCompletedDay <= fallbackDay
      ? raw.lastCompletedDay
      : null;
  return { count, best, lastCompletedDay };
}

/** Default state for a fresh local profile. */
export function createMvhState(now: number = Date.now()): MvhState {
  return {
    version: 1,
    profile: { ...DEFAULT_MVH_PROFILE },
    today: emptyDay(localDayKey(now)),
    streak: { count: 0, best: 0, lastCompletedDay: null },
    books: {},
    updatedAt: now,
  };
}

/**
 * Validate a stored row and roll the daily ledger to the current local day.
 * A malformed or future-day row fails closed to sensible defaults; a past day
 * keeps the streak fields and starts a fresh today.
 */
export function normalizeMvhState(raw: unknown, now: number = Date.now()): MvhState {
  const dayKey = localDayKey(now);
  if (!isRecord(raw)) return createMvhState(now);

  const profile = normalizeProfile(raw.profile);
  const today = normalizeDay(raw.today, dayKey);
  const streak = normalizeStreak(raw.streak, dayKey);
  const books: Record<string, MvhBookProgress> = {};

  if (isRecord(raw.books)) {
    for (const [bookId, value] of Object.entries(raw.books)) {
      if (!bookId) continue;
      const normalized = normalizeBookProgress(value, now);
      if (normalized) books[bookId] = normalized;
    }
  }

  return {
    version: 1,
    profile,
    today: today.dayKey === dayKey ? today : emptyDay(dayKey),
    streak,
    books,
    updatedAt: finiteNumber(raw.updatedAt) ?? now,
  };
}

/* ------------------------------------------------------------------ */
/* Derived summary                                                     */
/* ------------------------------------------------------------------ */

/**
 * Effective chain length for the current day:
 * - completed today: the stored count;
 * - completed yesterday only: the stored count is still alive but pending;
 * - missed yesterday: 0.
 */
export function effectiveStreak(streak: MvhStreak, todayKey: string): {
  count: number;
  pending: boolean;
} {
  if (!streak.lastCompletedDay || streak.count <= 0) {
    return { count: 0, pending: false };
  }
  if (streak.lastCompletedDay === todayKey) {
    return { count: streak.count, pending: false };
  }
  if (streak.lastCompletedDay === previousDayKey(todayKey)) {
    return { count: streak.count, pending: true };
  }
  return { count: 0, pending: false };
}

export function summarizeMvh(state: MvhState, now: number = Date.now()): MvhSummary {
  const dayKey = localDayKey(now);
  const today = state.today.dayKey === dayKey ? state.today : emptyDay(dayKey);
  const pagesToday = roundPages(today.pagesRead);
  const { floorPages, targetPages } = state.profile;
  const { count: streak, pending } = effectiveStreak(state.streak, dayKey);

  return {
    dayKey,
    onboarded: state.profile.onboarded,
    floorPages,
    targetPages,
    reminderWindow: state.profile.reminderWindow,
    pagesToday,
    pagesTodayWhole: Math.floor(pagesToday + EPSILON),
    remainingFloor: Math.max(0, roundPages(floorPages - pagesToday)),
    remainingTarget: Math.max(0, roundPages(targetPages - pagesToday)),
    floorMet: pagesToday + EPSILON >= floorPages,
    targetMet: pagesToday + EPSILON >= targetPages,
    streak,
    bestStreak: state.streak.best,
    streakPendingToday: pending,
  };
}

/* ------------------------------------------------------------------ */
/* Reading progress → normalized pages                                 */
/* ------------------------------------------------------------------ */

function normalizeProgress(value: unknown): number {
  const number = finiteNumber(value);
  if (number === null || number <= 0) return 0;
  if (number >= 1) return 1;
  return number;
}

function deltaPagesFor(
  format: MvhBookFormat,
  delta: number,
  totalWords: number | undefined,
  totalPages: number | undefined,
): number {
  if (format === 'pdf') {
    const pages = totalPages && totalPages > 0 ? totalPages : 1;
    return Math.max(0, delta * pages);
  }
  const words = totalWords && totalWords > 0 ? totalWords : MVH_FALLBACK_BOOK_WORDS;
  return Math.max(0, (delta * words) / MVH_WORDS_PER_PAGE);
}

function mergeBook(
  previous: MvhBookProgress | undefined,
  event: MvhProgressEvent,
  progress: number,
  at: number,
): MvhBookProgress {
  const totalWords =
    event.totalWords && event.totalWords > 0
      ? event.totalWords
      : previous?.totalWords;
  const totalPages =
    event.totalPages && event.totalPages > 0
      ? event.totalPages
      : previous?.totalPages;

  return {
    format: event.format,
    lastProgress: progress,
    highWater: previous?.highWater ?? progress,
    ...(totalWords ? { totalWords } : {}),
    ...(totalPages ? { totalPages } : {}),
    updatedAt: at,
  };
}

function nextStreak(
  streak: MvhStreak,
  todayKey: string,
  floorJustMet: boolean,
): MvhStreak {
  if (!floorJustMet) return streak;
  const continues = streak.lastCompletedDay === previousDayKey(todayKey);
  const count = continues ? streak.count + 1 : 1;
  return {
    count,
    best: Math.max(streak.best, count),
    lastCompletedDay: todayKey,
  };
}

/**
 * Apply one reading-progress report.
 *
 * The rules in one place:
 * - a first observation seeds both cursor and high-water mark (no pages);
 * - re-reading/backtracking never counts or subtracts;
 * - forward reading only counts above the high-water mark;
 * - a jump advances the cursor/high-water mark but counts zero pages;
 * - crossing the floor/day starts or extends the streak, and emits milestones.
 */
export function applyProgress(
  current: MvhState,
  event: MvhProgressEvent,
  at: number = event.at ?? Date.now(),
): MvhProgressResult {
  if (!event.bookId) {
    return {
      state: current,
      addedPages: 0,
      floorUnlocked: false,
      targetUnlocked: false,
      jumped: false,
    };
  }

  const now = Number.isFinite(at) ? at : Date.now();
  const normalized = normalizeMvhState(current, now);
  const progress = normalizeProgress(event.progress);
  const mode = event.mode ?? 'advance';
  const previous = normalized.books[event.bookId];
  const baseBook = mergeBook(previous, event, progress, now);
  let book: MvhBookProgress = baseBook;
  let addedPages = 0;
  let jumped = false;

  if (mode === 'observe') {
    // Resume/reopen: move the cursor only; never turn prior pages into habit
    // credit and never move the high-water mark forward without reading.
    book = {
      ...baseBook,
      lastProgress: progress,
      highWater: previous?.highWater ?? progress,
    };
  } else if (mode === 'jump') {
    book = {
      ...baseBook,
      lastProgress: progress,
      highWater: Math.max(previous?.highWater ?? progress, progress),
    };
    jumped = previous !== undefined;
  } else if (!previous) {
    book = { ...baseBook, lastProgress: progress, highWater: progress };
  } else {
    const delta = progress - previous.lastProgress;
    if (delta > EPSILON) {
      const rawPages = deltaPagesFor(
        event.format,
        delta,
        baseBook.totalWords,
        baseBook.totalPages,
      );
      const maxStep =
        event.format === 'pdf'
          ? MVH_MAX_PDF_STEP_PAGES
          : MVH_MAX_EPUB_STEP_PAGES;

      if (rawPages > maxStep) {
        // TOC, page-input, citation or chapter link: update the cursor so the
        // next normal turn counts from here, but skip the jumped pages.
        jumped = true;
        book = {
          ...baseBook,
          lastProgress: progress,
          highWater: Math.max(previous.highWater, progress),
        };
      } else {
        const countedFrom = Math.max(previous.highWater, previous.lastProgress);
        const countable = progress > countedFrom + EPSILON ? progress - countedFrom : 0;
        addedPages = roundPages(
          deltaPagesFor(
            event.format,
            countable,
            baseBook.totalWords,
            baseBook.totalPages,
          ),
        );
        book = {
          ...baseBook,
          lastProgress: progress,
          highWater: Math.max(previous.highWater, progress),
        };
      }
    } else {
      // Backtracking or a duplicate relocation: only move the cursor.
      book = {
        ...baseBook,
        lastProgress: progress,
        highWater: previous.highWater,
      };
    }
  }

  const dayKey = localDayKey(now);
  const today = normalized.today.dayKey === dayKey
    ? normalized.today
    : emptyDay(dayKey);

  const pagesBefore = today.pagesRead;
  const nextPages = roundPages(pagesBefore + addedPages);
  const floorJustMet =
    pagesBefore + EPSILON < normalized.profile.floorPages &&
    nextPages + EPSILON >= normalized.profile.floorPages;
  const targetJustMet =
    pagesBefore + EPSILON < normalized.profile.targetPages &&
    nextPages + EPSILON >= normalized.profile.targetPages;

  const floorUnlocked = addedPages > 0 && floorJustMet;
  const targetUnlocked = addedPages > 0 && targetJustMet;

  const nextToday: MvhDay = {
    dayKey,
    pagesRead: nextPages,
    pagesByBook:
      addedPages > 0
        ? {
            ...today.pagesByBook,
            [event.bookId]: roundPages(
              (today.pagesByBook[event.bookId] ?? 0) + addedPages,
            ),
          }
        : today.pagesByBook,
  };

  const state: MvhState = {
    ...normalized,
    today: nextToday,
    streak: nextStreak(normalized.streak, dayKey, floorUnlocked),
    books: { ...normalized.books, [event.bookId]: book },
    updatedAt: now,
  };

  return { state, addedPages, floorUnlocked, targetUnlocked, jumped };
}
