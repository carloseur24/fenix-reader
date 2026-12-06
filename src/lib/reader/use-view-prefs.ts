import { useEffect, useState } from 'react';
import { getViewPrefs, loadViewPrefs, subscribeViewPrefs, type ViewPrefs } from './view-prefs';

/**
 * React view of the shared layout store. The synchronous snapshot gives the
 * first paint the right values; the load covers a direct reader URL where the
 * panel may not have read IndexedDB yet.
 */
export function useViewPrefs(): ViewPrefs {
  const [prefs, setPrefs] = useState<ViewPrefs>(() => getViewPrefs());

  useEffect(() => {
    let alive = true;
    const unsubscribe = subscribeViewPrefs((next) => {
      if (alive) setPrefs(next);
    });
    void loadViewPrefs().then((next) => {
      if (alive) setPrefs(next);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  return prefs;
}
