/**
 * Pure quota shapes shared by the browser meter and the hosted gateway.
 *
 * The database is the authority: these parsers only validate what the
 * `consume_quota` / `get_usage_today` RPCs returned. They never invent a plan,
 * a limit or a remaining count. A malformed payload resolves to `null`, which
 * the meter treats as "hide" and the gateway treats as "fail closed".
 *
 * Import-safe in Node and the browser: no `window`, no React, no network.
 */
import { PLAN_IDS, type PlanId } from '../plans/catalog';

/** The quota buckets. They match the gateway's request modes. */
export type QuotaKind = 'chat' | 'quick' | 'translate';

export interface UsageLimits {
  readonly chat: number | null;
  readonly quick: number | null;
  readonly translate: number | null;
}

export interface UsageCounts {
  readonly chat: number;
  readonly quick: number;
  readonly translate: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
}

/** The `get_usage_today` payload, already validated. */
export interface UsageToday {
  readonly plan: PlanId;
  readonly limits: UsageLimits;
  readonly usage: UsageCounts;
  readonly resetsAt: string;
}

/**
 * One `consume_quota` result, or the quota fields of a gateway 429 / response
 * header set. `remaining` and `limit` are null when the plan has no daily cap.
 */
export interface QuotaSnapshot {
  readonly kind: QuotaKind;
  readonly plan: PlanId;
  readonly limit: number | null;
  readonly used: number | null;
  readonly remaining: number | null;
  readonly resetsAt: string;
  /** False only on a denial. Header snapshots are successful reservations. */
  readonly allowed: boolean;
  /**
   * Server-issued reservation id. Present only on the `consume_quota` reply;
   * the gateway keeps it private and uses it for an idempotent refund. It is
   * never sent to the browser in headers or a denial body.
   */
  readonly reservationId?: string;
}

export function isQuotaKind(value: unknown): value is QuotaKind {
  return value === 'chat' || value === 'quick' || value === 'translate';
}

function isPlanId(value: unknown): value is PlanId {
  return (
    typeof value === 'string' &&
    (PLAN_IDS as readonly string[]).includes(value)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0
  );
}

/** `null` is a real value (no cap); `undefined` means the field is unusable. */
function readLimit(value: unknown): number | null | undefined {
  if (value === null) return null;
  return isCount(value) ? Math.floor(value) : undefined;
}

function readCount(value: unknown): number | undefined {
  return isCount(value) ? Math.floor(value) : undefined;
}

function readIsoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const RESERVATION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readReservationId(value: unknown): string | undefined {
  return typeof value === 'string' && RESERVATION_ID.test(value)
    ? value
    : undefined;
}

/**
 * Validate `get_usage_today`. Every key is required for a usable meter; a
 * missing or malformed one hides the meter rather than showing a guess.
 */
export function parseUsageToday(value: unknown): UsageToday | null {
  if (!isRecord(value)) return null;

  const plan = value.plan;
  if (!isPlanId(plan)) return null;

  const limits = value.limits;
  if (!isRecord(limits)) return null;
  const chatLimit = readLimit(limits.chat);
  const quickLimit = readLimit(limits.quick);
  const translateLimit = readLimit(limits.translate);
  if (
    chatLimit === undefined ||
    quickLimit === undefined ||
    translateLimit === undefined
  ) {
    return null;
  }

  const usage = value.usage;
  if (!isRecord(usage)) return null;
  const chat = readCount(usage.chat);
  const quick = readCount(usage.quick);
  const translate = readCount(usage.translate);
  const tokensIn = readCount(usage.tokensIn);
  const tokensOut = readCount(usage.tokensOut);
  if (
    chat === undefined ||
    quick === undefined ||
    translate === undefined ||
    tokensIn === undefined ||
    tokensOut === undefined
  ) {
    return null;
  }

  const resetsAt = readIsoDate(value.resetsAt);
  if (!resetsAt) return null;

  return {
    plan,
    limits: { chat: chatLimit, quick: quickLimit, translate: translateLimit },
    usage: { chat, quick, translate, tokensIn, tokensOut },
    resetsAt,
  };
}

/**
 * Validate a `consume_quota` reply or a gateway quota body. `fallbackKind` is
 * used when the payload omits `kind` (for example a header-only snapshot).
 */
export function parseQuotaSnapshot(
  value: unknown,
  fallbackKind?: QuotaKind,
): QuotaSnapshot | null {
  if (!isRecord(value)) return null;

  const kind = isQuotaKind(value.kind) ? value.kind : fallbackKind;
  if (!kind) return null;

  const plan = value.plan;
  if (!isPlanId(plan)) return null;

  const limit = readLimit(value.limit);
  const remaining = readLimit(value.remaining);
  if (limit === undefined || remaining === undefined) return null;

  const resetsAt = readIsoDate(value.resetsAt);
  if (!resetsAt) return null;

  let used: number | null;
  if (value.used === null || value.used === undefined) {
    used = null;
  } else {
    const parsed = readCount(value.used);
    if (parsed === undefined) return null;
    used = parsed;
  }

  // A 429 body need not repeat `used`; derive it when both ends are known.
  if (used === null && limit !== null && remaining !== null) {
    used = Math.max(limit - remaining, 0);
  }

  const reservationId = readReservationId(value.reservationId);

  return {
    kind,
    plan,
    limit,
    used,
    remaining,
    resetsAt,
    allowed: value.allowed !== false,
    ...(reservationId ? { reservationId } : {}),
  };
}

/**
 * Read the `X-Usage-*` headers the gateway sets on a successful reservation or
 * a quota denial. `unlimited` is the wire spelling for a null cap.
 */
export function parseQuotaHeaders(
  get: (name: string) => string | null,
): QuotaSnapshot | null {
  const kind = get('x-usage-kind');
  if (!isQuotaKind(kind)) return null;

  const readHeaderCount = (name: string): number | null | undefined => {
    const raw = get(name);
    if (raw === null) return undefined;
    const clean = raw.trim().toLowerCase();
    if (!clean) return undefined;
    if (clean === 'unlimited') return null;
    const parsed: number = Number(clean);
    return isCount(parsed) ? Math.floor(parsed) : undefined;
  };

  const limit = readHeaderCount('x-usage-limit');
  const used = readHeaderCount('x-usage-used');
  const remaining = readHeaderCount('x-usage-remaining');
  if (limit === undefined || used === undefined || remaining === undefined) {
    return null;
  }

  return parseQuotaSnapshot(
    {
      kind,
      plan: get('x-usage-plan'),
      limit,
      used,
      remaining,
      resetsAt: get('x-usage-resets-at'),
      allowed: true,
    },
    kind,
  );
}

export interface ResetCountdown {
  /** Whole hours, at least 1 unless the reset already passed. */
  readonly hours: number;
  /** True when less than one hour remains. */
  readonly soon: boolean;
}

/**
 * Human countdown to the next UTC reset. `null` when the timestamp is
 * unusable; an already-passed reset reads as "under an hour" until the next
 * refresh replaces it.
 */
export function resetCountdown(
  resetsAt: string,
  now: number = Date.now(),
): ResetCountdown | null {
  const at = Date.parse(resetsAt);
  if (!Number.isFinite(at)) return null;

  const milliseconds = at - now;
  if (milliseconds <= 0) return { hours: 0, soon: true };

  return {
    hours: Math.max(1, Math.ceil(milliseconds / 3_600_000)),
    soon: milliseconds < 3_600_000,
  };
}
