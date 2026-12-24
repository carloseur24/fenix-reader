/**
 * The fast define/translate contract.
 *
 * One selected word or phrase becomes one model call. There is no planner, no
 * book retrieval, no citation and no task: the panel shows the answer and the
 * reader keeps reading. This module owns the shapes; `run.ts` owns the call,
 * `prompts.ts` the instruction, `parse.ts` the tolerant reader and `cache.ts`
 * the in-memory repeat.
 *
 * ---------------------------------------------------------------------------
 * EXPECTED MODEL ENVELOPE
 * ---------------------------------------------------------------------------
 * `prompts.ts` asks for exactly one JSON object and no prose around it:
 *
 *   {
 *     "translation": "the selection in the target language",
 *     "meaning": "a short definition in the target language",
 *     "examples": [{ "source": "a short example", "target": "its translation" }],
 *     "registerNote": "register or usage note, in the target language",
 *     "uncertain": false
 *   }
 *
 * Rules the prompt and the parser share:
 *   - answer in the target language; do not answer in the book's language just
 *     because the selection is in it;
 *   - `translation` is required for translate, `meaning` for define; the other
 *     field may be empty;
 *   - at most four examples, each side at most 600 characters;
 *   - when the word is ambiguous or the model is not sure, set
 *     `"uncertain": true` and say what is uncertain in `meaning`. Never invent
 *     a meaning to fill the envelope;
 *   - no book search, no citations, no page numbers, no follow-up task.
 *
 * A reply that is not a usable envelope is not an error: `parse.ts` degrades it
 * to the raw text and the panel still has something to show. Only transport
 * failures (no provider, auth, network, hard deadline with no complete
 * envelope) reach the caller as a typed `ByokError`.
 *
 * No browser API at module scope: Astro can import these types during SSR.
 */

export type QuickKind = 'define' | 'translate';

/** One bilingual example pair. Both sides are always present after parsing. */
export interface QuickExample {
  source: string;
  target: string;
}

/**
 * The reader-facing answer. `latencyMs` is measured end to end (provider
 * resolution included) and `cached` is true only for a memory hit, where the
 * latency is effectively zero.
 */
export interface QuickResult {
  kind: QuickKind;
  /** Present for translate, and for define when the model supplied one. */
  translation?: string;
  /** Present for define, and for translate when a sense note is useful. */
  meaning?: string;
  examples: QuickExample[];
  /** Formal/informal, dated, technical, regional… one line at most. */
  registerNote?: string;
  latencyMs: number;
  cached: boolean;
  /**
   * The model marked the answer as uncertain. The panel should keep the
   * caveat visible instead of presenting the guess as a fact.
   */
  uncertain?: boolean;
}

/**
 * The public call. `text` is the selection (or a phrase extracted from a typed
 * goal), `context` is the containing sentence when the reader has one.
 */
export interface QuickActionRequest {
  kind: QuickKind;
  text: string;
  /** The containing sentence, capped before it reaches the prompt. */
  context?: string;
  /**
   * BCP-47-ish tag or a plain name (`en`, `es`, `Spanish`). The model answers
   * in this language. Required: a missing target would silently answer in the
   * wrong language.
   */
  targetLang: string;
  /** Optional hint; the model detects the source language when omitted. */
  sourceLang?: string;
  /** Stop button and caller cancellation. */
  signal?: AbortSignal;
  /** Raw model deltas, for a loading line. Best-effort; never awaited. */
  onDelta?: (delta: string) => void;
}

/**
 * One streamed request after prompts and connection resolution. Both the BYOK
 * and hosted transports implement this seam without touching the quick engine.
 */
export interface QuickStreamRequest {
  system: string;
  prompt: string;
  maxTokens: number;
  temperature: number;
  /** Internal signal: caller abort, soft deadline or hard deadline. */
  signal?: AbortSignal;
}

/**
 * A resolved model connection. `model` is part of the cache key, so switching
 * models cannot serve another model's answer. `stream` is called only on a
 * cache miss, which keeps a hit free of key decryption and network work.
 */
export interface QuickConnection {
  /** Stable model id used in the cache key. */
  model: string;
  /** Provider label for timeout/error sentences; defaults to "The model". */
  label?: string;
  stream(request: QuickStreamRequest): AsyncIterable<string>;
}

/** Optional seams for tests and for the hosted transport. */
export interface QuickRunOptions {
  /** Pre-resolved connection; omitted means "the reader's current BYOK". */
  connection?: QuickConnection;
  /** Override the 5 s first-token deadline (tests). */
  softDeadlineMs?: number;
  /** Override the 12 s hard deadline (tests). */
  hardDeadlineMs?: number;
  /** Clock injection (tests). */
  now?: () => number;
}

/**
 * What `classifyQuickIntent` returns. `text` is absent when the goal points at
 * the active selection ("define this", "translate it"); the caller then uses
 * the selection text. `null` means "not confident, let the agent handle it".
 */
export interface QuickIntent {
  kind: QuickKind;
  text?: string;
  /** Language the answer should be written in, inferred from the goal. */
  targetLang: string;
}

/** The one call's budget, shared by the prompt and the transport. */
export const QUICK_MAX_TOKENS = 320;
export const QUICK_TEMPERATURE = 0.2;

/** First token target. No token by then means the request is not worth 12 s. */
export const QUICK_SOFT_DEADLINE_MS = 5_000;
/** Absolute ceiling so a dead request cannot hang the panel. */
export const QUICK_HARD_DEADLINE_MS = 12_000;

/** Prompt bounds. The selection module caps quotes at 4,000; this path is for
 *  a word or phrase, so it sends far less. */
export const QUICK_TEXT_LIMIT = 1_200;
export const QUICK_CONTEXT_LIMIT = 500;

/** Parser bounds. */
export const QUICK_FIELD_LIMIT = 600;
export const QUICK_MAX_EXAMPLES = 4;

/** A definition/translation goal longer than this goes to the agent. */
export const QUICK_GOAL_MAX_CHARS = 180;
export const QUICK_GOAL_MAX_WORDS = 20;
/** A phrase lifted out of a goal is shorter still. */
export const QUICK_PHRASE_MAX_CHARS = 120;
export const QUICK_PHRASE_MAX_WORDS = 12;
