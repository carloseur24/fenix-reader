/**
 * The quick-answer memory cache.
 *
 * A repeated word should be instant: the reader selects `palimpsest` twice in
 * one chapter and the second answer must not wait on the network. This is a
 * process-local Map, nothing more.
 *
 *   - at most 200 entries, oldest insertion evicted first;
 *   - 30-minute TTL;
 *   - key = `kind|text|context|targetLang|model`, so changing the model or the
 *     target language invalidates instead of serving the wrong answer;
 *   - no IndexedDB, localStorage or database write. A page reload starts cold
 *     on purpose: a stale definition is worse than one new call.
 *
 * Hits return a copy, so a panel that edits its result cannot corrupt the
 * cache. `cached` is forced true on read.
 *
 * No browser API at module scope.
 */

import type { QuickResult } from './types';

export const QUICK_CACHE_MAX_ENTRIES = 200;
export const QUICK_CACHE_TTL_MS = 30 * 60_000;

export interface QuickCacheInput {
  kind: string;
  /** Already normalised by `runQuickAction`; trimmed again for direct use. */
  text: string;
  context?: string;
  targetLang: string;
  /** Resolved model id; the connection's stable identity. */
  model: string;
}

interface CacheEntry {
  result: QuickResult;
  storedAt: number;
}

const entries = new Map<string, CacheEntry>();

/** The one key. Components are trimmed so whitespace cannot split a hit. */
export function quickCacheKey(input: QuickCacheInput): string {
  const kind = typeof input.kind === 'string' ? input.kind.trim() : '';
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  const context = typeof input.context === 'string' ? input.context.trim() : '';
  const targetLang =
    typeof input.targetLang === 'string' ? input.targetLang.trim().toLowerCase() : '';
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  return `${kind}|${text}|${context}|${targetLang}|${model}`;
}

function isExpired(entry: CacheEntry, now: number): boolean {
  return now - entry.storedAt >= QUICK_CACHE_TTL_MS;
}

function dropExpired(now: number): void {
  for (const [key, entry] of entries) {
    if (isExpired(entry, now)) entries.delete(key);
  }
}

function copy(result: QuickResult): QuickResult {
  return {
    ...result,
    examples: result.examples.map((example) => ({ ...example })),
    cached: true,
  };
}

/** A fresh hit, or null. Never returns an expired entry. */
export function getCachedQuickResult(
  key: string,
  now: number = Date.now(),
): QuickResult | null {
  const entry = entries.get(key);
  if (!entry) return null;
  if (isExpired(entry, now)) {
    entries.delete(key);
    return null;
  }
  return copy(entry.result);
}

/**
 * Store one successful result. Re-setting an existing key refreshes both the
 * answer and its insertion order.
 */
export function putCachedQuickResult(
  key: string,
  result: QuickResult,
  now: number = Date.now(),
): void {
  if (!key) return;

  dropExpired(now);
  entries.delete(key);
  entries.set(key, {
    result: {
      ...result,
      examples: result.examples.map((example) => ({ ...example })),
      cached: false,
    },
    storedAt: now,
  });

  while (entries.size > QUICK_CACHE_MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

/** Drop everything. Exposed for tests and for a provider/model change. */
export function clearQuickCache(): void {
  entries.clear();
}

/** Live entry count after purging expired rows; diagnostics and tests. */
export function quickCacheSize(now: number = Date.now()): number {
  dropExpired(now);
  return entries.size;
}
