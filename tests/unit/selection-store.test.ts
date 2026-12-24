/**
 * The transient active-selection store and its stable key.
 *
 * The panel, Notes and the chat composer are separate islands. They share this
 * module singleton; nothing here may touch IndexedDB or a browser API.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelectionQuote, SelectionSnapshot } from '../../src/lib/contracts';
import {
  clearActiveSelection,
  getActiveSelection,
  selectionKey,
  setActiveSelection,
  subscribeActiveSelection,
  toSelectionQuote,
} from '../../src/lib/selection';
import {
  SELECTION_BOOK_ID_LIMIT,
  SELECTION_CONTEXT_LIMIT,
  SELECTION_LABEL_LIMIT,
  SELECTION_TEXT_LIMIT,
} from '../../src/lib/selection';

const NOW = 1_700_000_000_000;

function quote(overrides: Partial<SelectionQuote> = {}): SelectionQuote {
  return {
    text: 'The loop is the unit of learning.',
    source: 'epub',
    bookId: 'book_1',
    cfiRange: 'epubcfi(/6/2!/4/2/2/1:0)',
    chapterLabel: 'The Loop',
    createdAt: NOW,
    ...overrides,
  };
}

beforeEach(() => {
  clearActiveSelection();
});

describe('selectionKey', () => {
  it('is stable across whitespace differences in the quote', () => {
    const left = quote({ text: '  The   loop\nis here. ' });
    const right = quote({ text: 'The loop is here.' });
    expect(selectionKey(left)).toBe(selectionKey(right));
  });

  it('includes book, source and the exact anchor', () => {
    expect(selectionKey(quote())).toBe(
      'epub|book_1|epubcfi(/6/2!/4/2/2/1:0)|The loop is the unit of learning.',
    );
    expect(
      selectionKey(quote({ source: 'pdf', cfiRange: undefined, page: 7 })),
    ).toBe('pdf|book_1|page:7|The loop is the unit of learning.');
    expect(selectionKey(quote({ bookId: 'book_2' }))).not.toBe(selectionKey(quote()));
  });

  it('uses an empty anchor when a text-only quote has neither CFI nor page', () => {
    expect(selectionKey(quote({ cfiRange: undefined }))).toBe(
      'epub|book_1||The loop is the unit of learning.',
    );
  });
});

describe('toSelectionQuote', () => {
  it('caps every persisted field and drops the ephemeral rect', () => {
    const snapshot: SelectionSnapshot = {
      text: '  ' + 'x'.repeat(5_000),
      source: 'pdf',
      bookId: '  ' + 'b'.repeat(400),
      cfiRange: '',
      page: 9,
      chapterLabel: 'l'.repeat(400),
      context: 'c'.repeat(900),
      createdAt: 1234.9,
      rect: { top: 1, left: 2, width: 3, height: 4 },
    };

    const converted = toSelectionQuote(snapshot);

    expect(converted.text).toHaveLength(SELECTION_TEXT_LIMIT);
    expect(converted.bookId).toHaveLength(SELECTION_BOOK_ID_LIMIT);
    expect(converted.chapterLabel).toHaveLength(SELECTION_LABEL_LIMIT);
    expect(converted.context).toHaveLength(SELECTION_CONTEXT_LIMIT);
    expect(converted.page).toBe(9);
    expect(converted.createdAt).toBe(1234);
    expect('rect' in converted).toBe(false);
    expect(converted.cfiRange).toBeUndefined();
  });

  it('keeps a valid CFI and omits empty optional fields', () => {
    const converted = toSelectionQuote({
      text: '  loop  ',
      source: 'epub',
      bookId: ' book_1 ',
      cfiRange: ' epubcfi(/6/2!/4/2) ',
      chapterLabel: '  ',
      context: '  ',
      createdAt: NOW,
    });

    expect(converted).toMatchObject({
      text: 'loop',
      source: 'epub',
      bookId: 'book_1',
      cfiRange: 'epubcfi(/6/2!/4/2)',
      createdAt: NOW,
    });
    expect(converted.chapterLabel).toBeUndefined();
    expect(converted.context).toBeUndefined();
  });
});

describe('active selection store', () => {
  it('publishes, reads and clears one quote', () => {
    const active = quote();
    setActiveSelection(active);
    expect(getActiveSelection()).toEqual({ quote: active });

    clearActiveSelection();
    expect(getActiveSelection()).toBeNull();
  });

  it('keeps a snapshot rect for the panel but not in the quote', () => {
    const rect = { top: 10, left: 20, width: 30, height: 40 };
    const snapshot: SelectionSnapshot = {
      text: 'loop',
      source: 'epub',
      bookId: 'book_1',
      cfiRange: 'epubcfi(/6/2!/4/2)',
      chapterLabel: '',
      createdAt: NOW,
      rect,
    };

    setActiveSelection(snapshot);
    expect(getActiveSelection()?.rect).toEqual(rect);
    expect(getActiveSelection()?.quote.text).toBe('loop');

    setActiveSelection(quote(), rect);
    expect(getActiveSelection()).toEqual({ quote: quote(), rect });
  });

  it('notifies subscribers synchronously and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeActiveSelection(listener);

    setActiveSelection(quote());
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith({ quote: quote() });

    clearActiveSelection();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(null);

    unsubscribe();
    setActiveSelection(quote());
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('isolates a throwing subscriber from the others', () => {
    const broken = vi.fn(() => {
      throw new Error('broken subscriber');
    });
    const healthy = vi.fn();
    subscribeActiveSelection(broken);
    subscribeActiveSelection(healthy);

    expect(() => setActiveSelection(quote())).not.toThrow();
    expect(broken).toHaveBeenCalledTimes(1);
    expect(healthy).toHaveBeenCalledTimes(1);
  });
});
