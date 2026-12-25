/**
 * Pure MVH rules: normalized pages, jumps/backtracking, local days, streak
 * continuity and milestone transitions. All times are local midday to keep the
 * calendar day stable in any test timezone.
 */
import { describe, expect, it } from 'vitest';
import {
  applyProgress,
  createMvhState,
  effectiveStreak,
  localDayKey,
  normalizeMvhState,
  normalizeProfile,
  previousDayKey,
  summarizeMvh,
} from '../../src/lib/mvh';

function at(year: number, month: number, day: number, hour = 12): number {
  return new Date(year, month - 1, day, hour, 0, 0, 0).getTime();
}

function epubEvent(progress: number, atMs: number, totalWords = 27_500) {
  return {
    bookId: 'book-1',
    format: 'epub' as const,
    progress,
    totalWords,
    at: atMs,
  };
}

function pdfEvent(page: number, totalPages: number, atMs: number) {
  return {
    bookId: 'pdf-1',
    format: 'pdf' as const,
    progress: page / totalPages,
    totalPages,
    at: atMs,
  };
}

describe('MVH profile and state normalization', () => {
  it('clamps a profile and keeps the target at or above the floor', () => {
    expect(normalizeProfile({ floorPages: 0, targetPages: 0, reminderWindow: '99:99' })).toEqual({
      floorPages: 1,
      targetPages: 1,
      reminderWindow: '20:00',
      onboarded: false,
    });
    expect(
      normalizeProfile({ floorPages: 12, targetPages: 8, reminderWindow: '07:30', onboarded: true }),
    ).toEqual({
      floorPages: 12,
      targetPages: 12,
      reminderWindow: '07:30',
      onboarded: true,
    });
  });

  it('normalizes malformed rows and rolls the day without losing the streak fields', () => {
    const day1 = localDayKey(at(2026, 1, 1));
    const day2 = localDayKey(at(2026, 1, 2));
    const state = normalizeMvhState(
      {
        profile: { floorPages: 5, targetPages: 12, reminderWindow: '20:00', onboarded: true },
        today: { dayKey: day1, pagesRead: 5, pagesByBook: { 'book-1': 5 } },
        streak: { count: 1, best: 1, lastCompletedDay: day1 },
        books: {
          'book-1': {
            format: 'epub',
            lastProgress: 0.2,
            highWater: 0.2,
            totalWords: 27_500,
            updatedAt: at(2026, 1, 1),
          },
        },
        updatedAt: at(2026, 1, 1),
      },
      at(2026, 1, 2),
    );
    expect(state.today.dayKey).toBe(day2);
    expect(state.today.pagesRead).toBe(0);
    expect(state.streak.lastCompletedDay).toBe(day1);
    expect(summarizeMvh(state, at(2026, 1, 2)).streak).toBe(1);
    expect(summarizeMvh(state, at(2026, 1, 2)).streakPendingToday).toBe(true);
  });

  it('handles month boundaries for previous local day', () => {
    expect(previousDayKey('2026-03-01')).toBe('2026-02-28');
    expect(previousDayKey('2024-03-01')).toBe('2024-02-29');
    expect(previousDayKey('2026-01-01')).toBe('2025-12-31');
  });
});

describe('normalized page accounting', () => {
  it('seeds on first observation without counting previously saved position', () => {
    const now = at(2026, 1, 1);
    const first = applyProgress(createMvhState(now), epubEvent(0.4, now), now);
    expect(first.addedPages).toBe(0);
    expect(first.state.today.pagesRead).toBe(0);
    expect(first.state.books['book-1'].highWater).toBe(0.4);
  });

  it('counts forward words in 275-word pages and ignores rereads', () => {
    const now = at(2026, 1, 1);
    let state = createMvhState(now);
    state = applyProgress(state, epubEvent(0.01, now), now).state; // seed at 1%
    const forward = applyProgress(state, epubEvent(0.02, now), now); // +1% of 100 pages
    expect(forward.addedPages).toBeCloseTo(1, 5);
    state = forward.state;

    const backward = applyProgress(state, epubEvent(0.005, now), now);
    expect(backward.addedPages).toBe(0);
    const again = applyProgress(backward.state, epubEvent(0.02, now), now);
    expect(again.addedPages).toBe(0);
    const beyond = applyProgress(again.state, epubEvent(0.03, now), now);
    expect(beyond.addedPages).toBeCloseTo(1, 5);
  });

  it('does not count a TOC/citation jump, then counts from the new high-water mark', () => {
    const now = at(2026, 1, 1);
    let state = applyProgress(createMvhState(now), epubEvent(0.01, now), now).state;
    const jump = applyProgress(state, epubEvent(0.5, now), now);
    expect(jump.jumped).toBe(true);
    expect(jump.addedPages).toBe(0);
    state = jump.state;
    expect(state.books['book-1'].highWater).toBe(0.5);

    const next = applyProgress(state, epubEvent(0.51, now), now);
    expect(next.addedPages).toBeCloseTo(1, 5);
  });

  it('counts PDF real pages, rejects page-input/TOC jumps and does not double count', () => {
    const now = at(2026, 1, 1);
    let state = createMvhState(now);
    state = applyProgress(state, pdfEvent(1, 100, now), now).state; // seed at page 1
    const next = applyProgress(state, pdfEvent(2, 100, now), now);
    expect(next.addedPages).toBeCloseTo(1, 5);
    state = next.state;

    const jump = applyProgress(state, pdfEvent(40, 100, now), now);
    expect(jump.jumped).toBe(true);
    expect(jump.addedPages).toBe(0);
    state = jump.state;

    const afterJump = applyProgress(state, pdfEvent(41, 100, now), now);
    expect(afterJump.addedPages).toBeCloseTo(1, 5);
    state = afterJump.state;

    const back = applyProgress(state, pdfEvent(30, 100, now), now);
    expect(back.addedPages).toBe(0);
    const reForward = applyProgress(back.state, pdfEvent(41, 100, now), now);
    expect(reForward.addedPages).toBe(0);
  });

  it('does not count skipped pages in jump/observe modes', () => {
    const now = at(2026, 1, 1);
    let state = applyProgress(createMvhState(now), epubEvent(0.1, now), now).state;
    const jumped = applyProgress(
      state,
      { ...epubEvent(0.8, now), mode: 'jump' },
      now,
    );
    expect(jumped.addedPages).toBe(0);
    state = jumped.state;
    expect(state.books['book-1'].highWater).toBe(0.8);

    const observed = applyProgress(
      state,
      { ...epubEvent(0.85, now), mode: 'observe' },
      now,
    );
    expect(observed.addedPages).toBe(0);
    expect(observed.state.books['book-1'].lastProgress).toBe(0.85);
  });
});

describe('floor, target, streak and milestones', () => {
  it('unlocks floor once, then target once, and extends the streak next day', () => {
    const day1 = at(2026, 1, 1);
    let state = createMvhState(day1);
    state = applyProgress(state, pdfEvent(1, 100, day1), day1).state;

    let floorUnlocked = false;
    let targetUnlocked = false;
    for (let page = 2; page <= 13; page += 1) {
      const result = applyProgress(state, pdfEvent(page, 100, day1), day1);
      floorUnlocked ||= result.floorUnlocked;
      targetUnlocked ||= result.targetUnlocked;
      state = result.state;
      if (page === 6) expect(result.floorUnlocked).toBe(true);
      if (page === 13) expect(result.targetUnlocked).toBe(true);
    }
    expect(floorUnlocked).toBe(true);
    expect(targetUnlocked).toBe(true);
    expect(state.today.pagesRead).toBeCloseTo(12, 5); // page 1 seeded, pages 2..13 counted
    expect(summarizeMvh(state, day1).floorMet).toBe(true);
    expect(summarizeMvh(state, day1).streak).toBe(1);

    // A duplicate page report after the target must not fire the milestone again.
    const duplicate = applyProgress(state, pdfEvent(13, 100, day1), day1);
    expect(duplicate.addedPages).toBe(0);
    expect(duplicate.floorUnlocked).toBe(false);
    expect(duplicate.targetUnlocked).toBe(false);

    const day2 = at(2026, 1, 2);
    state = applyProgress(state, pdfEvent(14, 100, day2), day2).state; // seed day2
    for (let page = 15; page <= 19; page += 1) {
      state = applyProgress(state, pdfEvent(page, 100, day2), day2).state;
    }
    const summary = summarizeMvh(state, day2);
    expect(summary.pagesToday).toBeCloseTo(6, 5);
    expect(summary.streak).toBe(2);
    expect(summary.floorMet).toBe(true);
  });

  it('breaks the chain after a missed day and restarts at one', () => {
    const day1 = at(2026, 1, 1);
    const day3 = at(2026, 1, 3);
    let state = createMvhState(day1);
    state = applyProgress(state, pdfEvent(1, 100, day1), day1).state;
    for (let page = 2; page <= 6; page += 1) {
      state = applyProgress(state, pdfEvent(page, 100, day1), day1).state;
    }
    expect(summarizeMvh(state, day1).streak).toBe(1);
    expect(effectiveStreak(state.streak, localDayKey(day3))).toEqual({
      count: 0,
      pending: false,
    });

    state = applyProgress(state, pdfEvent(7, 100, day3), day3).state; // seed
    for (let page = 8; page <= 12; page += 1) {
      state = applyProgress(state, pdfEvent(page, 100, day3), day3).state;
    }
    expect(summarizeMvh(state, day3).streak).toBe(1);
  });
});
