/**
 * Budget guard for the hosted AI gateway.
 *
 * Three independent caps:
 *   - `AI_MONTHLY_BUDGET_USD` (default 10): estimated spend for the UTC month.
 *   - `AI_DAILY_REQUEST_CAP` (default 200): accepted requests for the UTC day.
 *   - `AI_DAILY_TOKEN_CAP` (default 1,000,000): input + output tokens per day.
 *
 * The counters live in one function instance. Netlify may recycle an instance
 * or run several at once, so this is a circuit breaker, not a ledger: a cold
 * start begins at zero and concurrent instances each keep their own view. Plan
 * 9 replaces it with a Supabase-backed `UsageSink` that answers `snapshot()`;
 * the gateway asks the sink first and only falls back to this guard.
 *
 * Import-safe in Node and in the browser: no `process`, no `window`, no fetch.
 * The caller passes the environment to `readBudgetLimits`.
 */

export type EnvLike = Readonly<Record<string, string | undefined>>;

export interface BudgetLimits {
  readonly monthlyUsd: number;
  readonly dailyRequests: number;
  readonly dailyTokens: number;
}

export const DEFAULT_MONTHLY_BUDGET_USD = 10;
export const DEFAULT_DAILY_REQUEST_CAP = 200;
export const DEFAULT_DAILY_TOKEN_CAP = 1_000_000;

export type BudgetBlockReason =
  | 'monthly_budget'
  | 'daily_requests'
  | 'daily_tokens';

export interface BudgetSnapshot {
  readonly limits: BudgetLimits;
  readonly monthKey: string;
  readonly dayKey: string;
  readonly spentUsd: number;
  readonly requestsToday: number;
  readonly tokensToday: number;
  readonly remainingUsd: number;
  readonly remainingRequests: number;
  readonly remainingTokens: number;
  readonly blocked: boolean;
  readonly reason: BudgetBlockReason | null;
  /** ISO timestamp of the next monthly reset. */
  readonly monthResetsAt: string;
  /** ISO timestamp of the next daily reset (midnight UTC). */
  readonly dayResetsAt: string;
  /** The reset that applies to `reason`; null when nothing is blocked. */
  readonly resetsAt: string | null;
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  const parsed = Number((raw ?? '').trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Parse the server-only limits. A missing, empty, non-numeric or non-positive
 * value falls back to the documented default; `0` is not a way to disable a
 * cap (set a very small number instead when testing the blocked path).
 */
export function readBudgetLimits(env: EnvLike): BudgetLimits {
  return {
    monthlyUsd: positiveNumber(env.AI_MONTHLY_BUDGET_USD, DEFAULT_MONTHLY_BUDGET_USD),
    dailyRequests: Math.max(
      1,
      Math.floor(positiveNumber(env.AI_DAILY_REQUEST_CAP, DEFAULT_DAILY_REQUEST_CAP)),
    ),
    dailyTokens: Math.max(
      1,
      Math.floor(positiveNumber(env.AI_DAILY_TOKEN_CAP, DEFAULT_DAILY_TOKEN_CAP)),
    ),
  };
}

/** Money is stored with enough precision for a single token's cost. */
export function roundUsd(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100_000_000) / 100_000_000;
}

function utcDayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

function utcMonthKey(at: number): string {
  return new Date(at).toISOString().slice(0, 7);
}

function nextDayReset(at: number): string {
  const date = new Date(at);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1),
  ).toISOString();
}

function nextMonthReset(at: number): string {
  const date = new Date(at);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString();
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function formatCount(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * One sentence a reader can act on. The remaining figure is included because
 * the client shows this sentence verbatim for a 402.
 */
export function budgetBlockedSentence(snapshot: BudgetSnapshot): string {
  switch (snapshot.reason) {
    case 'monthly_budget':
      return `The hosted AI has reached its $${snapshot.limits.monthlyUsd.toFixed(2)} monthly budget ($${snapshot.remainingUsd.toFixed(2)} left); it resets on ${snapshot.monthResetsAt.slice(0, 10)}.`;
    case 'daily_requests':
      return `The hosted AI has used all ${formatCount(snapshot.limits.dailyRequests)} daily requests (${formatCount(snapshot.remainingRequests)} left); it resets at midnight UTC.`;
    case 'daily_tokens':
      return `This request would exceed the ${formatCount(snapshot.limits.dailyTokens)} daily token allowance (${formatCount(snapshot.remainingTokens)} left); it resets at midnight UTC.`;
    default:
      return 'The hosted AI is not available right now; try again later.';
  }
}

/**
 * In-memory month/day counters. `plannedTokens` lets the caller reject a
 * request that would cross the token cap before spending on the upstream.
 */
export class InMemoryBudget {
  private readonly limits: BudgetLimits;
  private monthKey: string;
  private dayKey: string;
  private spentUsd = 0;
  private requestCount = 0;
  private tokenCount = 0;

  constructor(limits: BudgetLimits, at = Date.now()) {
    this.limits = {
      monthlyUsd: nonNegative(limits.monthlyUsd),
      dailyRequests: Math.max(0, Math.floor(nonNegative(limits.dailyRequests))),
      dailyTokens: Math.max(0, Math.floor(nonNegative(limits.dailyTokens))),
    };
    this.monthKey = utcMonthKey(at);
    this.dayKey = utcDayKey(at);
  }

  private roll(at: number): void {
    const month = utcMonthKey(at);
    if (month !== this.monthKey) {
      this.monthKey = month;
      this.spentUsd = 0;
    }
    const day = utcDayKey(at);
    if (day !== this.dayKey) {
      this.dayKey = day;
      this.requestCount = 0;
      this.tokenCount = 0;
    }
  }

  snapshot(at = Date.now(), plannedTokens = 0): BudgetSnapshot {
    this.roll(at);

    const planned = Math.round(nonNegative(plannedTokens));
    let reason: BudgetBlockReason | null = null;

    if (this.spentUsd >= this.limits.monthlyUsd) reason = 'monthly_budget';
    else if (this.requestCount >= this.limits.dailyRequests) reason = 'daily_requests';
    else if (this.tokenCount + planned > this.limits.dailyTokens) reason = 'daily_tokens';

    const dayResetsAt = nextDayReset(at);
    const monthResetsAt = nextMonthReset(at);

    return {
      limits: { ...this.limits },
      monthKey: this.monthKey,
      dayKey: this.dayKey,
      spentUsd: roundUsd(this.spentUsd),
      requestsToday: this.requestCount,
      tokensToday: this.tokenCount,
      remainingUsd: roundUsd(Math.max(0, this.limits.monthlyUsd - this.spentUsd)),
      remainingRequests: Math.max(0, this.limits.dailyRequests - this.requestCount),
      remainingTokens: Math.max(0, this.limits.dailyTokens - this.tokenCount),
      blocked: reason !== null,
      reason,
      monthResetsAt,
      dayResetsAt,
      resetsAt:
        reason === 'monthly_budget'
          ? monthResetsAt
          : reason !== null
            ? dayResetsAt
            : null,
    };
  }

  record(entry: {
    estimatedUsd: number;
    tokensIn: number;
    tokensOut: number;
    at?: number;
  }): BudgetSnapshot {
    const at = entry.at ?? Date.now();
    this.roll(at);

    this.spentUsd = roundUsd(this.spentUsd + nonNegative(entry.estimatedUsd));
    this.requestCount += 1;
    this.tokenCount += Math.round(
      nonNegative(entry.tokensIn) + nonNegative(entry.tokensOut),
    );

    return this.snapshot(at);
  }
}
