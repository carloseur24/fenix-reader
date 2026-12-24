/**
 * The style bible and glossary pass.
 *
 * One bounded call samples the opening of the source book (the first three
 * non-empty chapters, or ~3,000 words, whichever is smaller) and asks for one
 * strict JSON object. `json.ts` validates and caps it; a failed or malformed
 * pass degrades to an empty bible and the chapter engine still translates.
 *
 * Caching:
 *  - The job row is the durable cache. `styleBible` and `glossary` are written
 *    once and reused by every later run of the same job, so a pause/resume or
 *    a page reload never pays for a second style call.
 *  - The full tuple `(bookHash, sourceLang, targetLang, model, styleVersion)`
 *    is exposed as `styleCacheKey`. Phase 4's re-run rule creates a new job
 *    when the style version changes; a caller that reuses one job across
 *    models passes `force: true` instead of silently reusing a stale voice.
 *  - A bounded in-memory map keyed by the full tuple covers a retry in the same
 *    session, before the job row is saved.
 *
 * Transport seam: the AI runtime is injected as `TranslationConnection`,
 * exactly like `QuickConnection` in `lib/quick`. This module never imports
 * `lib/ai` or `lib/byok`, so the pass can be tested with a fake stream and no
 * network; Plan 7's `streamChat` is adapted by the caller (Phase 3/5).
 *
 * Cancellation is the one failure that is not degraded: an aborted style pass
 * throws, so the runner cannot keep translating after the reader cancelled.
 *
 * No browser API at module scope.
 */

import { countWords, truncateText } from '../study/text';
import { parseStyleJson, readStyleBible } from './json';
import { buildStylePrompt } from './prompts';
import type {
  TranslationGlossaryEntry,
  TranslationJob,
  TranslationStyleBible,
} from './types';

/** Bump when the extraction prompt or validator changes shape. */
export const TRANSLATION_STYLE_VERSION = 1;

export const STYLE_SAMPLE_CHAPTERS = 3;
export const STYLE_SAMPLE_WORDS = 3_000;
/** Safety net for long-word languages; 3,000 words normally fit well below it. */
export const STYLE_SAMPLE_MAX_CHARS = 24_000;

/**
 * One style call is small: a 3,000-word sample and a compact JSON reply. The
 * reply budget is the transport ceiling, because the 80-term/200-char caps are
 * safety limits and a valid glossary must not be truncated into a degraded pass.
 */
export const STYLE_MAX_TOKENS = 2_048;
export const STYLE_TEMPERATURE = 0.2;
/** A runaway reply is stopped rather than buffered without a bound. */
export const STYLE_RESPONSE_MAX_CHARS = 64_000;

/** Same-session cache size; a reader rarely has more than a few jobs open. */
export const STYLE_CACHE_LIMIT = 8;

/**
 * The narrow transport contract. `stream` yields text deltas and observes the
 * signal; the style pass concatenates them and parses the JSON at the end.
 */
export interface TranslationStreamRequest {
  system: string;
  prompt: string;
  maxTokens: number;
  temperature: number;
  signal?: AbortSignal;
}

export interface TranslationConnection {
  /** Stable model id used in the cache key. */
  model: string;
  /** Provider label for error sentences; defaults to "The model". */
  label?: string;
  stream(request: TranslationStreamRequest): AsyncIterable<string>;
}

export interface StyleSample {
  text: string;
  words: number;
  /** Non-empty chapters that contributed text. */
  chapters: number;
}

export interface StyleSampleOptions {
  maxChapters?: number;
  maxWords?: number;
  maxChars?: number;
}

export interface StyleCacheKeyInput {
  bookHash: string;
  sourceLang: string;
  targetLang: string;
  model: string;
  styleVersion?: number;
}

/** The durable part of a job this module reads and writes. */
export interface StyleCacheState {
  sourceLang: string;
  targetLang: string;
  styleBible?: TranslationStyleBible;
  glossary?: TranslationGlossaryEntry[];
}

export interface StylePassRequest {
  /** Plain chapter text in reading order; `style.ts` selects the sample. */
  chapters: readonly string[];
  sourceLang: string;
  targetLang: string;
  bookHash: string;
  /** Defaults to `connection.model`; part of the cache key. */
  model?: string;
  /** Defaults to `TRANSLATION_STYLE_VERSION`; part of the cache key. */
  styleVersion?: number;
  signal?: AbortSignal;
}

export interface StylePassOptions {
  connection: TranslationConnection;
  /** The job row; its bible/glossary are the durable cache. */
  job?: StyleCacheState;
  /**
   * Ignore the job and memory caches. Phase 4's re-run rule creates a new job
   * for a new style version; a caller that reuses one job across models should
   * pass `force: true` when the model changed.
   */
  force?: boolean;
}

/** Why the pass produced nothing usable. Phase 5 maps this to one sentence. */
export type StyleFailure = 'empty-sample' | 'empty-response' | 'model-error';

export interface StylePassResult {
  styleBible: TranslationStyleBible | null;
  glossary: TranslationGlossaryEntry[];
  cacheKey: string;
  /** True when the job or memory already had this exact bible. */
  cached: boolean;
  /** True when the pass produced no usable field; translation may proceed. */
  degraded: boolean;
  sampleWords: number;
  failure?: StyleFailure;
}

function positiveInt(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(1, Math.floor(value));
}

/**
 * First three non-empty chapters or ~3,000 words, whichever is smaller. A
 * chapter that would overflow the budget is cut at a word boundary, not
 * mid-word, and the loop stops there.
 */
export function buildStyleSample(
  chapters: readonly string[],
  options: StyleSampleOptions = {},
): StyleSample {
  const maxChapters = positiveInt(options.maxChapters, STYLE_SAMPLE_CHAPTERS);
  const maxWords = positiveInt(options.maxWords, STYLE_SAMPLE_WORDS);
  const maxChars = positiveInt(options.maxChars, STYLE_SAMPLE_MAX_CHARS);

  const parts: string[] = [];
  let words = 0;
  let used = 0;
  const list: readonly string[] = Array.isArray(chapters) ? chapters : [];

  for (const chapter of list) {
    if (used >= maxChapters || words >= maxWords) break;

    const text = typeof chapter === 'string' ? chapter.replace(/\s+/g, ' ').trim() : '';
    if (!text) continue;

    const tokens = text.split(' ');
    const room = maxWords - words;
    if (room <= 0) break;

    const slice = tokens.slice(0, room);
    if (slice.length === 0) break;

    parts.push(slice.join(' '));
    words += slice.length;
    used += 1;

    if (slice.length < tokens.length) break;
  }

  let text = parts.join('\n\n');
  if (text.length > maxChars) {
    text = truncateText(text, maxChars);
    words = countWords(text);
  }

  return { text, words, chapters: used };
}

function cleanKeyPart(value: unknown, limit: number): string {
  return (typeof value === 'string' ? value : '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '/')
    .slice(0, limit);
}

/**
 * The stable cache identity. Lowercased because language tags, model ids and
 * hex hashes are case-insensitive in practice; `|` is removed from parts so the
 * key cannot collide across fields.
 */
export function styleCacheKey(input: StyleCacheKeyInput): string {
  const version =
    typeof input.styleVersion === 'number' && Number.isFinite(input.styleVersion)
      ? Math.max(0, Math.floor(input.styleVersion))
      : TRANSLATION_STYLE_VERSION;

  return [
    `v${version}`,
    cleanKeyPart(input.bookHash, 80) || 'nohash',
    cleanKeyPart(input.sourceLang, 32) || 'auto',
    cleanKeyPart(input.targetLang, 32) || 'unknown',
    cleanKeyPart(input.model, 120) || 'default',
  ].join('|');
}

function normalizeLang(value: unknown): string {
  return (typeof value === 'string' ? value : '').trim().toLowerCase().slice(0, 32);
}

/**
 * The durable cache lookup. A job's stored bible is reused when the language
 * pair still matches; the job itself is the scope that keeps a model or style
 * version change from silently reusing another voice.
 */
export function cachedStyleFor(
  job: StyleCacheState | undefined,
  input: Pick<StylePassRequest, 'sourceLang' | 'targetLang'>,
): { styleBible: TranslationStyleBible | null; glossary: TranslationGlossaryEntry[] } | null {
  if (!job) return null;

  const glossary = Array.isArray(job.glossary) ? job.glossary : [];
  // Re-validate the stored bible: an empty object or a stale shape is not a
  // cache hit, and the prompt receives only capped, plain-text fields.
  const styleBible = job.styleBible ? readStyleBible(job.styleBible) : null;
  if (!styleBible && glossary.length === 0) return null;
  if (normalizeLang(job.sourceLang) !== normalizeLang(input.sourceLang)) return null;
  if (normalizeLang(job.targetLang) !== normalizeLang(input.targetLang)) return null;

  return { styleBible, glossary };
}

/**
 * Copy a successful pass onto a job without touching its other fields. A
 * degraded result leaves the job exactly as it was, so an old bible is not
 * erased by a transient model failure.
 */
export function applyStyleCache(
  job: TranslationJob,
  result: StylePassResult,
): TranslationJob {
  if (result.degraded) return job;

  return {
    ...job,
    styleBible: result.styleBible ?? job.styleBible,
    glossary: result.glossary,
  };
}

interface MemoryStyle {
  styleBible: TranslationStyleBible | null;
  glossary: TranslationGlossaryEntry[];
}

const memoryCache = new Map<string, MemoryStyle>();

function readMemory(key: string): MemoryStyle | null {
  const hit = memoryCache.get(key);
  if (!hit) return null;

  // Refresh insertion order so the bound evicts the least recently used.
  memoryCache.delete(key);
  memoryCache.set(key, hit);
  return hit;
}

function remember(key: string, value: MemoryStyle): void {
  if (memoryCache.size >= STYLE_CACHE_LIMIT) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(key, value);
}

/** Phase 6 tests use this; production never needs to clear the cache. */
export function clearStyleCache(): void {
  memoryCache.clear();
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('The style pass was cancelled.', 'AbortError');
}

/**
 * Run the style pass, reusing a job or memory hit first.
 *
 * Every model/parse failure returns `degraded: true` with an empty bible and a
 * machine failure code; it never rejects, except when the caller aborted.
 */
export async function runStylePass(
  request: StylePassRequest,
  options: StylePassOptions,
): Promise<StylePassResult> {
  const rawModel = request.model ?? options.connection.model;
  const model = typeof rawModel === 'string' ? rawModel.trim() : '';
  const cacheKey = styleCacheKey({
    bookHash: request.bookHash,
    sourceLang: request.sourceLang,
    targetLang: request.targetLang,
    model,
    ...(request.styleVersion !== undefined ? { styleVersion: request.styleVersion } : {}),
  });
  const sample = buildStyleSample(request.chapters);
  // A missing book hash cannot safely key a cross-book memory hit; the job's
  // own stored bible is still a safe durable cache.
  const memorySafe =
    typeof request.bookHash === 'string' && request.bookHash.trim().length > 0;

  if (request.signal?.aborted) throw abortReason(request.signal);

  if (!options.force) {
    const memory = memorySafe ? readMemory(cacheKey) : null;
    if (memory) {
      return {
        ...memory,
        cacheKey,
        cached: true,
        degraded: false,
        sampleWords: sample.words,
      };
    }

    const durable = cachedStyleFor(options.job, request);
    if (durable) {
      if (memorySafe) remember(cacheKey, durable);
      return {
        ...durable,
        cacheKey,
        cached: true,
        degraded: false,
        sampleWords: sample.words,
      };
    }
  }

  if (request.signal?.aborted) throw abortReason(request.signal);

  if (!sample.text) {
    return {
      styleBible: null,
      glossary: [],
      cacheKey,
      cached: false,
      degraded: true,
      sampleWords: 0,
      failure: 'empty-sample',
    };
  }

  const prompt = buildStylePrompt({
    sample: sample.text,
    sourceLang: request.sourceLang,
    targetLang: request.targetLang,
  });

  let raw = '';
  let finished = false;

  try {
    const iterator = options.connection
      .stream({
        system: prompt.system,
        prompt: prompt.prompt,
        maxTokens: STYLE_MAX_TOKENS,
        temperature: STYLE_TEMPERATURE,
        ...(request.signal ? { signal: request.signal } : {}),
      })
      [Symbol.asyncIterator]();

    try {
      for (;;) {
        const next = await iterator.next();
        if (next.done) {
          finished = true;
          break;
        }
        if (request.signal?.aborted) break;
        if (typeof next.value !== 'string' || next.value.length === 0) continue;

        raw += next.value;
        if (raw.length >= STYLE_RESPONSE_MAX_CHARS) {
          raw = raw.slice(0, STYLE_RESPONSE_MAX_CHARS);
          break;
        }
      }
    } finally {
      if (!finished) {
        // Do not await: a transport that ignores the signal may never resolve.
        try {
          const closing = iterator.return?.(undefined as never);
          if (closing) void Promise.resolve(closing).catch(() => {});
        } catch {
          // The original error or result is the one worth reporting.
        }
      }
    }
  } catch {
    if (request.signal?.aborted) throw abortReason(request.signal);
    return {
      styleBible: null,
      glossary: [],
      cacheKey,
      cached: false,
      degraded: true,
      sampleWords: sample.words,
      failure: 'model-error',
    };
  }

  if (request.signal?.aborted) throw abortReason(request.signal);

  const parsed = parseStyleJson(raw);
  if (parsed.degraded) {
    return {
      styleBible: null,
      glossary: [],
      cacheKey,
      cached: false,
      degraded: true,
      sampleWords: sample.words,
      failure: 'empty-response',
    };
  }

  const value: MemoryStyle = {
    styleBible: parsed.styleBible,
    glossary: parsed.glossary,
  };
  if (memorySafe) remember(cacheKey, value);

  return {
    ...value,
    cacheKey,
    cached: false,
    degraded: false,
    sampleWords: sample.words,
  };
}
