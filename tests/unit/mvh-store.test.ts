/**
 * Local MVH store: one IndexedDB settings row, offline persistence and the
 * first-run profile lifecycle. No network or account is involved.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { clear, get } from '../../src/lib/db';
import {
  MVH_STATE_KEY,
  getMvhSnapshot,
  getMvhSummary,
  loadMvh,
  recordMvhProgress,
  resetMvhStoreForTests,
  saveMvhProfile,
} from '../../src/lib/mvh/store';
import { localDayKey } from '../../src/lib/mvh/habit';

beforeEach(async () => {
  await clear('settings');
  await resetMvhStoreForTests();
});

describe('local MVH store', () => {
  it('starts anonymous, onboarded=false, and persists the profile after setup', async () => {
    const loaded = await loadMvh();
    expect(loaded.loaded).toBe(true);
    expect(loaded.state.profile.onboarded).toBe(false);

    const saved = await saveMvhProfile({
      floorPages: 6,
      targetPages: 14,
      reminderWindow: '07:30',
      onboarded: true,
    });
    expect(saved.state.profile).toEqual({
      floorPages: 6,
      targetPages: 14,
      reminderWindow: '07:30',
      onboarded: true,
    });
    expect(saved.state.profile.onboarded).toBe(true);

    const row = await get('settings', MVH_STATE_KEY);
    expect(row?.value).toMatchObject({
      profile: { floorPages: 6, targetPages: 14, reminderWindow: '07:30', onboarded: true },
    });
  });

  it('records normalized pages locally and restores them after a fresh load', async () => {
    const now = Date.now();
    await loadMvh();
    await recordMvhProgress({
      bookId: 'pdf-1',
      format: 'pdf',
      progress: 1 / 100,
      totalPages: 100,
      at: now,
    });
    await recordMvhProgress({
      bookId: 'pdf-1',
      format: 'pdf',
      progress: 2 / 100,
      totalPages: 100,
      at: now,
    });

    const before = getMvhSnapshot().state;
    expect(before.today.dayKey).toBe(localDayKey(now));
    expect(before.today.pagesRead).toBeCloseTo(1, 5);

    await resetMvhStoreForTests();
    const reloaded = await loadMvh();
    expect(reloaded.loaded).toBe(true);
    expect(reloaded.state.today.pagesRead).toBeCloseTo(1, 5);
    expect(reloaded.state.books['pdf-1'].highWater).toBeCloseTo(0.02, 5);
  });

  it('persists a floor milestone and exposes the updated summary', async () => {
    const now = Date.now();
    await saveMvhProfile({ floorPages: 2, targetPages: 2, onboarded: true });
    await recordMvhProgress({
      bookId: 'pdf-1',
      format: 'pdf',
      progress: 1 / 10,
      totalPages: 10,
      at: now,
    });
    await recordMvhProgress({
      bookId: 'pdf-1',
      format: 'pdf',
      progress: 2 / 10,
      totalPages: 10,
      at: now,
    });
    await recordMvhProgress({
      bookId: 'pdf-1',
      format: 'pdf',
      progress: 3 / 10,
      totalPages: 10,
      at: now,
    });

    const summary = getMvhSummary(now);
    expect(summary.pagesToday).toBeCloseTo(2, 5);
    expect(summary.floorMet).toBe(true);
    expect(summary.targetMet).toBe(true);
    expect(summary.streak).toBe(1);
  });
});
