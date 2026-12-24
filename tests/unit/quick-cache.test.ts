/**
 * The in-memory quick-answer cache: hit, miss, TTL, the 200-entry cap and copy
 * isolation. No IndexedDB and no network are involved.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  QUICK_CACHE_MAX_ENTRIES,
  QUICK_CACHE_TTL_MS,
  clearQuickCache,
  getCachedQuickResult,
  putCachedQuickResult,
  quickCacheKey,
  quickCacheSize,
  type QuickResult,
} from '../../src/lib/quick';

function result(overrides: Partial<QuickResult> = {}): QuickResult {
  return {
    kind: 'define',
    meaning: 'A reused manuscript leaf.',
    examples: [{ source: 'The palimpsest.', target: 'El palimpsesto.' }],
    latencyMs: 42,
    cached: false,
    ...overrides,
  };
}

function keyInput(overrides: Record<string, string> = {}) {
  return {
    kind: 'define',
    text: 'palimpsest',
    context: 'The palimpsest was reused.',
    targetLang: 'en',
    model: 'model-a',
    ...overrides,
  };
}

beforeEach(() => {
  clearQuickCache();
});

describe('quickCacheKey', () => {
  it('trims components and lowercases the target language', () => {
    expect(
      quickCacheKey({
        kind: ' define ',
        text: ' palimpsest ',
        context: ' the sentence ',
        targetLang: ' EN ',
        model: ' model-a ',
      }),
    ).toBe(
      quickCacheKey({
        kind: 'define',
        text: 'palimpsest',
        context: 'the sentence',
        targetLang: 'en',
        model: 'model-a',
      }),
    );
  });

  it('separates kind, context and model', () => {
    const base = quickCacheKey(keyInput());
    expect(quickCacheKey(keyInput({ kind: 'translate' }))).not.toBe(base);
    expect(quickCacheKey(keyInput({ context: 'different' }))).not.toBe(base);
    expect(quickCacheKey(keyInput({ model: 'model-b' }))).not.toBe(base);
    expect(quickCacheKey(keyInput({ targetLang: 'es' }))).not.toBe(base);
  });

  it('treats a missing context and an empty context as the same key', () => {
    const without = { ...keyInput(), context: undefined } as unknown as Parameters<
      typeof quickCacheKey
    >[0];
    expect(quickCacheKey(without)).toBe(quickCacheKey(keyInput({ context: '' })));
  });
});

describe('cache hit, miss and TTL', () => {
  it('misses on an unknown key and hits after a write', () => {
    const key = quickCacheKey(keyInput());
    expect(getCachedQuickResult(key, 1_000)).toBeNull();

    putCachedQuickResult(key, result(), 1_000);
    const hit = getCachedQuickResult(key, 1_001);

    expect(hit).not.toBeNull();
    expect(hit).toMatchObject({
      kind: 'define',
      meaning: 'A reused manuscript leaf.',
      latencyMs: 42,
      cached: true,
    });
    expect(quickCacheSize(1_001)).toBe(1);
  });

  it('expires exactly at the TTL boundary and removes the entry', () => {
    const key = quickCacheKey(keyInput());
    putCachedQuickResult(key, result(), 1_000);

    expect(getCachedQuickResult(key, 1_000 + QUICK_CACHE_TTL_MS - 1)).not.toBeNull();
    expect(getCachedQuickResult(key, 1_000 + QUICK_CACHE_TTL_MS)).toBeNull();
    expect(quickCacheSize(1_000 + QUICK_CACHE_TTL_MS)).toBe(0);
  });

  it('returns a copy so a caller cannot corrupt the cache', () => {
    const key = quickCacheKey(keyInput());
    putCachedQuickResult(key, result(), 1_000);

    const first = getCachedQuickResult(key, 1_001)!;
    first.meaning = 'corrupted';
    first.examples[0]!.source = 'corrupted';

    const second = getCachedQuickResult(key, 1_002)!;
    expect(second.meaning).toBe('A reused manuscript leaf.');
    expect(second.examples[0]!.source).toBe('The palimpsest.');
  });

  it('ignores an empty key and treats a repeated write as a refresh', () => {
    putCachedQuickResult('', result(), 1_000);
    expect(quickCacheSize(1_000)).toBe(0);

    const key = quickCacheKey(keyInput());
    putCachedQuickResult(key, result({ meaning: 'first' }), 1_000);
    putCachedQuickResult(key, result({ meaning: 'second' }), 1_050);
    expect(getCachedQuickResult(key, 1_100)!.meaning).toBe('second');
    expect(quickCacheSize(1_100)).toBe(1);
  });
});

describe('the 200-entry cap', () => {
  it('evicts the oldest insertion first', () => {
    const keys = Array.from({ length: QUICK_CACHE_MAX_ENTRIES }, (_, index) =>
      quickCacheKey(keyInput({ text: `word-${index}` })),
    );

    for (const key of keys) putCachedQuickResult(key, result(), 1_000);
    expect(quickCacheSize(1_000)).toBe(QUICK_CACHE_MAX_ENTRIES);

    const newest = quickCacheKey(keyInput({ text: 'word-new' }));
    putCachedQuickResult(newest, result(), 1_001);

    expect(quickCacheSize(1_001)).toBe(QUICK_CACHE_MAX_ENTRIES);
    expect(getCachedQuickResult(keys[0]!, 1_001)).toBeNull();
    expect(getCachedQuickResult(keys[1]!, 1_001)).not.toBeNull();
    expect(getCachedQuickResult(newest, 1_001)).not.toBeNull();
  });

  it('refreshes insertion order when an existing key is rewritten', () => {
    const keys = Array.from({ length: QUICK_CACHE_MAX_ENTRIES }, (_, index) =>
      quickCacheKey(keyInput({ text: `word-${index}` })),
    );
    for (const key of keys) putCachedQuickResult(key, result(), 1_000);

    putCachedQuickResult(keys[0]!, result({ meaning: 'refreshed' }), 1_001);
    const newest = quickCacheKey(keyInput({ text: 'word-new' }));
    putCachedQuickResult(newest, result(), 1_002);

    expect(getCachedQuickResult(keys[0]!, 1_002)!.meaning).toBe('refreshed');
    expect(getCachedQuickResult(keys[1]!, 1_002)).toBeNull();
  });
});
