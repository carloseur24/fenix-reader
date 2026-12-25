/**
 * One gesture and shortcut vocabulary for every reader format.
 *
 * The DOM wiring differs (EPUB binds inside its rendition iframe, PDF binds on
 * its canvas stage), but the rules must not: a swipe is a finger, it must be
 * horizontal-dominant, a slow drag is a selection, and a control is never a
 * swipe surface. Keeping the rules here is what stops the two readers from
 * drifting apart.
 */

export type TurnDirection = 'next' | 'prev';
export type ReaderAxis = 'horizontal' | 'vertical';

export const SWIPE_MIN_DISTANCE = 40;
export const SWIPE_MAX_MS = 700;
/** A page-turn gesture must beat the other axis by this factor. */
export const SWIPE_DOMINANCE = 2;

/**
 * The chosen axis owns the primary delta; movement on the other axis is noise.
 * Negative primary (left/up) moves forward.
 */
export function swipeDirection(
  dx: number,
  dy: number,
  elapsedMs: number,
  axis: ReaderAxis,
): TurnDirection | null {
  if (!(elapsedMs > 0) || elapsedMs > SWIPE_MAX_MS) return null;
  const primary = axis === 'horizontal' ? dx : dy;
  const secondary = axis === 'horizontal' ? dy : dx;
  if (Math.abs(primary) < SWIPE_MIN_DISTANCE) return null;
  if (Math.abs(primary) < Math.abs(secondary) * SWIPE_DOMINANCE) return null;
  return primary < 0 ? 'next' : 'prev';
}

/**
 * Overflow in px on the reader's primary axis; > 1 means a drag must pan. A
 * fitted sheet has nothing to pan, so the drag still belongs to the page turn.
 */
export function stageOverflow(
  stage: { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number },
  axis: ReaderAxis,
): number {
  const overflow =
    axis === 'horizontal'
      ? stage.scrollWidth - stage.clientWidth
      : stage.scrollHeight - stage.clientHeight;
  return Math.max(0, overflow);
}

/** A pinch must grow/shrink the distance by this factor to earn one zoom step. */
export const PINCH_STEP_RATIO = 1.3;

/** One pinching threshold: 1 = zoom in one step, -1 = out one step, 0 = hold. */
export function pinchZoomStep(ratio: number): 1 | -1 | 0 {
  if (ratio >= PINCH_STEP_RATIO) return 1;
  if (ratio <= 1 / PINCH_STEP_RATIO) return -1;
  return 0;
}

/**
 * A swipe is a finger, never a mouse drag — a mouse drag across the page is a
 * text selection. Some embedded browsers report an empty `pointerType`; only
 * then do we trust a coarse primary pointer.
 */
export function isTouchPointer(pointer: PointerEvent, win?: Window): boolean {
  if (pointer.pointerType === 'touch' || pointer.pointerType === 'pen') return true;
  if (pointer.pointerType) return false;
  try {
    return Boolean(win?.matchMedia?.('(pointer: coarse)')?.matches);
  } catch {
    return false;
  }
}

/** A pointerdown that must not start a swipe: links, images, controls, selections. */
export function isSwipeBlocker(
  target: EventTarget | null,
  win?: Window,
  /** A selector whose matches stay swipeable (for example an edge-tap overlay). */
  allowed?: string,
): boolean {
  const element = target as Element | null;
  if (element && typeof element.closest === 'function') {
    const control = element.closest(
      'a, img, button, input, textarea, select, label, ' +
        '[contenteditable="true"], [contenteditable=""], [role="textbox"]',
    );
    if (control && !(allowed && control.closest(allowed))) return true;
  }
  try {
    const selection = win?.getSelection?.();
    if (selection && selection.toString().trim()) return true;
  } catch {
    // A detached window has no selection to honour.
  }
  return false;
}

/** A key event aimed at a field is a field edit, not a reader shortcut. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (!element || typeof element.closest !== 'function') return false;
  return Boolean(
    element.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]',
    ),
  );
}

/** Ctrl/⌘ + Shift + C is the keyboard twin of the Contents button. */
export function isContentsShortcut(event: {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  key: string;
}): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    event.shiftKey &&
    !event.altKey &&
    event.key.toLowerCase() === 'c'
  );
}

/** Plain page-turn keys, following the chosen axis. */
export function pageTurnForKey(
  key: string,
  flow: 'fixed' | 'continuous',
  axis: ReaderAxis,
): TurnDirection | null {
  if (flow !== 'fixed') return null;
  const horizontal = axis === 'horizontal';
  if (key === 'PageUp' || (horizontal ? key === 'ArrowLeft' : key === 'ArrowUp')) {
    return 'prev';
  }
  if (key === 'PageDown' || (horizontal ? key === 'ArrowRight' : key === 'ArrowDown')) {
    return 'next';
  }
  return null;
}

/**
 * Continuous reading scroll amounts, as a fraction of the visible height.
 * Arrow keys move one comfortable slice; Page keys move almost a full
 * viewport; Home/End jump to the ends. The vertical scroll container is
 * outside the EPUB iframe, so the document cannot scroll it natively when the
 * book has keyboard focus.
 */
export const ARROW_SCROLL_RATIO = 0.12;
export const PAGE_SCROLL_RATIO = 0.85;
export const MIN_SCROLL_STEP_PX = 48;

export type ContinuousScrollCommand =
  | { kind: 'scroll'; offset: number; behavior: ScrollBehavior }
  | { kind: 'edge'; edge: 'start' | 'end' };

export function continuousScrollForKey(
  key: string,
  viewportHeight: number,
): ContinuousScrollCommand | null {
  const height =
    Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0;
  const arrowStep = Math.max(MIN_SCROLL_STEP_PX, height * ARROW_SCROLL_RATIO);
  const pageStep = Math.max(MIN_SCROLL_STEP_PX, height * PAGE_SCROLL_RATIO);

  switch (key) {
    case 'ArrowDown':
      return { kind: 'scroll', offset: arrowStep, behavior: 'auto' };
    case 'ArrowUp':
      return { kind: 'scroll', offset: -arrowStep, behavior: 'auto' };
    case 'PageDown':
      return { kind: 'scroll', offset: pageStep, behavior: 'smooth' };
    case 'PageUp':
      return { kind: 'scroll', offset: -pageStep, behavior: 'smooth' };
    case 'Home':
      return { kind: 'edge', edge: 'start' };
    case 'End':
      return { kind: 'edge', edge: 'end' };
    default:
      return null;
  }
}
