/**
 * Selection text normalisation and sentence extraction.
 *
 * These are pure functions shared by the EPUB range handler and the PDF text
 * layer. The tests pin the two properties the rest of the app relies on:
 * normalisation is idempotent and bounded, and a containing sentence is
 * returned only when it can actually be located.
 */
import { describe, expect, it } from 'vitest';
import {
  SELECTION_CONTEXT_LIMIT,
  SELECTION_TEXT_LIMIT,
  capCharacters,
  extractSurroundingSentence,
  normalizeContext,
  normalizeSelection,
} from '../../src/lib/selection';

describe('normalizeSelection', () => {
  it('trims and collapses inline whitespace but keeps paragraph breaks', () => {
    expect(normalizeSelection('  The   loop\nis\there.  ')).toBe('The loop is here.');
    expect(normalizeSelection('One line.\n\nSecond   line.\nstill second.')).toBe(
      'One line.\n\nSecond line. still second.',
    );
  });

  it('normalises CRLF, Unicode line separators and removes zero-width characters', () => {
    expect(normalizeSelection('a\r\nb\rc\u2028d\u2029e')).toBe('a b c d e');
    expect(normalizeSelection('loop\u200B\u200C\u200D\uFEFFword')).toBe('loopword');
  });

  it('drops layout-only lines but keeps real paragraphs', () => {
    expect(normalizeSelection('\n\n  First line.  \n\n\n  Second line. \n\n')).toBe(
      'First line.\n\nSecond line.',
    );
  });

  it('is idempotent, including when the text is capped', () => {
    const raw = `  ${'x'.repeat(5_000)}\n\nSecond paragraph here.  `;
    const once = normalizeSelection(raw);
    expect(normalizeSelection(once)).toBe(once);
    expect(once).toHaveLength(SELECTION_TEXT_LIMIT);
  });

  it('caps at 4,000 code points by default and at a custom limit', () => {
    expect(normalizeSelection('x'.repeat(4_500))).toHaveLength(SELECTION_TEXT_LIMIT);
    expect(normalizeSelection('x'.repeat(100), 10)).toBe('x'.repeat(10));
  });

  it('returns an empty string for non-strings and empty input', () => {
    expect(normalizeSelection('')).toBe('');
    expect(normalizeSelection('   ')).toBe('');
    expect(normalizeSelection(null)).toBe('');
    expect(normalizeSelection(undefined)).toBe('');
    expect(normalizeSelection(42)).toBe('');
    expect(normalizeSelection({ text: 'x' })).toBe('');
  });
});

describe('capCharacters', () => {
  it('caps by code point so a surrogate pair is never split', () => {
    const capped = capCharacters('😀'.repeat(5), 3);
    expect(capped).toBe('😀😀😀');
    expect(Array.from(capped)).toHaveLength(3);
  });

  it('trims trailing whitespace left by the cut', () => {
    expect(capCharacters('abc   ', 5)).toBe('abc');
  });

  it('treats a non-finite limit as no cap and never returns a negative slice', () => {
    expect(capCharacters('abcdef', Number.NaN)).toBe('abcdef');
    expect(capCharacters('abcdef', -3)).toBe('');
    expect(capCharacters('abcdef', 0)).toBe('');
  });
});

describe('normalizeContext', () => {
  it('collapses whitespace to one line and caps at 500 characters', () => {
    expect(normalizeContext('  The\nloop\tis here.  ')).toBe('The loop is here.');
    expect(normalizeContext('c'.repeat(700))).toHaveLength(SELECTION_CONTEXT_LIMIT);
  });

  it('returns an empty string for non-strings', () => {
    expect(normalizeContext(null)).toBe('');
    expect(normalizeContext(9)).toBe('');
  });
});

describe('extractSurroundingSentence', () => {
  it('returns the sentence containing the quote, not the whole paragraph', () => {
    const text =
      'The loop is the unit of learning. Rest is part of the loop. Attention follows repetition.';
    expect(extractSurroundingSentence(text, 'part of the loop')).toBe(
      'Rest is part of the loop.',
    );
  });

  it('matches case-insensitively', () => {
    const text = 'First sentence. Attention follows repetition. Third sentence.';
    expect(extractSurroundingSentence(text, 'ATTENTION FOLLOWS')).toBe(
      'Attention follows repetition.',
    );
  });

  it('does not reach into the next sentence when the quote ends a sentence', () => {
    const text = 'First sentence. Second sentence. Third sentence.';
    expect(extractSurroundingSentence(text, 'Second sentence.')).toBe('Second sentence.');
  });

  it('bridges line breaks the way the PDF text layer leaves them', () => {
    expect(extractSurroundingSentence('The loop\nis here.\nRest follows.', 'loop is here')).toBe(
      'The loop is here.',
    );
  });

  it('falls back to a prefix when the exact quote differs at a seam', () => {
    const text = 'The palimpsest is a manuscript. Next sentence.';
    expect(extractSurroundingSentence(text, 'palimpsest is a manuscripts')).toBe(
      'The palimpsest is a manuscript.',
    );
  });

  it('returns an empty string instead of inventing context on a miss', () => {
    expect(extractSurroundingSentence('The loop is here.', 'not in this text')).toBe('');
    expect(extractSurroundingSentence('The loop is here.', '')).toBe('');
    expect(extractSurroundingSentence('', 'loop')).toBe('');
    expect(extractSurroundingSentence(null, 'loop')).toBe('');
    expect(extractSurroundingSentence('The loop is here.', 12)).toBe('');
  });

  it('caps a very long sentence while keeping the selected words', () => {
    const text = `${'filler '.repeat(120)}TARGET ${'filler '.repeat(120)}.`;
    const sentence = extractSurroundingSentence(text, 'TARGET', 100);
    expect(sentence.length).toBeLessThanOrEqual(100);
    expect(sentence).toContain('TARGET');
  });
});
