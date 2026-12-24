/**
 * The chapter translation engine: one streamed request per batch, strict ids,
 * bounded recovery.
 *
 * Contract with the model:
 *
 *   {"paragraphs":[{"id":"p0.1","translation":"…","note":"optional"}]}
 *
 * The engine accepts only ids that were in the request. Extra ids, duplicate
 * ids and entries with an empty translation are dropped. Missing ids are
 * retried one paragraph at a time; a reply that is not JSON at all gets one
 * model repair call, then the same per-paragraph fallback. A model failure
 * never silently produces a short chapter: the caller gets a typed error that
 * carries the partial pairs and token counts already paid for.
 *
 * Timeout policy: a batch that exceeds the deadline is split in half at a
 * paragraph boundary and each half is attempted once. A half that times out
 * again fails the batch with a retryable error; the other half still gets its
 * chance, so a partial chapter is worth keeping. A 429/402 maps to a pause code
 * the runner turns into a paused job with one sentence.
 *
 * Token accounting: a connection may yield `{usage}` pieces. When it does not
 * (today's `streamChat` yields text only), counts fall back to the documented
 * word/character estimate. The store still gets honest counters either way.
 *
 * The engine is transport-agnostic and never imports the AI runtime at module
 * scope; Phase 5 adapts `streamChat` into `TranslationEngineConnection`.
 * No browser API at module scope.
 */

import { MAX_TOKENS as TRANSPORT_MAX_TOKENS } from '../ai/stream';
import { isByokError, type ByokError } from '../byok/errors';
import { sourceUnits } from './chunk';
import {
  estimateInputTokens,
  TRANSLATION_MAX_REQUEST_OUTPUT_TOKENS,
} from './cost';
import { extractJsonObject, repairJsonText, sanitizePlainText } from './json';
import {
  buildBatchPrompt,
  type BatchParagraph,
  type TranslationPrompt,
} from './prompts';
import type { TranslationStreamRequest } from './style';
import {
  MAX_TRANSLATION_NOTE_CHARS,
  MAX_TRANSLATION_PAIR_CHARS,
  type TranslationGlossaryEntry,
  type TranslationPair,
  type TranslationStyleBible,
} from './types';

/** Hard wall around one streamed batch. A second timeout fails the batch. */
export const TRANSLATION_BATCH_TIMEOUT_MS = 120_000;
export const TRANSLATION_TEMPERATURE = 0.3;
/** A runaway reply is stopped rather than buffered without a bound. */
export const TRANSLATION_REPLY_MAX_CHARS = 256_000;

/* ------------------------------------------------------------------ */
/* Transport seam                                                      */
/* ------------------------------------------------------------------ */

/**
 * Provider usage when the connection can expose it. All spellings models and
 * gateways use are accepted; missing fields fall back to the estimate.
 */
export interface TranslationStreamUsage {
  inputTokens?: number;
  outputTokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  promptTokens?: number;
  completionTokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
}

/** A richer stream piece. A plain string is the ordinary case. */
export interface TranslationStreamObject {
  text?: unknown;
  delta?: unknown;
  content?: unknown;
  usage?: TranslationStreamUsage;
  inputTokens?: unknown;
  outputTokens?: unknown;
}

export type TranslationStreamPiece = string | TranslationStreamObject;

/**
 * The narrow transport contract. It is compatible with Phase 2's
 * `TranslationConnection` (text only), and may additionally expose
 * `streamWithUsage` when a caller can report exact provider token counts.
 */
export interface TranslationEngineConnection {
  /** Stable model id; used by the style cache key on the Phase 2 side. */
  model: string;
  /** Provider label for error sentences; defaults to "The model". */
  label?: string;
  stream(request: TranslationStreamRequest): AsyncIterable<string>;
  /**
   * Optional richer stream. When present the engine prefers it and reads
   * `{usage}` pieces; otherwise counts fall back to the documented estimate.
   */
  streamWithUsage?(
    request: TranslationStreamRequest,
  ): AsyncIterable<TranslationStreamPiece>;
}

/* ------------------------------------------------------------------ */
/* Typed failures                                                      */
/* ------------------------------------------------------------------ */

export type TranslationEngineFailureCode =
  | 'aborted'
  | 'config'
  | 'rate-limit'
  | 'payment'
  | 'timeout'
  | 'malformed'
  | 'incomplete'
  | 'provider';

const FAILURE_MESSAGES: Record<TranslationEngineFailureCode, string> = {
  aborted: 'Translation was stopped.',
  config: 'The AI provider is not configured. Check the AI settings, then resume.',
  'rate-limit': 'The provider is rate-limiting translation. Wait a minute, then resume.',
  payment: 'The provider refused the request for billing reasons. Check the account, then resume.',
  timeout: 'The translation request timed out. Retry this chapter.',
  malformed: 'The model returned an unusable reply after a repair attempt. Retry this chapter.',
  incomplete: 'The model skipped some paragraphs after retrying them. Retry this chapter.',
  provider: 'The provider failed during translation. Retry this chapter.',
};

/**
 * One batch failure. `pairs` is the full input paragraph list with whatever
 * was translated before the failure, so the runner can persist a partial
 * chapter atomically instead of losing it.
 */
export class TranslationEngineError extends Error {
  readonly code: TranslationEngineFailureCode;
  readonly retryable: boolean;
  /** True when the runner should pause the job rather than discard it. */
  readonly pause: boolean;
  pairs: TranslationPair[] = [];
  missingIds: string[] = [];
  tokensIn = 0;
  tokensOut = 0;

  constructor(init: {
    code: TranslationEngineFailureCode;
    message?: string;
    cause?: unknown;
  }) {
    super(init.message ?? FAILURE_MESSAGES[init.code]);
    this.name = 'TranslationEngineError';
    this.code = init.code;
    this.retryable = init.code !== 'aborted';
    this.pause = init.code !== 'aborted';
    if (init.cause !== undefined) {
      (this as { cause?: unknown }).cause = init.cause;
    }
    Object.setPrototypeOf(this, TranslationEngineError.prototype);
  }
}

export function isTranslationEngineError(
  value: unknown,
): value is TranslationEngineError {
  return value instanceof TranslationEngineError;
}

function failure(
  code: TranslationEngineFailureCode,
  cause?: unknown,
): TranslationEngineError {
  return new TranslationEngineError({
    code,
    ...(cause !== undefined ? { cause } : {}),
  });
}

function mapByok(error: ByokError): TranslationEngineError {
  if (error.kind === 'rate_limit' || error.status === 429) {
    return failure('rate-limit', error);
  }
  if (error.kind === 'payment' || error.status === 402) {
    return failure('payment', error);
  }
  if (error.kind === 'aborted') return failure('aborted', error);
  if (error.kind === 'timeout') return failure('timeout', error);
  if (
    error.kind === 'config' ||
    error.kind === 'auth' ||
    error.kind === 'forbidden'
  ) {
    return failure('config', error);
  }
  return failure('provider', error);
}

function asEngineError(error: unknown): TranslationEngineError {
  if (error instanceof TranslationEngineError) return error;
  if (isByokError(error)) return mapByok(error);
  if (error instanceof Error && error.name === 'AbortError') {
    return failure('aborted', error);
  }
  return failure('provider', error);
}

/** Provider/config problems stop the retry loop; a bad reply is per-paragraph. */
function isTerminal(code: TranslationEngineFailureCode): boolean {
  return (
    code === 'aborted' ||
    code === 'config' ||
    code === 'rate-limit' ||
    code === 'payment' ||
    code === 'provider'
  );
}

/* ------------------------------------------------------------------ */
/* Request and result shapes                                           */
/* ------------------------------------------------------------------ */

export interface TranslateBatchRequest {
  /** The exact output paragraphs for this request. */
  paragraphs: readonly BatchParagraph[];
  /** At most the two source paragraphs before the batch; read-only context. */
  previous?: readonly string[];
  sourceLang: string;
  targetLang: string;
  styleBible?: TranslationStyleBible | null;
  glossary?: readonly TranslationGlossaryEntry[];
  signal?: AbortSignal;
  /** Overrides the engine/options deadline for this batch. */
  batchTimeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
}

export interface TranslateBatchOptions {
  connection: TranslationEngineConnection;
  /** Defaults to 120 s. */
  batchTimeoutMs?: number;
  /** Defaults to 1,200; clamped to the transport's 2,048 ceiling. */
  maxTokens?: number;
  /** Defaults to 0.3. */
  temperature?: number;
}

export interface TranslationBatchResult {
  /** One pair per input paragraph, in input order, ids exactly once. */
  pairs: TranslationPair[];
  tokensIn: number;
  tokensOut: number;
  /** True when local JSON repair or a model repair call was needed. */
  repaired: boolean;
}

interface TranslationEntry {
  id: string;
  translation: string;
  note?: string;
}

interface ParsedReply {
  /** True when the reply was a recognized envelope, even if incomplete. */
  valid: boolean;
  entries: TranslationEntry[];
  repaired: boolean;
}

interface UsageCounter {
  input: number;
  output: number;
}

interface SegmentContext {
  request: TranslateBatchRequest;
  options: TranslateBatchOptions;
  /** One read-only source context per paragraph id. */
  previousById: Map<string, string[]>;
  translations: Map<string, { translation: string; note?: string }>;
  usage: UsageCounter;
  repaired: boolean;
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
}

interface SegmentFlags {
  allowSplit: boolean;
  allowFallback: boolean;
}

interface CollectedReply {
  text: string;
  inputTokens: number;
  outputTokens: number;
  sawInput: boolean;
  sawOutput: boolean;
}

class StreamTimeout extends Error {}
class StreamTooLarge extends Error {}

class StreamAborted extends Error {
  readonly reason: unknown;

  constructor(reason: unknown) {
    super('The translation stream was aborted.');
    this.name = 'StreamAborted';
    this.reason = reason;
  }
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNonNegative(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    return value.map((entry) => textValue(entry)).filter(Boolean).join(' ');
  }
  if (isRecord(value)) {
    for (const key of ['text', 'content', 'translation', 'translated', 'value', 'target']) {
      const text = textValue(value[key]);
      if (text.trim()) return text;
    }
  }
  return '';
}

function firstRecordText(
  record: Record<string, unknown>,
  keys: readonly string[],
): string {
  for (const key of keys) {
    const value = textValue(record[key]);
    if (value.trim()) return value;
  }
  return '';
}

function sourceText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const clean = value
    .replace(/\u00a0/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= limit) return clean;
  return Array.from(clean).slice(0, limit).join('');
}

function cleanParagraphs(input: readonly BatchParagraph[]): BatchParagraph[] {
  const paragraphs: BatchParagraph[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(input)) return paragraphs;

  for (const paragraph of input) {
    const id = sanitizePlainText(paragraph?.id, 64);
    const text = sourceText(paragraph?.text, MAX_TRANSLATION_PAIR_CHARS);
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    paragraphs.push({ id, text });
  }

  return paragraphs;
}

function cleanPrevious(input: readonly string[] | undefined): string[] {
  if (!Array.isArray(input)) return [];
  const previous: string[] = [];
  for (const entry of input.slice(-2)) {
    const text = sourceText(entry, MAX_TRANSLATION_PAIR_CHARS);
    if (text) previous.push(text);
  }
  return previous;
}

function resolveMaxTokens(
  request: TranslateBatchRequest,
  options: TranslateBatchOptions,
): number {
  const raw = request.maxTokens ?? options.maxTokens ?? TRANSLATION_MAX_REQUEST_OUTPUT_TOKENS;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return TRANSLATION_MAX_REQUEST_OUTPUT_TOKENS;
  }
  return Math.min(TRANSPORT_MAX_TOKENS, Math.max(1, Math.floor(raw)));
}

function resolveTemperature(
  request: TranslateBatchRequest,
  options: TranslateBatchOptions,
): number {
  const raw = request.temperature ?? options.temperature ?? TRANSLATION_TEMPERATURE;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return TRANSLATION_TEMPERATURE;
  return Math.min(2, Math.max(0, raw));
}

function resolveTimeout(
  request: TranslateBatchRequest,
  options: TranslateBatchOptions,
): number {
  const raw =
    request.batchTimeoutMs ?? options.batchTimeoutMs ?? TRANSLATION_BATCH_TIMEOUT_MS;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return TRANSLATION_BATCH_TIMEOUT_MS;
  }
  return Math.min(600_000, Math.max(1, Math.floor(raw)));
}

/** Approximate source units; unspsaced scripts count one unit per character. */
function sourceWords(paragraphs: readonly BatchParagraph[]): number {
  return paragraphs.reduce((total, paragraph) => total + sourceUnits(paragraph.text), 0);
}

function recordUsage(
  context: SegmentContext,
  words: number,
  reply: CollectedReply,
): void {
  const input = reply.sawInput
    ? Math.max(0, Math.round(reply.inputTokens))
    : estimateInputTokens(words);
  const output = reply.sawOutput
    ? Math.max(0, Math.round(reply.outputTokens))
    : reply.text.length > 0
      ? Math.max(1, sourceUnits(reply.text), Math.ceil(reply.text.length / 4))
      : 0;

  context.usage.input += input;
  context.usage.output += output;
}

/* ------------------------------------------------------------------ */
/* Streaming                                                           */
/* ------------------------------------------------------------------ */

function usageFromPiece(piece: TranslationStreamObject): {
  input?: number;
  output?: number;
} {
  const usage = isRecord(piece.usage) ? piece.usage : undefined;
  const input =
    finiteNonNegative(usage?.inputTokens) ??
    finiteNonNegative(usage?.input_tokens) ??
    finiteNonNegative(usage?.promptTokens) ??
    finiteNonNegative(usage?.prompt_tokens) ??
    finiteNonNegative(piece.inputTokens);
  const output =
    finiteNonNegative(usage?.outputTokens) ??
    finiteNonNegative(usage?.output_tokens) ??
    finiteNonNegative(usage?.completionTokens) ??
    finiteNonNegative(usage?.completion_tokens) ??
    finiteNonNegative(piece.outputTokens);
  return {
    ...(input !== null ? { input } : {}),
    ...(output !== null ? { output } : {}),
  };
}

function textFromPiece(piece: TranslationStreamObject): string {
  for (const key of ['text', 'delta', 'content'] as const) {
    const value = piece[key];
    if (typeof value === 'string') return value;
  }
  return '';
}

/**
 * Read one stream with a hard deadline and a cancellation gate.
 *
 * `Promise.race` is deliberate: a transport that ignores its AbortSignal must
 * still free the runner. On timeout the iterator is closed without awaiting it,
 * so a stuck provider cannot hold the chapter forever.
 */
async function collectStream(
  connection: TranslationEngineConnection,
  request: TranslationStreamRequest,
  timeoutMs: number,
): Promise<CollectedReply> {
  const signal = request.signal;
  if (signal?.aborted) throw new StreamAborted(signal.reason);

  const controller = new AbortController();
  let timedOut = false;
  let gateOpen = true;
  let rejectGate: ((reason: unknown) => void) | null = null;

  const gate = new Promise<never>((_, reject) => {
    rejectGate = (reason) => {
      if (!gateOpen) return;
      gateOpen = false;
      reject(reason);
    };
  });
  // A gate rejection is always consumed by a race; this keeps a late rejection
  // from becoming an unhandled promise if the loop already finished.
  void gate.catch(() => undefined);

  const timer = setTimeout(() => {
    timedOut = true;
    rejectGate?.(new StreamTimeout());
    try {
      controller.abort(new DOMException('Translation timed out.', 'TimeoutError'));
    } catch {
      controller.abort();
    }
  }, timeoutMs);

  const onAbort = (): void => {
    rejectGate?.(new StreamAborted(signal?.reason));
    try {
      controller.abort(signal?.reason);
    } catch {
      controller.abort();
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const reply: CollectedReply = {
    text: '',
    inputTokens: 0,
    outputTokens: 0,
    sawInput: false,
    sawOutput: false,
  };
  let finished = false;
  let iterator: AsyncIterator<TranslationStreamPiece> | null = null;

  try {
    const source: AsyncIterable<TranslationStreamPiece> = connection.streamWithUsage
      ? connection.streamWithUsage({ ...request, signal: controller.signal })
      : connection.stream({ ...request, signal: controller.signal });
    iterator = source[Symbol.asyncIterator]();

    for (;;) {
      const next = await Promise.race([iterator.next(), gate]);
      if (next.done) {
        finished = true;
        break;
      }

      const piece = next.value;
      if (typeof piece === 'string') {
        if (piece) reply.text += piece;
      } else if (piece && typeof piece === 'object') {
        const text = textFromPiece(piece);
        if (text) reply.text += text;

        const usage = usageFromPiece(piece);
        if (usage.input !== undefined) {
          reply.sawInput = true;
          reply.inputTokens = Math.max(reply.inputTokens, usage.input);
        }
        if (usage.output !== undefined) {
          reply.sawOutput = true;
          reply.outputTokens = Math.max(reply.outputTokens, usage.output);
        }
      }

      if (reply.text.length > TRANSLATION_REPLY_MAX_CHARS) {
        throw new StreamTooLarge('The translation reply was too large.');
      }
    }
  } catch (error) {
    if (timedOut) throw new StreamTimeout();
    if (signal?.aborted) throw new StreamAborted(signal.reason);
    throw error;
  } finally {
    gateOpen = false;
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    if (!finished && iterator) {
      try {
        const closing = iterator.return?.(undefined as never);
        if (closing) void Promise.resolve(closing).catch(() => undefined);
      } catch {
        // The transport is already gone.
      }
    }
  }

  if (timedOut) throw new StreamTimeout();
  if (signal?.aborted) throw new StreamAborted(signal.reason);
  return reply;
}

async function callOnce(
  context: SegmentContext,
  prompt: TranslationPrompt,
): Promise<CollectedReply> {
  const request: TranslationStreamRequest = {
    system: prompt.system,
    prompt: prompt.prompt,
    maxTokens: context.maxTokens,
    temperature: context.temperature,
    ...(context.request.signal ? { signal: context.request.signal } : {}),
  };

  try {
    return await collectStream(
      context.options.connection,
      request,
      context.timeoutMs,
    );
  } catch (error) {
    if (context.request.signal?.aborted) throw failure('aborted', error);
    if (error instanceof TranslationEngineError) throw error;
    if (error instanceof StreamAborted) throw failure('aborted', error.reason);
    if (error instanceof StreamTimeout) throw failure('timeout', error);
    if (error instanceof StreamTooLarge) throw failure('provider', error);
    if (isByokError(error)) throw mapByok(error);
    if (error instanceof Error && error.name === 'AbortError') {
      throw failure('aborted', error);
    }
    throw failure('provider', error);
  }
}

/* ------------------------------------------------------------------ */
/* JSON parsing                                                        */
/* ------------------------------------------------------------------ */

function stripOuterFence(value: string): string {
  const trimmed = value.trim();
  const fenced = /^```[^\n]*\n([\s\S]*?)\n```\s*$/.exec(trimmed);
  return fenced?.[1]?.trim() ?? trimmed;
}

/** Balanced `{…}` or `[…]`, ignoring brackets inside JSON strings. */
function scanBalanced(
  text: string,
  start: number,
  open: string,
  close: string,
  limit: number,
): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < limit; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === open) {
      depth += 1;
      continue;
    }
    if (char !== close) continue;

    depth -= 1;
    if (depth === 0) return text.slice(start, index + 1);
    if (depth < 0) return null;
  }

  return null;
}

function extractJsonArray(
  raw: string,
): { value: unknown; repaired: boolean } | null {
  const text = stripOuterFence(raw);
  if (!text) return null;

  const limit = Math.min(text.length, 80_000);
  let from = 0;

  for (let candidate = 0; candidate < 16; candidate += 1) {
    const start = text.indexOf('[', from);
    if (start === -1 || start >= limit) return null;

    const slice = scanBalanced(text, start, '[', ']', limit);
    if (slice) {
      try {
        return { value: JSON.parse(slice), repaired: false };
      } catch {
        try {
          return { value: JSON.parse(repairJsonText(slice)), repaired: true };
        } catch {
          // Keep scanning after this opening bracket.
        }
      }
    }
    from = start + 1;
  }

  return null;
}

function findRepairedObject(
  text: string,
): { value: unknown; repaired: boolean } | null {
  const limit = Math.min(text.length, 80_000);
  let from = 0;

  for (let candidate = 0; candidate < 16; candidate += 1) {
    const start = text.indexOf('{', from);
    if (start === -1 || start >= limit) return null;

    const slice = scanBalanced(text, start, '{', '}', limit);
    if (slice) {
      try {
        return { value: JSON.parse(repairJsonText(slice)), repaired: true };
      } catch {
        // Try the next opening brace.
      }
    }
    from = start + 1;
  }

  return null;
}

function parseJsonObjectAt(
  text: string,
  start: number,
): { value: unknown; repaired: boolean } | null {
  const limit = Math.min(text.length, 80_000);
  const slice = scanBalanced(text, start, '{', '}', limit);
  if (!slice) return null;

  try {
    return { value: JSON.parse(slice), repaired: false };
  } catch {
    try {
      return { value: JSON.parse(repairJsonText(slice)), repaired: true };
    } catch {
      return null;
    }
  }
}

function parseJsonValue(raw: string): { value: unknown; repaired: boolean } | null {
  const text = stripOuterFence(raw);
  if (!text) return null;

  const first = text.trimStart()[0] ?? '';

  // A reply that starts with the envelope character is held to that root. A
  // truncated outer object must not be salvaged as its first inner entry: that
  // is a malformed reply, and the caller needs the repair call.
  if (first === '{') {
    return parseJsonObjectAt(text, text.indexOf('{'));
  }
  if (first === '[') {
    return extractJsonArray(text);
  }

  const objectAt = text.indexOf('{');
  const arrayAt = text.indexOf('[');
  const arrayFirst = arrayAt !== -1 && (objectAt === -1 || arrayAt < objectAt);
  const order: Array<'object' | 'array'> = arrayFirst
    ? ['array', 'object']
    : ['object', 'array'];

  for (const kind of order) {
    if (kind === 'object') {
      const strict = extractJsonObject(text);
      if (strict) return { value: strict.value, repaired: false };
      const repaired = findRepairedObject(text);
      if (repaired) return repaired;
    } else {
      const array = extractJsonArray(text);
      if (array) return array;
    }
  }

  try {
    return { value: JSON.parse(repairJsonText(text)), repaired: true };
  } catch {
    return null;
  }
}

function mapToEntries(
  record: Record<string, unknown>,
  expected: ReadonlySet<string>,
): unknown[] | null {
  const keys = Object.keys(record).filter((key) => expected.has(key));
  if (keys.length === 0) return null;

  return keys.map((key) => {
    const value = record[key];
    if (typeof value === 'string') return { id: key, translation: value };
    if (isRecord(value)) return { ...value, id: key };
    return null;
  });
}

/**
 * Find the array of paragraph entries in a reply. Wrappers (`data`, `result`)
 * and an id→translation map are accepted; a record with unknown keys is not.
 */
function entryList(
  value: unknown,
  expected: ReadonlySet<string>,
  depth = 0,
): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return null;

  for (const key of [
    'paragraphs',
    'paragraph',
    'translations',
    'items',
    'results',
    'entries',
    'data',
    'output',
    'result',
    'response',
  ]) {
    const nested = value[key];
    if (Array.isArray(nested)) return nested;
    if (isRecord(nested)) {
      if (
        'id' in nested ||
        'paragraphId' in nested ||
        'translation' in nested ||
        'translated' in nested
      ) {
        return [nested];
      }
      const mapped = mapToEntries(nested, expected);
      if (mapped) return mapped;
    }
    if (typeof nested === 'string' && nested.trim()) {
      const parsed = parseJsonValue(nested);
      if (parsed) {
        const list = entryList(parsed.value, expected, depth + 1);
        if (list) return list;
      }
    }
  }

  const mapped = mapToEntries(value, expected);
  if (mapped) return mapped;

  if (expected.size === 1 && ('translation' in value || 'translated' in value || 'text' in value)) {
    return [value];
  }

  if (
    (typeof value.id === 'string' || typeof value.paragraphId === 'string') &&
    ('translation' in value || 'translated' in value || 'text' in value)
  ) {
    return [value];
  }

  if (depth < 2) {
    for (const key of ['data', 'result', 'output', 'response']) {
      const nested = value[key];
      if (isRecord(nested) || Array.isArray(nested)) {
        const list = entryList(nested, expected, depth + 1);
        if (list) return list;
      }
    }
  }

  return null;
}

function normalizeEntry(
  raw: unknown,
  expected: ReadonlySet<string>,
): TranslationEntry | null {
  if (Array.isArray(raw)) {
    if (raw.length < 2) return null;
    const id = sanitizePlainText(raw[0], 64);
    const translation = sanitizePlainText(
      textValue(raw[1]),
      MAX_TRANSLATION_PAIR_CHARS,
    );
    if (!id || !translation || !expected.has(id)) return null;
    return { id, translation };
  }

  if (!isRecord(raw)) return null;

  let id = sanitizePlainText(
    firstRecordText(raw, ['id', 'paragraphId', 'paragraph_id', 'key', 'sourceId']),
    64,
  );
  if (!id && expected.size === 1) id = [...expected][0] ?? '';
  if (!id || !expected.has(id)) return null;

  const translation = sanitizePlainText(
    firstRecordText(raw, [
      'translation',
      'translated',
      'target',
      'text',
      'translationText',
      'content',
    ]),
    MAX_TRANSLATION_PAIR_CHARS,
  );
  if (!translation) return null;

  const note = sanitizePlainText(
    firstRecordText(raw, ['note', 'notes', 'translatorNote', 'translator_note']),
    MAX_TRANSLATION_NOTE_CHARS,
  );

  return { id, translation, ...(note ? { note } : {}) };
}

function parseBatchReply(
  raw: string,
  expected: ReadonlySet<string>,
): ParsedReply {
  const parsed = parseJsonValue(raw);
  if (!parsed) return { valid: false, entries: [], repaired: false };

  const list = entryList(parsed.value, expected);
  if (!list) return { valid: false, entries: [], repaired: parsed.repaired };

  const entries: TranslationEntry[] = [];
  const seen = new Set<string>();

  for (const item of list) {
    const entry = normalizeEntry(item, expected);
    if (!entry || seen.has(entry.id)) continue;
    seen.add(entry.id);
    entries.push(entry);
  }

  return { valid: true, entries, repaired: parsed.repaired };
}

/* ------------------------------------------------------------------ */
/* Prompting                                                           */
/* ------------------------------------------------------------------ */

function promptFor(
  context: SegmentContext,
  paragraphs: readonly BatchParagraph[],
  previous: readonly string[],
): TranslationPrompt {
  return buildBatchPrompt({
    sourceLang: context.request.sourceLang,
    targetLang: context.request.targetLang,
    styleBible: context.request.styleBible ?? null,
    glossary: context.request.glossary ?? [],
    previous,
    paragraphs,
  });
}

function repairPrompt(prompt: TranslationPrompt, count: number): TranslationPrompt {
  return {
    system: prompt.system,
    prompt: [
      prompt.prompt,
      '',
      'REPAIR',
      'The previous reply for this batch was rejected because it was not one valid JSON object in the RETURN FORMAT above.',
      `Reply again with the complete JSON object for all ${count} paragraph${count === 1 ? '' : 's'}. No prose, no fences, no omissions.`,
    ].join('\n'),
  };
}

type BatchReply = ParsedReply;

async function requestBatch(
  context: SegmentContext,
  paragraphs: readonly BatchParagraph[],
  previous: readonly string[],
  allowRepair: boolean,
): Promise<BatchReply> {
  const expected = new Set(paragraphs.map((paragraph) => paragraph.id));
  const words = sourceWords(paragraphs);
  const prompt = promptFor(context, paragraphs, previous);

  const first = await callOnce(context, prompt);
  recordUsage(context, words, first);
  const parsed = parseBatchReply(first.text, expected);
  if (parsed.valid) {
    context.repaired = context.repaired || parsed.repaired;
    return parsed;
  }
  if (!allowRepair) return parsed;

  const second = await callOnce(context, repairPrompt(prompt, paragraphs.length));
  recordUsage(context, words, second);
  const repaired = parseBatchReply(second.text, expected);
  context.repaired = true;
  return repaired;
}

/* ------------------------------------------------------------------ */
/* Segments                                                            */
/* ------------------------------------------------------------------ */

function hasTranslation(context: SegmentContext, id: string): boolean {
  return Boolean(context.translations.get(id)?.translation);
}

function mergeEntries(
  context: SegmentContext,
  entries: readonly TranslationEntry[],
): void {
  for (const entry of entries) {
    if (!entry.translation) continue;
    if (hasTranslation(context, entry.id)) continue;
    context.translations.set(entry.id, {
      translation: entry.translation,
      ...(entry.note ? { note: entry.note } : {}),
    });
  }
}

function buildPairs(
  paragraphs: readonly BatchParagraph[],
  translations: ReadonlyMap<string, { translation: string; note?: string }>,
): TranslationPair[] {
  return paragraphs.map((paragraph) => {
    const hit = translations.get(paragraph.id);
    return {
      id: paragraph.id,
      original: paragraph.text,
      translation: hit?.translation ?? '',
      ...(hit?.note ? { note: hit.note } : {}),
    };
  });
}

function missingParagraphs(
  context: SegmentContext,
  paragraphs: readonly BatchParagraph[],
): BatchParagraph[] {
  return paragraphs.filter((paragraph) => !hasTranslation(context, paragraph.id));
}

function previousFor(
  context: SegmentContext,
  paragraphId: string,
): string[] {
  return context.previousById.get(paragraphId) ?? [];
}

function pickFailure(
  failures: readonly TranslationEngineError[],
): TranslationEngineError {
  const priority: Record<TranslationEngineFailureCode, number> = {
    aborted: 0,
    config: 1,
    'rate-limit': 2,
    payment: 3,
    timeout: 4,
    provider: 5,
    malformed: 6,
    incomplete: 7,
  };

  let best: TranslationEngineError | null = null;
  for (const failure of failures) {
    if (!best || priority[failure.code] < priority[best.code]) best = failure;
  }
  return best ?? failure('incomplete');
}

/** Split near the word midpoint, never producing an empty half. */
function splitIndex(paragraphs: readonly BatchParagraph[]): number {
  if (paragraphs.length < 2) return 0;

  let total = 0;
  for (const paragraph of paragraphs) total += sourceUnits(paragraph.text);

  let seen = 0;
  let best = 1;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let index = 1; index < paragraphs.length; index += 1) {
    const previous = paragraphs[index - 1];
    if (previous) seen += sourceUnits(previous.text);
    const diff = Math.abs(seen - total / 2);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = index;
    }
  }
  return Math.min(paragraphs.length - 1, Math.max(1, best));
}

/**
 * Retry each still-missing paragraph on its own. A missing paragraph keeps the
 * one-paragraph context that preceded it, so consistency is not lost just
 * because the batch reply skipped it.
 */
async function retryIndividually(
  context: SegmentContext,
  paragraphs: readonly BatchParagraph[],
  emptyCode: 'incomplete' | 'malformed',
): Promise<void> {
  const failures: TranslationEngineError[] = [];

  for (const paragraph of paragraphs) {
    if (hasTranslation(context, paragraph.id)) continue;

    try {
      const reply = await requestBatch(
        context,
        [paragraph],
        previousFor(context, paragraph.id),
        true,
      );
      mergeEntries(context, reply.entries);

      if (!reply.valid) {
        failures.push(failure(emptyCode));
      } else if (!hasTranslation(context, paragraph.id)) {
        failures.push(failure(emptyCode));
      }
    } catch (error) {
      const engineError = asEngineError(error);
      // A timeout or provider failure on one paragraph is systemic; do not
      // spend the whole batch's deadline repeating it for every other id.
      if (isTerminal(engineError.code) || engineError.code === 'timeout') {
        throw engineError;
      }
      failures.push(engineError);
    }
  }

  if (missingParagraphs(context, paragraphs).length > 0) {
    throw pickFailure(failures);
  }
}

async function translateSegment(
  context: SegmentContext,
  paragraphs: readonly BatchParagraph[],
  previous: readonly string[],
  flags: SegmentFlags,
): Promise<void> {
  if (paragraphs.length === 0) return;
  if (context.request.signal?.aborted) throw failure('aborted');

  let reply: BatchReply;
  try {
    reply = await requestBatch(context, paragraphs, previous, true);
  } catch (error) {
    const engineError = asEngineError(error);
    if (
      engineError.code === 'timeout' &&
      flags.allowSplit &&
      paragraphs.length > 1
    ) {
      await splitAndTranslate(context, paragraphs, previous);
      return;
    }
    throw engineError;
  }

  mergeEntries(context, reply.entries);

  if (!reply.valid) {
    if (flags.allowFallback && paragraphs.length > 1) {
      await retryIndividually(context, paragraphs, 'malformed');
      return;
    }
    throw failure('malformed');
  }

  if (missingParagraphs(context, paragraphs).length > 0) {
    await retryIndividually(context, paragraphs, 'incomplete');
  }
}

/**
 * One split level only. Each half gets its own chance; a half that times out
 * again is a retryable failure, and the other half's partial output is kept.
 */
async function splitAndTranslate(
  context: SegmentContext,
  paragraphs: readonly BatchParagraph[],
  previous: readonly string[],
): Promise<void> {
  const at = splitIndex(paragraphs);
  if (at <= 0 || at >= paragraphs.length) throw failure('timeout');

  const first = paragraphs.slice(0, at);
  const second = paragraphs.slice(at);
  const firstLast = first[first.length - 1];
  const secondPrevious = firstLast?.text ? [firstLast.text] : previous;

  const failures: TranslationEngineError[] = [];

  try {
    await translateSegment(context, first, previous, {
      allowSplit: false,
      allowFallback: true,
    });
  } catch (error) {
    const engineError = asEngineError(error);
    if (isTerminal(engineError.code)) throw engineError;
    failures.push(engineError);
  }

  try {
    await translateSegment(context, second, secondPrevious, {
      allowSplit: false,
      allowFallback: true,
    });
  } catch (error) {
    const engineError = asEngineError(error);
    if (isTerminal(engineError.code)) throw engineError;
    failures.push(engineError);
  }

  if (failures.length > 0) throw pickFailure(failures);
}

/* ------------------------------------------------------------------ */
/* Public entry point                                                  */
/* ------------------------------------------------------------------ */

/**
 * Translate one batch. On success every input id appears exactly once, in
 * input order, with a non-empty translation. On failure a typed error carries
 * the partial pairs and the tokens already spent; the job is never left with a
 * silently short chapter.
 */
export async function translateBatch(
  request: TranslateBatchRequest,
  options: TranslateBatchOptions,
): Promise<TranslationBatchResult> {
  if (!options?.connection || typeof options.connection.stream !== 'function') {
    throw failure('config');
  }

  const paragraphs = cleanParagraphs(request.paragraphs);
  if (paragraphs.length === 0) {
    return { pairs: [], tokensIn: 0, tokensOut: 0, repaired: false };
  }
  if (request.signal?.aborted) throw failure('aborted');

  const previous = cleanPrevious(request.previous);
  const previousById = new Map<string, string[]>();
  for (const [index, paragraph] of paragraphs.entries()) {
    const before = paragraphs[index - 1];
    previousById.set(
      paragraph.id,
      index === 0 ? previous : before?.text ? [before.text] : [],
    );
  }

  const context: SegmentContext = {
    request,
    options,
    previousById,
    translations: new Map(),
    usage: { input: 0, output: 0 },
    repaired: false,
    maxTokens: resolveMaxTokens(request, options),
    temperature: resolveTemperature(request, options),
    timeoutMs: resolveTimeout(request, options),
  };

  try {
    await translateSegment(context, paragraphs, previous, {
      allowSplit: true,
      allowFallback: true,
    });

    if (request.signal?.aborted) throw failure('aborted');

    const pairs = buildPairs(paragraphs, context.translations);
    if (pairs.some((pair) => !pair.translation.trim())) {
      throw failure('incomplete');
    }

    return {
      pairs,
      tokensIn: context.usage.input,
      tokensOut: context.usage.output,
      repaired: context.repaired,
    };
  } catch (error) {
    const engineError = asEngineError(error);
    engineError.pairs = buildPairs(paragraphs, context.translations);
    engineError.missingIds = engineError.pairs
      .filter((pair) => !pair.translation.trim())
      .map((pair) => pair.id);
    engineError.tokensIn = context.usage.input;
    engineError.tokensOut = context.usage.output;
    throw engineError;
  }
}
