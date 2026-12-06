/**
 * Citation grammar. `parseCitations`/`stripCitations` own the canonical
 * `[ch N · §Title]` shape; `splitAnswer` is the renderer's full pass and also
 * accepts the shapes models actually emit (`[Ch. 3: The Loop]`, `(Ch 3 —
 * The Loop)`, `[ch 3]`) plus a dangling marker mid-stream.
 */
import { describe, expect, it } from 'vitest';
import {
  citationTarget,
  parseCitations,
  resolveCitation,
  stripCitations,
} from '../../src/lib/study/citations';
import { splitAnswer } from '../../src/components/chat/bridge/markers';
import type { StudyOutline } from '../../src/lib/study/outline';

describe('parseCitations', () => {
  it('parses the canonical marker and removes it from the body', () => {
    const result = parseCitations(
      'The loop is the unit of learning [ch 3 · §The Loop]. Start there.',
    );
    expect(result.body).toBe('The loop is the unit of learning. Start there.');
    expect(result.citations).toEqual([
      { chapter: 3, title: 'The Loop', raw: '[ch 3 · §The Loop]' },
    ]);
  });

  it('accepts lowercase and a dash separator', () => {
    expect(parseCitations('See [ch 2 · §the loop] and [ch 4 - Attention].')).toEqual({
      body: 'See and.',
      citations: [
        { chapter: 2, title: 'the loop', raw: '[ch 2 · §the loop]' },
        { chapter: 4, title: 'Attention', raw: '[ch 4 - Attention]' },
      ],
    });
  });

  it('dedupes identical chapter+title pairs but keeps first order', () => {
    const result = parseCitations('[ch 1 · §One] [ch 1 · §One] [ch 2 · §Two]');
    expect(result.citations.map((citation) => citation.chapter)).toEqual([1, 2]);
  });

  it('leaves a bare bracket alone in the canonical parser', () => {
    expect(stripCitations('Chapter [3] is not a citation.')).toBe(
      'Chapter [3] is not a citation.',
    );
  });
});

describe('splitAnswer (renderer pass)', () => {
  it('strips colon, paren and bare-number shapes and keeps citations', () => {
    const raw =
      'First [Ch. 3: The Loop]. Second (Ch 4 — Attention). Third [chapter 5 §Habit]. Fourth [ch 6].';
    const result = splitAnswer(raw);
    expect(result.body).not.toMatch(/\[(?:ch|chapter)/i);
    expect(result.body).not.toMatch(/\(Ch /);
    expect(result.citations.map((citation) => [citation.chapter, citation.title])).toEqual([
      [3, 'The Loop'],
      [4, 'Attention'],
      [5, 'Habit'],
      [6, ''],
    ]);
  });

  it('trims a dangling marker instead of flashing it', () => {
    const result = splitAnswer('A finished sentence. [ch 3 · §The Lo');
    expect(result.body).toBe('A finished sentence.');
    expect(result.citations).toEqual([]);
  });

  it('does not treat an ordinary bracket as a citation', () => {
    const raw = 'The author [of the book] says so.';
    expect(splitAnswer(raw).body).toBe(raw);
  });
});

function outline(kind: 'epub' | 'pdf' = 'epub'): StudyOutline {
  return {
    bookId: 'book',
    kind,
    chunked: true,
    chunkCount: 2,
    words: 100,
    generatedAt: 0,
    entries:
      kind === 'pdf'
        ? [
            { number: 1, label: 'Page 1', href: 'page:1', page: 1, depth: 0 },
            { number: 2, label: 'Page 2', href: 'page:2', page: 2, depth: 0 },
          ]
        : [
            { number: 1, label: 'The Quiet Room', href: 'ch-1.xhtml', depth: 0 },
            {
              number: 2,
              label: 'A Theory of Attention',
              href: 'ch-2.xhtml',
              depth: 0,
            },
          ],
  };
}

describe('resolveCitation (trusted resolution)', () => {
  it('resolves only when the number matches a real entry', () => {
    const entry = resolveCitation(outline(), {
      chapter: 2,
      title: 'A Theory of Attention',
      raw: '',
    });
    expect(entry?.number).toBe(2);
    expect(entry?.label).toBe('A Theory of Attention');
  });

  it('rejects a spoofed number even when the title is real', () => {
    const spoofed = { chapter: 9999, title: 'A Theory of Attention', raw: '' };
    expect(resolveCitation(outline(), spoofed)).toBeNull();
    expect(citationTarget('book', outline(), spoofed)).toBeNull();
  });

  it('rejects a number whose title shares nothing with the entry', () => {
    expect(
      resolveCitation(outline(), { chapter: 2, title: 'Fabricated Heading', raw: '' }),
    ).toBeNull();
  });

  it('accepts a bare number citation', () => {
    expect(
      resolveCitation(outline(), { chapter: 2, title: '', raw: '' })?.number,
    ).toBe(2);
  });

  it('validates PDF pages against the real page count', () => {
    const pdf = outline('pdf');
    expect(
      citationTarget('book', pdf, { chapter: 2, title: 'Page 2', raw: '' }),
    ).toEqual({ kind: 'pdf', page: 2 });
    expect(
      citationTarget('book', pdf, { chapter: 99, title: 'Page 99', raw: '' }),
    ).toBeNull();
  });
});
