/**
 * Usage metering for the hosted AI gateway.
 *
 * One `UsageRecord` is written per accepted request, including failures. The
 * console sink is the interim implementation: it emits one structured JSON line
 * (`event: "ai_usage"`) with counts only — never message text, prompts, IPs or
 * keys. Plan 9 swaps in a Supabase sink without touching the gateway contract.
 *
 * Token accounting has two sources:
 *   1. the upstream's final SSE `usage` block (exact, `estimated: false`);
 *   2. a character estimate of `ceil(chars / 4)` plus 4 tokens per message
 *      when the provider omits usage or the stream is cut (`estimated: true`).
 *
 * The client can never supply a token count: the gateway request schema does
 * not read one. USD is estimated from the provider's reported `usage.cost`
 * when present, otherwise from the configured per-million-token prices.
 *
 * Import-safe in Node and in the browser: no `window`, no fetch, no storage at
 * module scope. The gateway passes `process.env` to `readUsagePrices`.
 */
import {
  roundUsd,
  type BudgetSnapshot,
  type EnvLike,
} from './budget';

export type UsageMode = 'chat' | 'quick' | 'translate';

/** `budget` means the guard refused the request before any upstream call. */
export type UsageOutcome = 'ok' | 'error' | 'aborted' | 'budget';

export interface UsageRecord {
  mode: UsageMode;
  tokensIn: number;
  tokensOut: number;
  /** Provider-reported USD when available; otherwise the configured price estimate. */
  estimatedUsd: number;
  /** Plan 9 fills the Supabase subject; anonymous hosted requests omit it. */
  userId?: string;
  /** UTC day + a hash of the caller address; never a raw IP. */
  ipDayKey: string;
  /** Epoch milliseconds when the row was written. */
  at: number;
  /** True when either token count came from the character estimate. */
  estimated: boolean;
  outcome: UsageOutcome;
  /** Status returned to the reader: 200, 402, 429, 499, 502, 503… */
  status: number;
  model: string;
  durationMs: number;
}

export interface UsageSink {
  /**
   * Write one row. A sync sink returns nothing; a durable sink returns a
   * promise. The gateway never lets a write failure break a reply.
   */
  record(entry: UsageRecord): void | Promise<void>;

  /**
   * Durable budget view when the sink has one. Plan 9's Supabase sink answers
   * from month-to-date rows (a promise is fine); the console sink leaves this
   * undefined and the gateway falls back to the per-instance `InMemoryBudget`.
   */
  snapshot?(
    at?: number,
    plannedTokens?: number,
  ): BudgetSnapshot | null | Promise<BudgetSnapshot | null>;
}

export interface ConsoleUsageSinkOptions {
  logger?: Pick<Console, 'log' | 'warn'>;
}

const KEY_SHAPED =
  /(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,}|\b(?:Bearer|Basic)[ \t]+[A-Za-z0-9._~+/=-]{8,})/gi;

/** Structured log sink: one JSON line per request, counts only. */
export function createConsoleUsageSink(
  options: ConsoleUsageSinkOptions = {},
): UsageSink {
  const logger = options.logger ?? console;

  return {
    record(entry) {
      let line: string;
      try {
        // `model` is server-configured, but a pasted key in AI_MODEL must not
        // turn a usage line into a secret leak. No other field can carry text.
        const safeModel = entry.model.replace(KEY_SHAPED, '[redacted]');
        line = JSON.stringify({ event: 'ai_usage', ...entry, model: safeModel });
      } catch {
        return;
      }
      try {
        if (entry.outcome === 'ok') logger.log(line);
        else logger.warn(line);
      } catch {
        // Logging must never fail the reader's reply.
      }
    },
  };
}

/* ------------------------------------------------------------------ */
/* Token and cost estimates                                            */
/* ------------------------------------------------------------------ */

/**
 * Deliberately naive: ~4 characters per token. It is documented as approximate
 * and is only used when the provider does not report usage. It over-counts
 * code and under-counts dense non-Latin scripts; no reader-facing number
 * depends on it.
 */
export const CHARS_PER_TOKEN = 4;
export const MESSAGE_OVERHEAD_TOKENS = 4;
export const MAX_REPORTED_TOKENS = 10_000_000;
export const MAX_REPORTED_USD = 1_000;

export function estimateTokensFromChars(characters: number): number {
  if (!Number.isFinite(characters) || characters <= 0) return 0;
  return Math.max(1, Math.ceil(characters / CHARS_PER_TOKEN));
}

export function estimateInputTokens(
  messages: ReadonlyArray<{ content: string }>,
): number {
  let characters = 0;
  for (const message of messages) {
    if (typeof message.content === 'string') characters += message.content.length;
  }
  if (characters === 0) return 0;
  return estimateTokensFromChars(characters) + messages.length * MESSAGE_OVERHEAD_TOKENS;
}

export interface UsagePrices {
  readonly inputPerMTok: number;
  readonly outputPerMTok: number;
}

/**
 * Peak DeepSeek-V4.1-Flash rates on 2026-12-09: $0.30 per 1M cache-miss input
 * tokens and $1.20 per 1M output tokens. Off-peak is half. Budgeting at the
 * peak rate errs on the safe side; override with the provider's invoice rate.
 */
export const DEFAULT_USAGE_PRICES: UsagePrices = {
  inputPerMTok: 0.3,
  outputPerMTok: 1.2,
};

function nonNegativePrice(raw: string | undefined, fallback: number): number {
  const parsed = Number((raw ?? '').trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function readUsagePrices(env: EnvLike): UsagePrices {
  return {
    inputPerMTok: nonNegativePrice(
      env.AI_INPUT_USD_PER_MTOK,
      DEFAULT_USAGE_PRICES.inputPerMTok,
    ),
    outputPerMTok: nonNegativePrice(
      env.AI_OUTPUT_USD_PER_MTOK,
      DEFAULT_USAGE_PRICES.outputPerMTok,
    ),
  };
}

export function estimateUsd(
  tokensIn: number,
  tokensOut: number,
  prices: UsagePrices,
): number {
  const input = (Math.max(0, tokensIn) / 1_000_000) * prices.inputPerMTok;
  const output = (Math.max(0, tokensOut) / 1_000_000) * prices.outputPerMTok;
  return roundUsd(input + output);
}

/* ------------------------------------------------------------------ */
/* Upstream SSE usage                                                 */
/* ------------------------------------------------------------------ */

export interface ProviderUsage {
  tokensIn?: number;
  tokensOut?: number;
  /** Provider-reported cost in USD (`usage.cost` on OpenCode Go). */
  usd?: number;
}

function tokenCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.min(MAX_REPORTED_TOKENS, Math.round(value));
}

function usdAmount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return roundUsd(Math.min(MAX_REPORTED_USD, value));
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') {
        const text = (part as Record<string, unknown>).text;
        if (typeof text === 'string') return text;
      }
      return '';
    })
    .join('');
}

/** Pull OpenAI-, DeepSeek- and Gemini-shaped usage out of one SSE payload. */
export function usageFromPayload(payload: unknown): ProviderUsage | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;

  const record = payload as Record<string, unknown>;
  let tokensIn: number | null = null;
  let tokensOut: number | null = null;
  let usd: number | null = null;

  const usage = record.usage;
  if (usage && typeof usage === 'object' && !Array.isArray(usage)) {
    const entry = usage as Record<string, unknown>;
    tokensIn = tokenCount(entry.prompt_tokens) ?? tokenCount(entry.input_tokens);
    tokensOut = tokenCount(entry.completion_tokens) ?? tokenCount(entry.output_tokens);

    // OpenCode Go charges `cost` to a balance but reports the value consumed
    // from the Go allowance as `opencode.list_cost` (0 within the plan). The
    // budget must track the allowance value, not only the cash charge.
    const opencode = entry.opencode;
    if (opencode && typeof opencode === 'object' && !Array.isArray(opencode)) {
      const meta = opencode as Record<string, unknown>;
      usd = usdAmount(meta.list_cost) ?? usdAmount(meta.cost);
    }
    usd = usd ?? usdAmount(entry.cost) ?? usdAmount(entry.total_cost);
  }

  const metadata = record.usageMetadata;
  if (
    (tokensIn === null || tokensOut === null) &&
    metadata &&
    typeof metadata === 'object' &&
    !Array.isArray(metadata)
  ) {
    const entry = metadata as Record<string, unknown>;
    tokensIn = tokensIn ?? tokenCount(entry.promptTokenCount);
    tokensOut = tokensOut ?? tokenCount(entry.candidatesTokenCount);
  }

  if (tokensIn === null && tokensOut === null && usd === null) return null;
  return {
    ...(tokensIn !== null ? { tokensIn } : {}),
    ...(tokensOut !== null ? { tokensOut } : {}),
    ...(usd !== null ? { usd } : {}),
  };
}

/** Count text deltas so a stream without a usage block can still be priced. */
export function outputCharactersFromPayload(payload: unknown): number {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 0;

  const choices = (payload as Record<string, unknown>).choices;
  if (!Array.isArray(choices)) return 0;

  let characters = 0;
  for (const choice of choices) {
    if (!choice || typeof choice !== 'object') continue;
    const entry = choice as Record<string, unknown>;

    const delta = entry.delta;
    if (delta && typeof delta === 'object') {
      const deltaRecord = delta as Record<string, unknown>;
      characters += contentText(deltaRecord.content).length;
      // Reasoning models stream hidden reasoning as a separate field. Count it
      // for the fallback estimate; the reader never sees it.
      if (typeof deltaRecord.reasoning_content === 'string') {
        characters += deltaRecord.reasoning_content.length;
      }
    }

    const message = entry.message;
    if (message && typeof message === 'object') {
      characters += contentText((message as Record<string, unknown>).content).length;
    }
  }
  return characters;
}

export interface UsageTotals {
  tokensIn: number;
  tokensOut: number;
  /** True when either token count is a character estimate. */
  estimated: boolean;
  /** Provider-reported USD when the final usage block carried it. */
  usd?: number;
}

const MAX_USAGE_LINE_CHARS = 256 * 1024;

/**
 * Incremental SSE scanner for the gateway's copy of the upstream body. It
 * reads only `data:` lines to find usage and count output text; it never
 * stores or logs the content.
 */
export class StreamUsageMeter {
  private readonly inputTokens: number;
  private buffer = '';
  private discarding = false;
  private done = false;
  private charactersOut = 0;
  private providerIn: number | null = null;
  private providerOut: number | null = null;
  private providerUsd: number | null = null;

  constructor(inputTokenEstimate: number) {
    this.inputTokens = Math.max(0, Math.round(inputTokenEstimate));
  }

  push(text: string): void {
    if (this.done || !text) return;

    let chunk = this.buffer + text;
    this.buffer = '';
    let start = 0;

    while (start < chunk.length) {
      const newline = chunk.indexOf('\n', start);
      if (newline === -1) {
        const rest = chunk.slice(start);
        if (!this.discarding) {
          if (rest.length > MAX_USAGE_LINE_CHARS) this.discarding = true;
          else this.buffer = rest;
        }
        return;
      }

      const line = chunk.slice(start, newline);
      start = newline + 1;

      if (this.discarding) {
        this.discarding = false;
        continue;
      }
      if (line.length > MAX_USAGE_LINE_CHARS) continue;
      this.consumeLine(line.endsWith('\r') ? line.slice(0, -1) : line);
    }
  }

  finish(): UsageTotals {
    if (!this.done) {
      this.done = true;
      if (this.buffer && !this.discarding) {
        const line = this.buffer.endsWith('\r')
          ? this.buffer.slice(0, -1)
          : this.buffer;
        this.consumeLine(line);
      }
      this.buffer = '';
    }

    const estimatedOut =
      this.charactersOut > 0 ? estimateTokensFromChars(this.charactersOut) : 0;
    const tokensIn = this.providerIn ?? this.inputTokens;
    const tokensOut = this.providerOut ?? estimatedOut;
    const result: UsageTotals = {
      tokensIn,
      tokensOut,
      estimated: this.providerIn === null || this.providerOut === null,
    };
    if (this.providerUsd !== null) result.usd = this.providerUsd;
    return result;
  }

  private consumeLine(line: string): void {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;

    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      return; // A heartbeat or a truncated chunk; the next event may parse.
    }

    const usage = usageFromPayload(payload);
    if (usage) {
      if (usage.tokensIn !== undefined) this.providerIn = usage.tokensIn;
      if (usage.tokensOut !== undefined) this.providerOut = usage.tokensOut;
      if (usage.usd !== undefined) this.providerUsd = usage.usd;
    }
    this.charactersOut += outputCharactersFromPayload(payload);
  }
}

/* ------------------------------------------------------------------ */
/* Per-request meter                                                  */
/* ------------------------------------------------------------------ */

export interface MeterFinalizeInput {
  outcome: UsageOutcome;
  /** HTTP status returned to the reader. */
  status: number;
  tokensIn?: number;
  tokensOut?: number;
  /** Defaults to true: callers only pass false with exact provider counts. */
  estimated?: boolean;
  /** Provider-reported USD from the final usage block, when present. */
  providerUsd?: number;
}

export interface RequestMeter {
  readonly mode: UsageMode;
  /** The pre-flight input estimate used by the budget guard. */
  readonly inputTokens: number;
  readonly settled: boolean;
  /** Write the row exactly once; later calls are ignored. */
  finalize(input: MeterFinalizeInput): void;
}

export interface CreateRequestMeterOptions {
  sink: UsageSink;
  mode: UsageMode;
  model: string;
  ipDayKey: string;
  userId?: string;
  inputTokens: number;
  prices: UsagePrices;
  /** Update a local guard even when the sink is durable. */
  onRecord?: (entry: UsageRecord) => void;
  /** Keep an async sink alive after the response is returned. */
  background?: (promise: Promise<unknown>) => void;
}

function tokenTotal(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return Math.min(MAX_REPORTED_TOKENS, Math.round(value));
}

function usdTotal(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return roundUsd(Math.min(MAX_REPORTED_USD, value));
}

export function createRequestMeter(
  options: CreateRequestMeterOptions,
): RequestMeter {
  const startedAt = Date.now();
  let settled = false;

  return {
    mode: options.mode,
    inputTokens: options.inputTokens,
    get settled() {
      return settled;
    },
    finalize(input) {
      if (settled) return;
      settled = true;

      const tokensIn = tokenTotal(input.tokensIn);
      const tokensOut = tokenTotal(input.tokensOut);
      const providerUsd = usdTotal(input.providerUsd);
      const entry: UsageRecord = {
        mode: options.mode,
        tokensIn,
        tokensOut,
        estimatedUsd:
          providerUsd ?? estimateUsd(tokensIn, tokensOut, options.prices),
        ...(options.userId ? { userId: options.userId } : {}),
        ipDayKey: options.ipDayKey,
        at: Date.now(),
        estimated: input.estimated ?? true,
        outcome: input.outcome,
        status: input.status,
        model: options.model,
        durationMs: Math.max(0, Date.now() - startedAt),
      };

      try {
        options.onRecord?.(entry);
      } catch {
        // Local accounting must not break the reply.
      }

      try {
        const written: unknown = options.sink.record(entry);
        if (written && typeof (written as { then?: unknown }).then === 'function') {
          const promise = Promise.resolve(written).catch(() => undefined);
          if (options.background) options.background(promise);
          else void promise;
        }
      } catch {
        // Metering must not break the reply.
      }
    },
  };
}

/**
 * Pseudonymous per-IP daily key. The gateway never stores or logs the raw
 * address; a day-prefixed FNV-1a hash is enough to spot abuse within one day.
 * It is not a cryptographic anonymizer (IPv4 has a small space), but it keeps
 * the log free of addresses.
 */
export function ipDayKeyFor(ip: string, at = Date.now()): string {
  const day = new Date(at).toISOString().slice(0, 10);
  let hash = 0x811c9dc5;
  for (let index = 0; index < ip.length; index += 1) {
    hash ^= ip.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${day}:${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
