/**
 * Resolve a DOM node by id after mount.
 *
 * The node belongs to a sibling island, so it may not exist yet when this
 * hook first runs: server output, island order, or the sibling still loading
 * its record. The observer keeps looking until it appears, then disconnects.
 */
import { useEffect, useState } from 'react';

export function usePortalSlot(slotId: string): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    let alive = true;

    const find = (): boolean => {
      if (!alive) return true;
      const next = document.getElementById(slotId);
      if (!next) return false;
      setSlot((previous) => (previous === next ? previous : next));
      return true;
    };

    if (find()) return;
    if (typeof MutationObserver === 'undefined') return;

    const observer = new MutationObserver(() => {
      if (find()) observer.disconnect();
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['id'],
    });

    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [slotId]);

  return slot;
}
