/**
 * Payment-request data access.
 *
 * A signed-in reader inserts a row with only `plan_id`, `method`, `reference`
 * and `note`; `user_id` and `status` are database defaults. RLS then forces
 * `user_id = auth.uid()` and `status = 'pending'`, and the browser has no
 * UPDATE/DELETE grant. Approval happens in the Supabase dashboard, where the
 * database trigger upserts `subscriptions` with provider `manual`.
 *
 * Nothing here can grant a plan: the insert records a claim for a human to
 * review. The entitlement hook remains the only client source of "is Pro".
 */
import { getSupabaseClient } from '../auth/client';
import type { PlanId } from '../plans/catalog';
import type {
  CreatePaymentRequestInput,
  CreatePaymentRequestResult,
  ManualPaymentMethodId,
  PaymentRequestRecord,
  PaymentRequestStatus,
} from './types';

const REFERENCE_MIN = 2;
const REFERENCE_MAX = 200;
const NOTE_MAX = 1_000;
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F]/;

const REQUEST_COLUMNS =
  'id, plan_id, method, reference, note, status, created_at, reviewed_at';

function isPaidPlan(value: unknown): value is 'llama' | 'fenix' {
  return value === 'llama' || value === 'fenix';
}

export function isManualPaymentMethod(
  value: unknown,
): value is ManualPaymentMethodId {
  return (
    value === 'tropipay' ||
    value === 'binance' ||
    value === 'zinli' ||
    value === 'paypal' ||
    value === 'zelle'
  );
}

function isStatus(value: unknown): value is PaymentRequestStatus {
  return value === 'pending' || value === 'approved' || value === 'rejected';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Map one PostgREST row; malformed rows are dropped rather than guessed. */
export function parsePaymentRequest(value: unknown): PaymentRequestRecord | null {
  const record = asRecord(value);
  if (!record) return null;

  const id = asString(record.id);
  const planId = record.plan_id;
  const method = record.method;
  const reference = asString(record.reference);
  const status = record.status;
  const createdAt = asString(record.created_at);

  if (
    !id ||
    !isPaidPlan(planId) ||
    !isManualPaymentMethod(method) ||
    !reference ||
    !isStatus(status) ||
    !createdAt
  ) {
    return null;
  }

  return {
    id,
    planId,
    method,
    reference,
    note: asString(record.note),
    status,
    createdAt,
    reviewedAt: asString(record.reviewed_at),
  };
}

function validateInput(
  input: CreatePaymentRequestInput,
): { planId: 'llama' | 'fenix'; method: ManualPaymentMethodId; reference: string; note: string | null } | { error: CreatePaymentRequestResult } {
  if (!isPaidPlan(input.planId)) {
    return { error: { ok: false, code: 'invalid_plan' } };
  }
  if (!isManualPaymentMethod(input.method)) {
    return { error: { ok: false, code: 'invalid_method' } };
  }

  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (
    reference.length < REFERENCE_MIN ||
    reference.length > REFERENCE_MAX ||
    CONTROL_CHARACTERS.test(reference)
  ) {
    return { error: { ok: false, code: 'invalid_reference' } };
  }

  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > NOTE_MAX || CONTROL_CHARACTERS.test(note)) {
    return { error: { ok: false, code: 'invalid_note' } };
  }

  return {
    planId: input.planId,
    method: input.method,
    reference,
    note: note || null,
  };
}

export async function createPaymentRequest(
  input: CreatePaymentRequestInput,
): Promise<CreatePaymentRequestResult> {
  const valid = validateInput(input);
  if ('error' in valid) return valid.error;

  const client = getSupabaseClient();
  if (!client) return { ok: false, code: 'not_configured' };

  try {
    const session = await client.auth.getSession();
    if (!session.data.session) return { ok: false, code: 'not_authenticated' };

    const { data, error } = await client
      .from('payment_requests')
      .insert({
        plan_id: valid.planId,
        method: valid.method,
        reference: valid.reference,
        note: valid.note,
      })
      .select(REQUEST_COLUMNS)
      .single();

    if (error) return { ok: false, code: 'request_failed' };

    const request = parsePaymentRequest(data);
    return request
      ? { ok: true, request }
      : { ok: false, code: 'request_failed' };
  } catch {
    return { ok: false, code: 'request_failed' };
  }
}

export async function fetchMyPaymentRequests(
  limit = 3,
): Promise<readonly PaymentRequestRecord[]> {
  const client = getSupabaseClient();
  if (!client) return [];

  const safeLimit = Number.isFinite(limit)
    ? Math.min(20, Math.max(1, Math.floor(limit)))
    : 3;

  try {
    const { data, error } = await client
      .from('payment_requests')
      .select(REQUEST_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(safeLimit);

    if (error || !Array.isArray(data)) return [];

    return data
      .map(parsePaymentRequest)
      .filter((row): row is PaymentRequestRecord => row !== null);
  } catch {
    return [];
  }
}

export function hasPendingRequest(
  requests: readonly PaymentRequestRecord[],
): boolean {
  return requests.some((request) => request.status === 'pending');
}
