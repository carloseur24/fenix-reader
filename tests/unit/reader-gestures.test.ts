/**
 * The gesture rules are the same on every reader: a swipe is a finger, it must
 * own its axis by the dominance factor, and a control or selection is never a
 * page turn. These tests pin the rules so the EPUB and PDF wiring cannot drift.
 */
import { describe, expect, it } from 'vitest';
import {
  isContentsShortcut,
  pageTurnForKey,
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

describe('pageTurnForKey', () => {
  it('follows the chosen axis in fixed mode', () => {
    expect(pageTurnForKey('PageUp', 'fixed', 'horizontal')).toBe('prev');
    expect(pageTurnForKey('ArrowLeft', 'fixed', 'horizontal')).toBe('prev');
    expect(pageTurnForKey('ArrowRight', 'fixed', 'horizontal')).toBe('next');
    expect(pageTurnForKey('ArrowUp', 'fixed', 'vertical')).toBe('prev');
    expect(pageTurnForKey('ArrowDown', 'fixed', 'vertical')).toBe('next');
  });

  it('leaves continuous scrolling to the document', () => {
    expect(pageTurnForKey('ArrowRight', 'continuous', 'horizontal')).toBeNull();
    expect(pageTurnForKey('PageDown', 'continuous', 'horizontal')).toBeNull();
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
