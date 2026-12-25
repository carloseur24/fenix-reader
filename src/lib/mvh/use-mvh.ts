/**
 * React binding for the local MVH store.
 *
 * `useMvh()` subscribes through `useSyncExternalStore`; the first client mount
 * asks the store to load IndexedDB. The summary is recomputed from the current
 * local day, so a page left open across midnight shows the new day's pending
 * floor without a reload.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { summarizeMvh } from './habit';
import {
  getMvhSnapshot,
  loadMvh,
  SERVER_MVH_SNAPSHOT,
  subscribeMvh,
} from './store';
import type { MvhSnapshot, MvhSummary } from './types';

export interface UseMvh {
  snapshot: MvhSnapshot;
  summary: MvhSummary;
  state: MvhSnapshot['state'];
}

export function useMvh(): UseMvh {
  const snapshot = useSyncExternalStore(
    subscribeMvh,
    getMvhSnapshot,
    () => SERVER_MVH_SNAPSHOT,
  );

  useEffect(() => {
    void loadMvh();
  }, []);

  // A tab left open across local midnight should show the new pending day.
  const [clockMinute, setClockMinute] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setClockMinute((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const summary = useMemo(
    () => summarizeMvh(snapshot.state),
    [snapshot.state, clockMinute],
  );

  return { snapshot, summary, state: snapshot.state };
}
