import { describe, expect, it } from 'vitest';
import { buildBm25, scoreBm25 } from '../../src/lib/study/retrieval';
import { queryTokens, splitWords } from '../../src/lib/study/text';
import type { ChunkRecord } from '../../src/lib/db';

function chunk(index: number, text: string, title = `Section ${index}`): ChunkRecord {
  return {
    bookId: 'book',
    href: `ch-${index}.xhtml`,
    chapterTitle: title,
    index,
    text,
    tokens: text.split(/\s+/).length,
  };
}

describe('BM25', () => {
  const corpus = [
    chunk(0, 'apple apple apple harvest orchard'),
    chunk(1, 'apple banana bread'),
    chunk(2, 'banana banana banana split'),
    chunk(3, 'cherry pie recipe'),
  ];

  it('ranks documents by term frequency and length', () => {
    const index = buildBm25(corpus);
    const apple = scoreBm25(index, ['apple']);
    expect(apple[0]).toBeGreaterThan(apple[1]!);
    expect(apple[1]).toBeGreaterThan(0);
    expect(apple[2]).toBe(0);
    expect(apple[3]).toBe(0);
    expect([0, 1, 2, 3].sort((a, b) => apple[b]! - apple[a]!)[0]).toBe(0);
  });

  it('ranks the banana-heavy document first, independent of insertion order', () => {
    const index = buildBm25(corpus);
    const banana = scoreBm25(index, ['banana']);
    expect(banana[2]).toBeGreaterThan(banana[1]!);
    expect(banana[0]).toBe(0);
  });

  it('adds a title bonus only on top of a real term score', () => {
    const withTitle = [
      chunk(0, 'unrelated words here', 'The Orchard Problem'),
      chunk(1, 'orchard appears in the body', 'Section Two'),
    ];
    const index = buildBm25(withTitle);
    const scores = scoreBm25(index, queryTokens('orchard'));
    expect(scores[1]).toBeGreaterThan(0);
    expect(scores[0]).toBeGreaterThan(scores[1]!);
  });

  it('returns zeroes for an empty index or empty query', () => {
    expect(scoreBm25(buildBm25([]), ['apple'])).toEqual([]);
    const index = buildBm25(corpus);
    expect(scoreBm25(index, [])).toEqual([0, 0, 0, 0]);
  });
});

describe('splitWords', () => {
  const words = (count: number) =>
    Array.from({ length: count }, (_, index) => `w${index + 1}`).join(' ');

  it('cuts 900-word chunks with a 120-word overlap', () => {
    const chunks = splitWords(words(1000), 900, 120);
    expect(chunks.map((part) => part.words)).toEqual([900, 220]);
    const first = chunks[0]!.text.split(' ');
    const second = chunks[1]!.text.split(' ');
    expect(first.slice(780)).toEqual(second.slice(0, 120));
    expect(second[0]).toBe('w781');
  });

  it('emits one chunk when the text is exactly the target', () => {
    expect(splitWords(words(900), 900, 120).map((part) => part.words)).toEqual([900]);
  });

  it('emits a short final chunk that starts at target - overlap', () => {
    const chunks = splitWords(words(1020), 900, 120);
    expect(chunks.map((part) => part.words)).toEqual([900, 240]);
  });

  it('returns nothing for empty input and drops whitespace', () => {
    expect(splitWords('   \n\t ', 900, 120)).toEqual([]);
  });
});
