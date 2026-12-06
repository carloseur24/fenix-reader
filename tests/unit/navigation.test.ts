import { afterEach, describe, expect, it } from 'vitest';
import { bookIdFromPath, resolveBookId } from '../../src/lib/navigation';

describe('bookIdFromPath', () => {
  it('extracts a normal generated id', () => {
    expect(bookIdFromPath('/read/bk_2f1c4e8a-9d3b-4a1e-8f0c-123456789abc')).toBe(
      'bk_2f1c4e8a-9d3b-4a1e-8f0c-123456789abc',
    );
  });

  it('returns empty for the shell and non-reader paths', () => {
    expect(bookIdFromPath('/read/offline')).toBe('');
    expect(bookIdFromPath('/read')).toBe('');
    expect(bookIdFromPath('/')).toBe('');
  });

  it('does not throw on malformed percent-encoding', () => {
    expect(() => bookIdFromPath('/read/%E0%A4%A')).not.toThrow();
    expect(bookIdFromPath('/read/%E0%A4%A')).toBe('');
    expect(bookIdFromPath('/read/%')).toBe('');
    expect(bookIdFromPath('/read/%E0%A4%')).toBe('');
  });

  it('caps the id at 128 characters', () => {
    const accepted = 'a'.repeat(128);
    expect(bookIdFromPath(`/read/${accepted}`)).toBe(accepted);
    expect(bookIdFromPath(`/read/${'a'.repeat(129)}`)).toBe('');
  });

  it('strips control characters before validating', () => {
    expect(bookIdFromPath('/read/bk%00_%1F1')).toBe('bk_1');
    expect(bookIdFromPath('/read/%E2%80%8Bbk_1')).toBe('\u200bbk_1');
    expect(bookIdFromPath('/read/%00%01%02')).toBe('');
  });

  it('rejects traversal and dot segments', () => {
    expect(bookIdFromPath('/read/..')).toBe('');
    expect(bookIdFromPath('/read/%2E%2E')).toBe('');
    expect(bookIdFromPath('/read/.')).toBe('');
    expect(bookIdFromPath('/read/.hidden')).toBe('.hidden'); // a dotfile id is harmless
  });

  it('rejects encoded slashes and backslashes', () => {
    expect(bookIdFromPath('/read/bk%2F1')).toBe('');
    expect(bookIdFromPath('/read/bk%5C1')).toBe('');
    expect(bookIdFromPath('/read/a%2F..%2Fb')).toBe('');
  });

  it('ignores extra path segments and a trailing slash', () => {
    expect(bookIdFromPath('/read/bk_1/')).toBe('bk_1');
    expect(bookIdFromPath('/read/bk_1/chapter/2')).toBe('bk_1');
  });
});

describe('resolveBookId', () => {
  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  it('falls back to the hint outside a reader URL', () => {
    expect(resolveBookId('bk_hint')).toBe('bk_hint');
    expect(resolveBookId('offline')).toBe('');
    expect(resolveBookId(undefined)).toBe('');
  });

  it('prefers the address bar and sanitizes the hint', () => {
    window.history.pushState({}, '', '/read/bk_from_url');
    expect(resolveBookId('bk_hint')).toBe('bk_from_url');
    window.history.pushState({}, '', '/');
    expect(resolveBookId(`${'x'.repeat(129)}`)).toBe('');
  });

  it('returns the empty state for a malformed reader URL', () => {
    window.history.pushState({}, '', '/read/%E0%A4%A');
    expect(resolveBookId('bk_hint')).toBe('bk_hint'); // hint is the shell fallback
    window.history.pushState({}, '', '/read/%E0%A4%A');
    expect(resolveBookId('')).toBe('');
  });
});
