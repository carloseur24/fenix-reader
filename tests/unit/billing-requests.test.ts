// @vitest-environment node
/**
 * Manual payment-request rules for Phase 7.
 *
 * A browser can only insert `plan_id`, `method`, `reference` and `note`; the
 * row defaults to `pending`, so a request never grants access. Approval is a
 * dashboard action: one month/year, provider `manual`, no auto-renew, and a
 * rejection leaves subscriptions untouched. The SQL half is pinned as a
 * contract because these rules live in the migration, not in a live database.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type {
  CreatePaymentRequestInput,
  PaymentRequestErrorCode,
  PaymentRequestRecord,
} from '../../src/lib/billing/types';

const fake = vi.hoisted(() => ({
  client: null as null | Record<string, unknown>,
}));

vi.mock('../../src/lib/auth/client', () => ({
  getSupabaseClient: () => fake.client,
}));

import {
  createPaymentRequest,
  hasPendingRequest,
  isManualPaymentMethod,
  parsePaymentRequest,
} from '../../src/lib/billing/requests';

const MIGRATION = readFileSync(
  new URL(
    '../../supabase/migrations/20261209000300_payment_requests.sql',
    import.meta.url,
  ),
  'utf8',
);

const ROW: Record<string, unknown> = {
  id: 'req_01',
  plan_id: 'llama',
  method: 'tropipay',
  reference: 'TX-1234',
  note: null,
  status: 'pending',
  created_at: '2026-12-10T00:00:00Z',
  reviewed_at: null,
};

const VALID: CreatePaymentRequestInput = {
  planId: 'llama',
  method: 'tropipay',
  reference: 'TX-1234',
};

function fakeClient(
  options: {
    session?: unknown;
    row?: unknown;
    insertError?: unknown;
    throwOnSingle?: boolean;
  } = {},
) {
  const insert = vi.fn();
  const single = vi.fn(async () => {
    if (options.throwOnSingle) throw new Error('network down');
    return {
      data: options.row === undefined ? ROW : options.row,
      error: options.insertError ?? null,
    };
  });
  const select = vi.fn(() => ({ single }));
  insert.mockImplementation(() => ({ select }));
  const from = vi.fn(() => ({ insert }));

  fake.client = {
    auth: {
      getSession: async () => ({
        data: {
          session:
            options.session === undefined ? { access_token: 'jwt' } : options.session,
        },
        error: null,
      }),
    },
    from,
  };

  return { from, insert, single };
}

beforeEach(() => {
  fake.client = null;
});

describe('isManualPaymentMethod', () => {
  it('accepts the five rails the browser may settle by hand', () => {
    for (const method of ['tropipay', 'binance', 'zinli', 'paypal', 'zelle']) {
      expect(isManualPaymentMethod(method)).toBe(true);
    }
  });

  it('rejects Play, unknown rails, null and non-strings', () => {
    for (const method of ['play', 'bitcoin', '', null, undefined, 7]) {
      expect(isManualPaymentMethod(method)).toBe(false);
    }
  });
});

describe('parsePaymentRequest', () => {
  it('maps a pending PostgREST row to the client record', () => {
    expect(parsePaymentRequest(ROW)).toEqual({
      id: 'req_01',
      planId: 'llama',
      method: 'tropipay',
      reference: 'TX-1234',
      note: null,
      status: 'pending',
      createdAt: '2026-12-10T00:00:00Z',
      reviewedAt: null,
    });
  });

  it('keeps a note and a review timestamp when present', () => {
    expect(
      parsePaymentRequest({
        ...ROW,
        note: 'Paid from the same email',
        status: 'approved',
        reviewed_at: '2026-12-10T12:00:00Z',
      }),
    ).toMatchObject({
      note: 'Paid from the same email',
      status: 'approved',
      reviewedAt: '2026-12-10T12:00:00Z',
    });
  });

  it.each([
    ['a non-object', null],
    ['an array', []],
    ['a missing id', { ...ROW, id: undefined }],
    ['a free plan', { ...ROW, plan_id: 'brasa' }],
    ['an unknown plan', { ...ROW, plan_id: 'dragon' }],
    ['the Play method', { ...ROW, method: 'play' }],
    ['a blank reference', { ...ROW, reference: '  ' }],
    ['an unknown status', { ...ROW, status: 'paid' }],
    ['a missing created_at', { ...ROW, created_at: undefined }],
  ])('drops %s instead of guessing', (_label, value) => {
    expect(parsePaymentRequest(value)).toBeNull();
  });
});

describe('createPaymentRequest validation', () => {
  const invalidCases: Array<
    [string, CreatePaymentRequestInput, PaymentRequestErrorCode]
  > = [
    ['a free plan', { ...VALID, planId: 'brasa' }, 'invalid_plan'],
    ['the Play method', { ...VALID, method: 'play' as never }, 'invalid_method'],
    ['a one-character reference', { ...VALID, reference: ' a ' }, 'invalid_reference'],
    [
      'an over-long reference',
      { ...VALID, reference: 'x'.repeat(201) },
      'invalid_reference',
    ],
    ['a control character in the reference', { ...VALID, reference: 'ok\u0001' }, 'invalid_reference'],
    ['an over-long note', { ...VALID, note: 'x'.repeat(1_001) }, 'invalid_note'],
    ['a control character in the note', { ...VALID, note: 'bad\u0000' }, 'invalid_note'],
  ];

  it.each(invalidCases)(
    'rejects %s before touching Supabase',
    async (_label, input, code) => {
      const { from } = fakeClient();

      const result = await createPaymentRequest(input);

      expect(result).toEqual({ ok: false, code });
      expect(from).not.toHaveBeenCalled();
    },
  );

  it('accepts the two- and 200-character reference boundaries', async () => {
    for (const reference of ['ab', 'x'.repeat(200)]) {
      const { insert } = fakeClient({ row: { ...ROW, reference } });
      const result = await createPaymentRequest({ ...VALID, reference });

      expect(result.ok).toBe(true);
      expect(insert).toHaveBeenCalledWith(
        expect.objectContaining({ reference }),
      );
    }
  });
});

describe('createPaymentRequest insert', () => {
  it('sends only plan, method, reference and note — never status, user or price', async () => {
    const { insert } = fakeClient();

    const result = await createPaymentRequest({
      ...VALID,
      reference: '  TX-1234  ',
      note: '  paid today  ',
    });

    expect(result).toEqual({
      ok: true,
      request: {
        id: 'req_01',
        planId: 'llama',
        method: 'tropipay',
        reference: 'TX-1234',
        note: null,
        status: 'pending',
        createdAt: '2026-12-10T00:00:00Z',
        reviewedAt: null,
      },
    });

    const payload = insert.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toEqual({
      plan_id: 'llama',
      method: 'tropipay',
      reference: 'TX-1234',
      note: 'paid today',
    });
    expect(Object.keys(payload).sort()).toEqual([
      'method',
      'note',
      'plan_id',
      'reference',
    ]);
    expect(payload).not.toHaveProperty('status');
    expect(payload).not.toHaveProperty('user_id');
    expect(payload).not.toHaveProperty('priceUsd');
  });

  it('stores a blank note as null', async () => {
    const { insert } = fakeClient();

    await createPaymentRequest({ ...VALID, note: '   ' });

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ note: null }),
    );
  });

  it('reports not_configured without Supabase', async () => {
    await expect(createPaymentRequest(VALID)).resolves.toEqual({
      ok: false,
      code: 'not_configured',
    });
  });

  it('refuses to insert without a session', async () => {
    const { from } = fakeClient({ session: null });

    await expect(createPaymentRequest(VALID)).resolves.toEqual({
      ok: false,
      code: 'not_authenticated',
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('never claims success when the insert is denied', async () => {
    fakeClient({ insertError: { message: 'row-level security' } });

    await expect(createPaymentRequest(VALID)).resolves.toEqual({
      ok: false,
      code: 'request_failed',
    });
  });

  it('rejects a row that does not round-trip as a payment request', async () => {
    fakeClient({ row: { ...ROW, plan_id: 'brasa' } });

    await expect(createPaymentRequest(VALID)).resolves.toEqual({
      ok: false,
      code: 'request_failed',
    });
  });

  it('fails closed when the insert throws', async () => {
    fakeClient({ throwOnSingle: true });

    await expect(createPaymentRequest(VALID)).resolves.toEqual({
      ok: false,
      code: 'request_failed',
    });
  });
});

describe('hasPendingRequest', () => {
  const base: PaymentRequestRecord = {
    id: 'req_01',
    planId: 'llama',
    method: 'tropipay',
    reference: 'TX-1234',
    note: null,
    status: 'pending',
    createdAt: '2026-12-10T00:00:00Z',
    reviewedAt: null,
  };

  it('is true only while at least one request is pending', () => {
    expect(hasPendingRequest([base])).toBe(true);
    expect(hasPendingRequest([{ ...base, status: 'approved' }])).toBe(false);
    expect(hasPendingRequest([{ ...base, status: 'rejected' }])).toBe(false);
    expect(hasPendingRequest([])).toBe(false);
  });
});

describe('payment_requests SQL contract', () => {
  it('grants insert only on the four reader-owned columns', () => {
    const grant = MIGRATION.match(
      /grant insert \(([^)]+)\)\s+on table public\.payment_requests/i,
    )?.[1];

    expect(grant).toBeDefined();
    expect(
      (grant ?? '').split(',').map((column) => column.trim()),
    ).toEqual(['plan_id', 'method', 'reference', 'note']);
    expect(MIGRATION).toContain("status text not null default 'pending'");
  });

  it('forces the insert to be the caller’s own pending row', () => {
    expect(MIGRATION).toContain('(select auth.uid()) = user_id');
    expect(MIGRATION).toContain("and status = 'pending'");
    expect(MIGRATION).toContain(
      'revoke all on table public.payment_requests from anon, authenticated',
    );
    expect(MIGRATION).not.toContain('grant update');
    expect(MIGRATION).not.toContain('grant delete');
  });

  it('applies approval only on pending -> approved', () => {
    const body = MIGRATION.slice(
      MIGRATION.indexOf(
        'create or replace function public.payment_requests_apply_approval()',
      ),
    );

    expect(body).toContain("if new.status <> 'approved' then");
    expect(body).toContain("if old.status = 'approved' then");
    expect(body).toContain("if old.status <> 'pending' then");
    expect(body.indexOf("if new.status <> 'approved'")).toBeLessThan(
      body.indexOf('insert into public.subscriptions'),
    );
  });

  it('grants one month for Llama and one year for Fénix', () => {
    const body = MIGRATION.slice(
      MIGRATION.indexOf(
        'create or replace function public.payment_requests_apply_approval()',
      ),
    );

    expect(body).toContain("when 'llama' then interval '1 month'");
    expect(body).toContain('else interval \'1 year\'');
  });

  it('writes an active manual row with no auto-renew', () => {
    const body = MIGRATION.slice(
      MIGRATION.indexOf(
        'create or replace function public.payment_requests_apply_approval()',
      ),
    );

    expect(body).toContain("'manual'");
    expect(body).toContain("'payment_request:' || new.id::text");
    expect(body).toContain('cancel_at_period_end = false');
    expect(body).not.toMatch(/auto[_ ]?renew/i);
    expect(body).not.toContain('renewal');
  });

  it('keeps a rejection away from subscriptions and prices out of the table', () => {
    const body = MIGRATION.slice(
      MIGRATION.indexOf(
        'create or replace function public.payment_requests_apply_approval()',
      ),
    );
    const rejectGuard = body.indexOf("if new.status <> 'approved'");
    const subscriptionsWrite = body.indexOf('insert into public.subscriptions');

    expect(rejectGuard).toBeGreaterThanOrEqual(0);
    expect(subscriptionsWrite).toBeGreaterThan(rejectGuard);
    expect(MIGRATION.toLowerCase()).not.toContain('price');
  });
});
