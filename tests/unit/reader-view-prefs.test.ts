/**
 * Shared reader layout preferences.
 *
 * The important regression is the legacy row: before direction and flow were
 * independent, `{ flow: 'vertical' }` meant "continuous vertical scroll".
 * Reading it as a fixed horizontal page would silently reset the reader.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { clear, get, put } from '../../src/lib/db';
import {
  DEFAULT_VIEW_PREFS,
  VIEW_PREFS_KEY,
  getViewPrefs,
  loadViewPrefs,
  normalizeViewPrefs,
  saveViewPrefs,
} from '../../src/lib/reader/view-prefs';

beforeEach(async () => {
  await clear('settings');
  await saveViewPrefs(DEFAULT_VIEW_PREFS);
});

describe('normalizeViewPrefs', () => {
  it('reads the current shape and clamps every field', () => {
    expect(
      normalizeViewPrefs({ direction: 'vertical', flow: 'continuous', spread: 2 }),
    ).toEqual({ direction: 'vertical', flow: 'continuous', spread: 2 });
    expect(normalizeViewPrefs({ direction: 'sideways', flow: 'pages', spread: '3' })).toEqual(
      DEFAULT_VIEW_PREFS,
    );
    expect(normalizeViewPrefs(null)).toEqual(DEFAULT_VIEW_PREFS);
    expect(normalizeViewPrefs('{broken')).toEqual(DEFAULT_VIEW_PREFS);
  });

  it('maps the legacy horizontal/vertical flow to the new fields', () => {
    expect(normalizeViewPrefs({ flow: 'horizontal', spread: 1 })).toEqual({
      direction: 'horizontal',
      flow: 'fixed',
      spread: 1,
    });
    expect(normalizeViewPrefs({ flow: 'vertical', spread: 2 })).toEqual({
      direction: 'vertical',
      flow: 'continuous',
      spread: 2,
    });
  });

  it('accepts a JSON string, which older settings rows may store', () => {
    expect(normalizeViewPrefs('{"flow":"vertical","spread":"2"}')).toEqual({
      direction: 'vertical',
      flow: 'continuous',
      spread: 2,
    });
  });
});

describe('view preference store', () => {
  it('merges a partial save and exposes it synchronously', async () => {
    const saved = await saveViewPrefs({ direction: 'vertical' });
    expect(saved).toEqual({ ...DEFAULT_VIEW_PREFS, direction: 'vertical' });
    expect(getViewPrefs()).toEqual(saved);
  });

  it('persists under one key and restores it on load', async () => {
    await saveViewPrefs({ direction: 'vertical', flow: 'continuous', spread: 2 });
    const row = await get('settings', VIEW_PREFS_KEY);
    expect(row?.value).toEqual({ direction: 'vertical', flow: 'continuous', spread: 2 });

    // Simulate a fresh page: overwrite the snapshot with defaults, then load.
    await saveViewPrefs(DEFAULT_VIEW_PREFS);
    await put('settings', {
      key: VIEW_PREFS_KEY,
      value: { direction: 'vertical', flow: 'continuous', spread: 2 },
      updatedAt: Date.now(),
    });
    expect(await loadViewPrefs()).toEqual({
      direction: 'vertical',
      flow: 'continuous',
      spread: 2,
    });
  });

  it('loads a legacy row without resetting the reader', async () => {
    await put('settings', {
      key: VIEW_PREFS_KEY,
      value: { flow: 'vertical', spread: 1 },
      updatedAt: Date.now(),
    });
    expect(await loadViewPrefs()).toEqual({
      direction: 'vertical',
      flow: 'continuous',
      spread: 1,
    });
  });
});
