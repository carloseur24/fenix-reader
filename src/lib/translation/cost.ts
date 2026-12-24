/**
 * Pre-flight cost estimation and the job budget gate.
 *
 * The studio must show an estimate before Start and refuse a job that is
 * obviously too large. This module keeps the approximation in one place so the
 * UI, the runner and the Phase 6 tests share it:
 *
 *  - input tokens ≈ words × 1.3 (prose plus the prompt's style/glossary prefix);
 *  - output tokens ≈ input tokens × 1.5 (target-language expansion);
 *  - a request carries at most ~700 source words and at most 1,200 output
 *    tokens, matching the batch cap in the plan;
 *  - price is USD per million tokens, overridable per model/deployment.
 *
 * The defaults are documented placeholders, not a price quote. Plan 7's
 * `docs/ops/ai-budget.md` owns the real provider price; a caller that knows it
 * passes `price`. The estimate is honest about being an estimate: it is used to
 * refuse a runaway job, never as a billing record.
 *
 * Budget gate: a job whose estimate is above `TRANSLATION_MAX_COST_USD`
 * (default 3) is refused with the estimate. At exactly the limit it is allowed.
 * The refusal is structured (`refusal: 'over-budget'`), not an English string:
 * Phase 5 owns the localized sentence.
 *
 * No browser API at module scope. `getTranslationMaxCostUsd` reads
 * `import.meta.env` inside the function, so a plain Node import is safe.
 */

/** Input-token approximation for English-ish prose. */
export const TRANSLATION_INPUT_TOKENS_PER_WORD = 1.3;
/** Target-language expansion relative to the input tokens. */
export const TRANSLATION_OUTPUT_TOKEN_RATIO = 1.5;
/** One streaming request's source budget. */
export const TRANSLATION_WORDS_PER_REQUEST = 700;
/** One streaming request's output budget (the plan's ~1,200-token cap). */
export const TRANSLATION_MAX_REQUEST_OUTPUT_TOKENS = 1_200;
/** The default refusal threshold. */
export const TRANSLATION_DEFAULT_MAX_COST_USD = 3;
/** The plan's env name, plus the public alias a Vite client can actually see. */
export const TRANSLATION_MAX_COST_ENV = 'TRANSLATION_MAX_COST_USD';
export const TRANSLATION_PUBLIC_MAX_COST_ENV = 'PUBLIC_TRANSLATION_MAX_COST_USD';

export interface TranslationPrice {
  /** USD per one million input tokens. */
  inputUsdPerMillion: number;
  /** USD per one million output tokens. */
  outputUsdPerMillion: number;
}

/**
 * A documented placeholder. DeepSeek-class chat pricing is in this range; the
 * hosted ops doc replaces it with the live number.
 */
export const TRANSLATION_DEFAULT_PRICE: TranslationPrice = Object.freeze({
  inputUsdPerMillion: 0.27,
  outputUsdPerMillion: 1.1,
});

export interface TranslationCostInput {
  /** Total source words in the job (all chapters). */
  words: number;
  price?: Partial<TranslationPrice>;
  wordsPerRequest?: number;
  maxRequestOutputTokens?: number;
}

export interface TranslationCostEstimate {
  words: number;
  /** Streaming requests needed at the batch cap. */
  requests: number;
  inputTokens: number;
  outputTokens: number;
  /** Total estimated USD. */
  usd: number;
  /** Estimated USD for one full request; useful for a per-request cap. */
  perRequestUsd: number;
  /** True when the output cap clipped a full request's estimate. */
  perRequestCapped: boolean;
}

export interface TranslationBudgetOptions {
  /** Explicit limit; wins over `env`. */
  maxUsd?: number;
  /** Env-like object for tests or a caller that already read the config. */
  env?: unknown;
}

export interface TranslationBudgetDecision {
  allowed: boolean;
  maxUsd: number;
  estimateUsd: number;
  /** 0 when allowed; the positive difference when refused. */
  overByUsd: number;
  /** `'over-budget'` when refused, otherwise null. */
  refusal: 'over-budget' | null;
}

function nonNegative(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0;
  return value;
}

function nonNegativeNumber(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function positiveInt(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(1, Math.floor(value));
}

/** Approximate prompt/input tokens for `words` source words. */
export function estimateInputTokens(words: number): number {
  const clean = nonNegative(words);
  return clean > 0 ? Math.ceil(clean * TRANSLATION_INPUT_TOKENS_PER_WORD) : 0;
}

/**
 * Approximate output tokens for `words` source words: the input estimate
 * expanded by the target-language ratio, optionally capped at one request's
 * `cap`. An omitted/non-finite cap means no cap.
 */
export function estimateOutputTokens(words: number, cap?: number): number {
  const clean = nonNegative(words);
  if (clean <= 0) return 0;

  const raw = Math.ceil(estimateInputTokens(clean) * TRANSLATION_OUTPUT_TOKEN_RATIO);
  if (typeof cap !== 'number' || !Number.isFinite(cap) || cap <= 0) return raw;
  return Math.min(raw, Math.floor(cap));
}

/**
 * The pre-flight estimate. Requests are cut at the source-word cap; each
 * request's output is independently capped, so a single oversized batch cannot
 * hide behind an average. Zero words returns an all-zero estimate.
 */
export function estimateTranslationCost(
  input: TranslationCostInput,
): TranslationCostEstimate {
  const words = Math.floor(nonNegative(input?.words));
  const wordsPerRequest = positiveInt(input?.wordsPerRequest, TRANSLATION_WORDS_PER_REQUEST);
  const outputCap = positiveInt(
    input?.maxRequestOutputTokens,
    TRANSLATION_MAX_REQUEST_OUTPUT_TOKENS,
  );
  const priceIn = nonNegativeNumber(
    input?.price?.inputUsdPerMillion,
    TRANSLATION_DEFAULT_PRICE.inputUsdPerMillion,
  );
  const priceOut = nonNegativeNumber(
    input?.price?.outputUsdPerMillion,
    TRANSLATION_DEFAULT_PRICE.outputUsdPerMillion,
  );

  if (words === 0) {
    return {
      words: 0,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      usd: 0,
      perRequestUsd: 0,
      perRequestCapped: false,
    };
  }

  const fullRequests = Math.floor(words / wordsPerRequest);
  const remainder = words % wordsPerRequest;

  const fullInput = Math.ceil(wordsPerRequest * TRANSLATION_INPUT_TOKENS_PER_WORD);
  const fullOutputRaw = Math.ceil(fullInput * TRANSLATION_OUTPUT_TOKEN_RATIO);
  const fullOutput = Math.min(fullOutputRaw, outputCap);

  const remainderInput =
    remainder > 0 ? Math.ceil(remainder * TRANSLATION_INPUT_TOKENS_PER_WORD) : 0;
  const remainderOutput =
    remainder > 0
      ? Math.min(
          Math.ceil(remainderInput * TRANSLATION_OUTPUT_TOKEN_RATIO),
          outputCap,
        )
      : 0;

  const inputTokens = fullRequests * fullInput + remainderInput;
  const outputTokens = fullRequests * fullOutput + remainderOutput;
  const requests = fullRequests + (remainder > 0 ? 1 : 0);

  const usd = (inputTokens * priceIn + outputTokens * priceOut) / 1_000_000;
  const perRequestUsd = (fullInput * priceIn + fullOutput * priceOut) / 1_000_000;

  return {
    words,
    requests,
    inputTokens,
    outputTokens,
    usd,
    perRequestUsd,
    perRequestCapped: fullOutputRaw > outputCap,
  };
}

/** Estimate a whole job from its per-chapter word counts. */
export function estimateJobCost(
  chapterWords: readonly number[],
  options: Omit<TranslationCostInput, 'words'> = {},
): TranslationCostEstimate {
  const list: readonly number[] = Array.isArray(chapterWords) ? chapterWords : [];
  const words = list.reduce((sum, value) => sum + nonNegative(value), 0);
  return estimateTranslationCost({ ...options, words });
}

/**
 * Parse `TRANSLATION_MAX_COST_USD`. Missing, blank, non-numeric or negative
 * values fall back to 3; 0 is a valid limit (refuse every paid job). The upper
 * clamp is a guard against a typo like `3000000`.
 */
export function resolveMaxCostUsd(
  value: unknown,
  fallback: number = TRANSLATION_DEFAULT_MAX_COST_USD,
): number {
  let parsed: number;

  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && value.trim()) {
    parsed = Number.parseFloat(value.replace(/[$,\s]/g, ''));
  } else {
    return fallback;
  }

  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, 10_000);
}

/**
 * Pure env reader. Vite only inlines `PUBLIC_*` variables into a client bundle,
 * so the public alias is accepted as a fallback; a deployment that injects the
 * plan's server-side name through another path still wins.
 */
export function readTranslationMaxCostUsd(env: unknown): number {
  const record =
    env && typeof env === 'object' ? (env as Record<string, unknown>) : {};
  const primary = record[TRANSLATION_MAX_COST_ENV];
  const fallback = record[TRANSLATION_PUBLIC_MAX_COST_ENV];
  const raw =
    primary === undefined || primary === null || primary === '' ? fallback : primary;
  return resolveMaxCostUsd(raw);
}

/** Read the configured limit from the build; defaults to $3. */
export function getTranslationMaxCostUsd(): number {
  return readTranslationMaxCostUsd(
    import.meta.env as unknown as Record<string, unknown> | undefined,
  );
}

/**
 * The pre-flight gate. `allowed` is false only when the estimate is strictly
 * above the limit; the caller shows the estimate and the limit, and must not
 * start the job.
 */
export function checkTranslationBudget(
  estimate: Pick<TranslationCostEstimate, 'usd'> | null | undefined,
  options: TranslationBudgetOptions = {},
): TranslationBudgetDecision {
  const maxUsd =
    typeof options.maxUsd === 'number'
      ? resolveMaxCostUsd(options.maxUsd)
      : options.env !== undefined
        ? readTranslationMaxCostUsd(options.env)
        : getTranslationMaxCostUsd();

  const rawUsd = estimate?.usd;
  const estimateUsd =
    typeof rawUsd === 'number' && rawUsd > 0
      ? Number.isFinite(rawUsd)
        ? rawUsd
        : Number.POSITIVE_INFINITY
      : 0;
  const allowed = estimateUsd <= maxUsd;

  return {
    allowed,
    maxUsd,
    estimateUsd,
    overByUsd: allowed ? 0 : estimateUsd - maxUsd,
    refusal: allowed ? null : 'over-budget',
  };
}
