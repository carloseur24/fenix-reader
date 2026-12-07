import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RAIL_COLLAPSED_EVENT,
  isRailCollapsed,
  setRailCollapsed,
  subscribeRailCollapsed,
  toggleRailCollapsed,
} from '../../src/lib/rail-collapse';
import { RAIL_COLLAPSED_STORAGE_KEY } from '../../src/lib/contracts';

beforeEach(() => {
  document.documentElement.className = '';
  localStorage.clear();
});

describe('rail collapse state', () => {
  it('writes the class, stores the flag and notifies once', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeRailCollapsed(listener);

    expect(isRailCollapsed()).toBe(false);

    setRailCollapsed(true);

    expect(isRailCollapsed()).toBe(true);
    expect(document.documentElement.classList.contains('rail-collapsed')).toBe(true);
    expect(localStorage.getItem(RAIL_COLLAPSED_STORAGE_KEY)).toBe('1');
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    setRailCollapsed(false);

    expect(isRailCollapsed()).toBe(false);
    expect(localStorage.getItem(RAIL_COLLAPSED_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.classList.contains('rail-collapsed')).toBe(false);
    // Unsubscribed: the listener must not see writes after cleanup.
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('is a no-op when the state already matches', () => {
    setRailCollapsed(true);
    const listener = vi.fn();
    const unsubscribe = subscribeRailCollapsed(listener);

    setRailCollapsed(true);

    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('toggles both ways and announces the resulting state', () => {
    const seen: boolean[] = [];
    const onEvent = (event: Event) => {
      seen.push((event as CustomEvent<{ collapsed: boolean }>).detail.collapsed);
    };
    document.documentElement.addEventListener(RAIL_COLLAPSED_EVENT, onEvent);

    toggleRailCollapsed();
    expect(isRailCollapsed()).toBe(true);
    toggleRailCollapsed();
    expect(isRailCollapsed()).toBe(false);

    document.documentElement.removeEventListener(RAIL_COLLAPSED_EVENT, onEvent);
    expect(seen).toEqual([true, false]);
  });
});
