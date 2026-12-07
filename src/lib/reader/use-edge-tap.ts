/**
 * One edge-tap gesture for every reader format.
 *
 * The visible affordance differs (EPUB draws arrows, PDF uses an invisible
 * zone), but the rule is the same: a tap fires on release only when the finger
 * did not travel, and keyboard activation still works through `click`.
 */
import { useRef } from 'react';
import type { MouseEvent, PointerEvent } from 'react';

const MAX_TRAVEL_PX = 12;

export interface EdgeTapHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  onPointerLeave: () => void;
  onClick: (event: MouseEvent<HTMLElement>) => void;
}

export function useEdgeTap(onTap: () => void): EdgeTapHandlers {
  const press = useRef<{ x: number; y: number } | null>(null);

  return {
    onPointerDown: (event) => {
      if (event.button !== 0) return;
      press.current = { x: event.clientX, y: event.clientY };
    },
    onPointerUp: (event) => {
      const start = press.current;
      press.current = null;
      if (!start) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > MAX_TRAVEL_PX) {
        return;
      }
      onTap();
    },
    onPointerCancel: () => {
      press.current = null;
    },
    onPointerLeave: () => {
      press.current = null;
    },
    onClick: (event) => {
      // detail === 0 means a keyboard / assistive-tech activation; touch and
      // mouse already went through the pointer handler above.
      if (event.detail === 0) onTap();
    },
  };
}
