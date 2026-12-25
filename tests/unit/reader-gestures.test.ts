/**
 * The gesture rules are the same on every reader: a swipe is a finger, it must
 * own its axis by the dominance factor, and a control or selection is never a
 * page turn. These tests pin the rules so the EPUB and PDF wiring cannot drift.
 */
import { describe, expect, it } from 'vitest';
import {
  PINCH_STEP_RATIO,
  continuousScrollForKey,
  isContentsShortcut,
  pageTurnForKey,
  pinchZoomStep,
  stageOverflow,
  swipeDirection,
} from '../../src/lib/reader/gestures';

describe('swipeDirection', () => {
  it('turns forward on a left/up swipe and back on a right/down swipe', () => {
    expect(swipeDirection(-80, 4, 200, 'horizontal')).toBe('next');
    expect(swipeDirection(80, 4, 200, 'horizontal')).toBe('prev');
    expect(swipeDirection(4, -80, 200, 'vertical')).toBe('next');
    expect(swipeDirection(4, 80, 200, 'vertical')).toBe('prev');
  });

  it('ignores a short gesture, a slow drag and the wrong axis', () => {
    expect(swipeDirection(-20, 0, 200, 'horizontal')).toBeNull();
    expect(swipeDirection(-80, 0, 900, 'horizontal')).toBeNull();
    // 50 px sideways but 40 px down is under the 2x dominance factor.
    expect(swipeDirection(-50, 40, 200, 'horizontal')).toBeNull();
  });
});

describe('stageOverflow', () => {
  // The stage is the scroll container; these numbers are what a zoomed sheet
  // actually reports once the canvas is wider/taller than the viewport.
  const stage = {
    scrollWidth: 1200,
    clientWidth: 800,
    scrollHeight: 1500,
    clientHeight: 900,
  };

  it('reports the overflow on the reader direction', () => {
    expect(stageOverflow(stage, 'horizontal')).toBe(400);
    expect(stageOverflow(stage, 'vertical')).toBe(600);
  });

  it('clamps to zero when the sheet fits the stage', () => {
    const fitted = { scrollWidth: 700, clientWidth: 800, scrollHeight: 850, clientHeight: 900 };
    expect(stageOverflow(fitted, 'horizontal')).toBe(0);
    expect(stageOverflow(fitted, 'vertical')).toBe(0);
  });

  it('measures a sheet larger than the phone stage on both axes', () => {
    const phone = { scrollWidth: 1400, clientWidth: 390, scrollHeight: 2000, clientHeight: 700 };
    expect(stageOverflow(phone, 'horizontal')).toBe(1010);
    expect(stageOverflow(phone, 'vertical')).toBe(1300);
  });
});

describe('pinchZoomStep', () => {
  it('earns one step at the threshold in each direction', () => {
    expect(pinchZoomStep(PINCH_STEP_RATIO)).toBe(1);
    expect(pinchZoomStep(1 / PINCH_STEP_RATIO)).toBe(-1);
  });

  it('holds inside the dead zone', () => {
    expect(pinchZoomStep(1.1)).toBe(0);
    // Just inside each boundary, so a sloppy pinch does not retrigger.
    expect(pinchZoomStep(1.29)).toBe(0);
    expect(pinchZoomStep(0.78)).toBe(0);
  });

  it('keeps stepping once the fingers move past the threshold', () => {
    expect(pinchZoomStep(2)).toBe(1);
    expect(pinchZoomStep(0.5)).toBe(-1);
  });
});

describe('pageTurnForKey', () => {
  it('follows the chosen axis in fixed mode', () => {
    expect(pageTurnForKey('PageUp', 'fixed', 'horizontal')).toBe('prev');
    expect(pageTurnForKey('ArrowLeft', 'fixed', 'horizontal')).toBe('prev');
    expect(pageTurnForKey('ArrowRight', 'fixed', 'horizontal')).toBe('next');
    expect(pageTurnForKey('ArrowUp', 'fixed', 'vertical')).toBe('prev');
    expect(pageTurnForKey('ArrowDown', 'fixed', 'vertical')).toBe('next');
  });

  it('leaves continuous page turns to the document', () => {
    expect(pageTurnForKey('ArrowRight', 'continuous', 'horizontal')).toBeNull();
    expect(pageTurnForKey('PageDown', 'continuous', 'horizontal')).toBeNull();
  });
});

describe('continuousScrollForKey', () => {
  it('scrolls a measured slice with arrows and a viewport with Page keys', () => {
    expect(continuousScrollForKey('ArrowDown', 1000)).toEqual({
      kind: 'scroll',
      offset: 120,
      behavior: 'auto',
    });
    expect(continuousScrollForKey('ArrowUp', 1000)).toEqual({
      kind: 'scroll',
      offset: -120,
      behavior: 'auto',
    });
    expect(continuousScrollForKey('PageDown', 1000)).toEqual({
      kind: 'scroll',
      offset: 850,
      behavior: 'smooth',
    });
    expect(continuousScrollForKey('PageUp', 1000)).toEqual({
      kind: 'scroll',
      offset: -850,
      behavior: 'smooth',
    });
  });

  it('keeps a minimum step on a short viewport and maps Home/End', () => {
    expect(continuousScrollForKey('ArrowDown', 100)).toEqual({
      kind: 'scroll',
      offset: 48,
      behavior: 'auto',
    });
    expect(continuousScrollForKey('Home', 900)).toEqual({ kind: 'edge', edge: 'start' });
    expect(continuousScrollForKey('End', 900)).toEqual({ kind: 'edge', edge: 'end' });
    expect(continuousScrollForKey('ArrowLeft', 900)).toBeNull();
  });
});

describe('isContentsShortcut', () => {
  const base = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, key: 'c' };

  it('accepts Ctrl+Shift+C and Cmd+Shift+C', () => {
    expect(isContentsShortcut({ ...base, ctrlKey: true, shiftKey: true })).toBe(true);
    expect(isContentsShortcut({ ...base, metaKey: true, shiftKey: true })).toBe(true);
  });

  it('rejects plain C, missing Shift and Alt combinations', () => {
    expect(isContentsShortcut(base)).toBe(false);
    expect(isContentsShortcut({ ...base, ctrlKey: true })).toBe(false);
    expect(isContentsShortcut({ ...base, ctrlKey: true, shiftKey: true, altKey: true })).toBe(
      false,
    );
  });
});
