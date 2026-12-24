/**
 * Pure mapping between the server's `get_entitlement` payload and the only
 * entitlement shape the UI sees.
 *
 * The database RPC is authoritative. This module validates and narrows its
 * JSON, but it can only *preserve* or *downgrade* a paid plan: an unknown plan,
 * a malformed timestamp, an unknown status or a period that has already closed
 * resolves to Brasa. Nothing here reads an email, a URL, localStorage or a
 * client flag, and nothing here can turn a free payload into Pro.
 *
 * Plan names, prices, intervals, limits and features stay in `catalog.ts`; this
 * module imports the catalog ids instead of copying them.
 */
import { PLAN_IDS, type PlanId } from './catalog';

export type EntitlementStatus =
  | 'free'
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'expired'
  | 'incomplete'
  | 'paused'
  | 'unpaid';

/** Where the entitlement came from. Web and Play share the same rules. */
export type EntitlementSource = 'free' | 'web' | 'play' | 'manual';

export interface Entitlement {
  /** The effective plan: `brasa` whenever `pro` is false. */
  readonly plan: PlanId;
  readonly pro: boolean;
  readonly status: EntitlementStatus;
  /** ISO-8601 timestamp, or `null` when the server has no period end. */
  readonly currentPeriodEnd: string | null;
  readonly cancelAtPeriodEnd: boolean;
  readonly source: EntitlementSource;
}

export const FREE_ENTITLEMENT: Entitlement = Object.freeze<Entitlement>({
  plan: 'brasa',
  pro: false,
  status: 'free',
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  source: 'free',
});

const STATUSES: readonly EntitlementStatus[] = [
  'free',
  'active',
  'trialing',
  'past_due',
  'canceled',
  'expired',
  'incomplete',
  'paused',
  'unpaid',
];

const SOURCES: readonly EntitlementSource[] = ['free', 'web', 'play', 'manual'];

export function isPlanId(value: unknown): value is PlanId {
  return (
    typeof value === 'string' &&
    (PLAN_IDS as readonly string[]).includes(value)
  );
}

function isStatus(value: unknown): value is EntitlementStatus {
  return (
    typeof value === 'string' &&
    (STATUSES as readonly string[]).includes(value)
  );
}

function isSource(value: unknown): value is EntitlementSource {
  return (
    typeof value === 'string' &&
    (SOURCES as readonly string[]).includes(value)
  );
}

interface ParsedDate {
  ok: boolean;
  iso: string | null;
}

/**
 * `null`/absent means "no fixed end". A present but unparseable value is
 * malformed, not an open-ended period, so the caller fails closed.
 */
function parseDate(value: unknown): ParsedDate {
  if (value === null || value === undefined) return { ok: true, iso: null };
  if (typeof value !== 'string') return { ok: false, iso: null };

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { ok: false, iso: null };

  return { ok: true, iso: date.toISOString() };
}

/**
 * Map a `get_entitlement` row to the client snapshot.
 *
 * `now` is injectable so a unit test can pin the period boundary. Active and
 * trialing subscriptions are Pro only while the period is open; past-due,
 * canceled and expired rows keep their status for the account copy but never
 * grant Pro. The RPC's own `pro` flag must agree, so a bad client mapping
 * cannot promote a row by itself.
 */
export function parseEntitlement(
  value: unknown,
  now: Date = new Date(),
): Entitlement {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return FREE_ENTITLEMENT;
  }

  const record = value as Record<string, unknown>;
  const plan = record.plan;
  const status = record.status;
  const source = record.source;
  const period = parseDate(record.currentPeriodEnd);

  if (!isPlanId(plan) || !isStatus(status) || !isSource(source) || !period.ok) {
    return FREE_ENTITLEMENT;
  }

  const cancelAtPeriodEnd = record.cancelAtPeriodEnd === true;
  const endDate = period.iso === null ? null : new Date(period.iso);
  const periodOpen =
    endDate === null || endDate.getTime() > now.getTime();
  const active = status === 'active' || status === 'trialing';
  const pro =
    record.pro === true &&
    active &&
    plan !== 'brasa' &&
    source !== 'free' &&
    periodOpen;

  if (!pro) {
    return {
      plan: 'brasa',
      pro: false,
      status: active && !periodOpen ? 'expired' : status,
      currentPeriodEnd: period.iso,
      cancelAtPeriodEnd,
      source,
    };
  }

  return {
    plan,
    pro: true,
    status,
    currentPeriodEnd: period.iso,
    cancelAtPeriodEnd,
    source,
  };
}

/** True only for the entitlement the server marked active and unexpired. */
export function isProEntitlement(entitlement: Entitlement): boolean {
  return (
    entitlement.pro === true &&
    entitlement.plan !== 'brasa' &&
    entitlement.status !== 'past_due'
  );
}
