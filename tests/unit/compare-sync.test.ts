import { describe, expect, it } from 'vitest';
import { CompareSyncStore } from '../../src/lib/compare/sync';
import type { ComparePaneHandle } from '../../src/lib/compare/types';

/**
 * A controllable pane. `goToFraction` returns a promise the test settles
 * manually, so an in-flight jump can be held open past the store's timestamp
 * guard — the 200% zoom case where a slow display outlasts `guardMs`.
 */
function makeHandle(id: string, initial: number) {
  let fraction = initial;
  const settleNext: Array<() => void> = [];
  const calls: number[] = [];

  const handle: ComparePaneHandle = {
    bookId: id,
    kind: 'epub',
    getFraction: () => fraction,
    isReady: () => true,
    getLabel: () => id,
    goToFraction: (target: number) => {
      calls.push(target);
      return new Promise<void>((resolve) => {
        settleNext.push(() => {
          fraction = target;
          resolve();
        });
      });
    },
  };

  return {
    handle,
    calls,
    setFraction: (value: number) => {
      fraction = value;
    },
    settleNext: () => {
      const settle = settleNext.shift();
      settle?.();
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('CompareSyncStore slow-jump echo guard', () => {
  it('does not let a follower outlast the guard and become the source', async () => {
    let clock = 0;
    const store = new CompareSyncStore({
      now: () => clock,
      guardMs: 2500,
    });

    const a = makeHandle('A', 0.1);
    const b = makeHandle('B', 0.1);

    store.setPanes([
      { id: 'A', follow: true },
      { id: 'B', follow: true },
    ]);
    store.setHandle('A', a.handle);
    store.setHandle('B', b.handle);

    // Seed both panes (first observation is never a broadcast).
    store.report('A');
    store.report('B');

    // User scrolls A to 0.5: B receives a jump and stays in flight.
    a.setFraction(0.5);
    store.report('A');
    expect(b.calls).toEqual([0.5]);

    // The slow display outlasts the fixed guard window.
    clock += 3000;

    // B is still midway: these fractions are far from the target. On the old
    // code the first sample drops `moved` (guard expired) and the second is
    // treated as a fresh user move, flipping the source to B and broadcasting
    // back to A.
    store.report('B', 0.2);
    store.report('B', 0.28);

    expect(store.getState().sourceId).toBe('A');
    expect(a.calls).toEqual([]);

    // Finish the display; the store must settle without extra broadcasts.
    b.settleNext();
    await flush();
    store.tick();
    await flush();

    expect(store.getState().sourceId).toBe('A');
    expect(a.calls).toEqual([]);
    expect(b.calls).toEqual([0.5]);
  });

  it('still syncs a follower with a fast jump', async () => {
    const clock = 0;
    const store = new CompareSyncStore({ now: () => clock, guardMs: 2500 });

    const a = makeHandle('A', 0.1);
    const b = makeHandle('B', 0.1);

    store.setPanes([
      { id: 'A', follow: true },
      { id: 'B', follow: true },
    ]);
    store.setHandle('A', a.handle);
    store.setHandle('B', b.handle);

    store.report('A');
    store.report('B');

    a.setFraction(0.6);
    store.report('A');

    expect(b.calls).toEqual([0.6]);
    expect(store.getState().sourceId).toBe('A');
    expect(store.getState().lastFraction).toBeCloseTo(0.6);

    // A quick display resolves immediately; the follower lands on target and
    // its echo is absorbed.
    b.settleNext();
    await flush();
    store.tick();

    expect(store.getState().sourceId).toBe('A');
    expect(b.handle.getFraction()).toBeCloseTo(0.6);
    expect(store.report('B')).toBeNull();
  });
});
