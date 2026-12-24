// @vitest-environment node
/**
 * Quota parsing and the no-over-limit contract for Phase 7.
 *
 * The browser only validates what `get_usage_today` / `consume_quota` return.
 * A malformed payload hides the meter; a denial is preserved as `allowed:
 * false`; a remaining count is never negative. The SQL side owns the atomic
 * reservation and the final unit, so its invariants are pinned here too.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  FREE_LIMITS,
  PRO_LIMITS,
} from '../../src/lib/plans/catalog';
import { parseEntitlement } from '../../src/lib/plans/entitlement';
import {
  parseQuotaHeaders,
  parseQuotaSnapshot,
  parseUsageToday,
  resetCountdown,
} from '../../src/lib/usage/types';

const QUOTA_SQL = readFileSync(
  new URL(
    '../../supabase/migrations/20261209000200_usage_daily_quotas.sql',
    import.meta.url,
  ),
  'utf8',
);

const RESETS_AT = '2026-12-11T00:00:00Z';
const RESETS_AT_ISO = '2026-12-11T00:00:00.000Z';
const RESERVATION = '0f8fad5b-d9cb-469f-a165-70867728950e';

function usagePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    plan: 'brasa',
    limits: { chat: 20, quick: 30, translate: 1 },
    usage: { chat: 4, quick: 5, translate: 0, tokensIn: 120, tokensOut: 30 },
    resetsAt: RESETS_AT,
    ...overrides,
  };
}

function headerGet(headers: Record<string, string>) {
  return (name: string): string | null => headers[name] ?? null;
}

describe('parseUsageToday', () => {
  it('accepts the full meter payload', () => {
    expect(parseUsageToday(usagePayload())).toEqual({
      plan: 'brasa',
      limits: { chat: 20, quick: 30, translate: 1 },
      usage: { chat: 4, quick: 5, translate: 0, tokensIn: 120, tokensOut: 30 },
      resetsAt: RESETS_AT_ISO,
    });
  });

  it('keeps a null limit as an uncapped bucket', () => {
    const parsed = parseUsageToday(
      usagePayload({ limits: { chat: null, quick: 30, translate: 1 } }),
    );

    expect(parsed?.limits.chat).toBeNull();
  });

  it('floors fractional counts instead of showing a fraction', () => {
    const parsed = parseUsageToday(
      usagePayload({
        usage: { chat: 4.9, quick: 5, translate: 0, tokensIn: 1, tokensOut: 1 },
      }),
    );

    expect(parsed?.usage.chat).toBe(4);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a missing plan', usagePayload({ plan: undefined })],
    ['an unknown plan', usagePayload({ plan: 'dragon' })],
    ['missing limits', usagePayload({ limits: undefined })],
    ['a non-numeric limit', usagePayload({ limits: { chat: '20', quick: 30, translate: 1 } })],
    ['a negative limit', usagePayload({ limits: { chat: -1, quick: 30, translate: 1 } })],
    ['missing usage', usagePayload({ usage: undefined })],
    [
      'a missing usage bucket',
      usagePayload({ usage: { chat: 1, quick: 2, translate: 0, tokensIn: 1 } }),
    ],
    [
      'a negative usage count',
      usagePayload({
        usage: { chat: -1, quick: 2, translate: 0, tokensIn: 1, tokensOut: 1 },
      }),
    ],
    ['a missing reset', usagePayload({ resetsAt: undefined })],
    ['a malformed reset', usagePayload({ resetsAt: 'tomorrow' })],
  ])('hides the meter for %s', (_label, value) => {
    expect(parseUsageToday(value)).toBeNull();
  });
});

describe('parseQuotaSnapshot', () => {
  it('accepts a gateway reservation snapshot', () => {
    expect(
      parseQuotaSnapshot({
        kind: 'chat',
        plan: 'brasa',
        limit: 20,
        used: 4,
        remaining: 16,
        resetsAt: RESETS_AT,
        allowed: true,
        reservationId: RESERVATION,
      }),
    ).toEqual({
      kind: 'chat',
      plan: 'brasa',
      limit: 20,
      used: 4,
      remaining: 16,
      resetsAt: RESETS_AT_ISO,
      allowed: true,
      reservationId: RESERVATION,
    });
  });

  it('derives used from a denial body that omits it', () => {
    const parsed = parseQuotaSnapshot({
      kind: 'quick',
      plan: 'brasa',
      limit: 30,
      remaining: 0,
      resetsAt: RESETS_AT,
      allowed: false,
    });

    expect(parsed).toMatchObject({ used: 30, remaining: 0, allowed: false });
  });

  it('preserves a null cap and a null remaining count', () => {
    const parsed = parseQuotaSnapshot({
      kind: 'chat',
      plan: 'llama',
      limit: null,
      used: 850,
      remaining: null,
      resetsAt: RESETS_AT,
    });

    expect(parsed).toMatchObject({ limit: null, remaining: null, used: 850 });
  });

  it('defaults allowed to true and keeps an explicit denial', () => {
    const base = {
      kind: 'chat',
      plan: 'brasa',
      limit: 20,
      remaining: 0,
      resetsAt: RESETS_AT,
    };

    expect(parseQuotaSnapshot(base)?.allowed).toBe(true);
    expect(parseQuotaSnapshot({ ...base, allowed: false })?.allowed).toBe(false);
  });

  it('uses the fallback kind for a body without one', () => {
    const parsed = parseQuotaSnapshot(
      {
        plan: 'brasa',
        limit: 30,
        used: 0,
        remaining: 30,
        resetsAt: RESETS_AT,
      },
      'quick',
    );

    expect(parsed?.kind).toBe('quick');
  });

  it('drops an invalid reservation id but keeps the snapshot', () => {
    const parsed = parseQuotaSnapshot({
      kind: 'chat',
      plan: 'brasa',
      limit: 20,
      used: 0,
      remaining: 20,
      resetsAt: RESETS_AT,
      reservationId: 'not-a-uuid',
    });

    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty('reservationId');
  });

  it.each([
    ['null', null, undefined],
    ['an array', [], undefined],
    ['an unknown kind without a fallback', { plan: 'brasa' }, undefined],
    ['an unknown plan', { kind: 'chat', plan: 'dragon' }, undefined],
    ['a negative limit', { kind: 'chat', plan: 'brasa', limit: -1, remaining: 0 }, undefined],
    ['a negative remaining count', { kind: 'chat', plan: 'brasa', limit: 20, remaining: -1 }, undefined],
    ['a negative used count', { kind: 'chat', plan: 'brasa', limit: 20, used: -1, remaining: 20 }, undefined],
    ['another malformed reset', { kind: 'chat', plan: 'brasa', limit: 20, remaining: 20, resetsAt: 'soon' }, undefined],
  ])('returns null for %s', (_label, value, fallback) => {
    expect(parseQuotaSnapshot(value, fallback)).toBeNull();
  });
});

describe('parseQuotaHeaders', () => {
  it('reads a successful reservation from the gateway headers', () => {
    const parsed = parseQuotaHeaders(
      headerGet({
        'x-usage-kind': 'chat',
        'x-usage-plan': 'brasa',
        'x-usage-limit': '20',
        'x-usage-used': '4',
        'x-usage-remaining': '16',
        'x-usage-resets-at': RESETS_AT,
      }),
    );

    expect(parsed).toEqual({
      kind: 'chat',
      plan: 'brasa',
      limit: 20,
      used: 4,
      remaining: 16,
      resetsAt: RESETS_AT_ISO,
      allowed: true,
    });
  });

  it('understands the wire spelling for an uncapped bucket', () => {
    const parsed = parseQuotaHeaders(
      headerGet({
        'x-usage-kind': 'translate',
        'x-usage-plan': 'fenix',
        'x-usage-limit': 'unlimited',
        'x-usage-used': '17',
        'x-usage-remaining': 'unlimited',
        'x-usage-resets-at': RESETS_AT,
      }),
    );

    expect(parsed).toMatchObject({ limit: null, remaining: null, used: 17 });
  });

  it('returns null when any required header is missing or unusable', () => {
    const complete = {
      'x-usage-kind': 'chat',
      'x-usage-plan': 'brasa',
      'x-usage-limit': '20',
      'x-usage-used': '4',
      'x-usage-remaining': '16',
      'x-usage-resets-at': RESETS_AT,
    };

    expect(parseQuotaHeaders(headerGet({ ...complete, 'x-usage-kind': '' }))).toBeNull();
    expect(parseQuotaHeaders(headerGet({ ...complete, 'x-usage-remaining': '' }))).toBeNull();
    expect(parseQuotaHeaders(headerGet({ ...complete, 'x-usage-limit': 'many' }))).toBeNull();
    expect(parseQuotaHeaders(headerGet({ ...complete, 'x-usage-plan': 'dragon' }))).toBeNull();
    expect(parseQuotaHeaders(headerGet({ ...complete, 'x-usage-resets-at': 'soon' }))).toBeNull();
  });
});

describe('resetCountdown', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');

  it('counts whole hours to the next UTC reset', () => {
    expect(resetCountdown('2026-12-10T17:00:00Z', now)).toEqual({
      hours: 5,
      soon: false,
    });
  });

  it('reports less than one hour as soon', () => {
    expect(resetCountdown('2026-12-10T12:30:00Z', now)).toEqual({
      hours: 1,
      soon: true,
    });
  });

  it('treats a passed reset as zero hours, soon', () => {
    expect(resetCountdown('2026-12-10T11:00:00Z', now)).toEqual({
      hours: 0,
      soon: true,
    });
    expect(resetCountdown('2026-12-10T12:00:00Z', now)).toEqual({
      hours: 0,
      soon: true,
    });
  });

  it('returns null for an unusable timestamp', () => {
    expect(resetCountdown('not-a-date', now)).toBeNull();
  });
});

describe('quota transitions', () => {
  it('moves free -> limit -> pro -> expired without over-limit counts', () => {
    const freeLimit = FREE_LIMITS.chatPerDay;

    const atFreeLimit = parseQuotaSnapshot({
      kind: 'chat',
      plan: 'brasa',
      limit: freeLimit,
      used: freeLimit,
      remaining: 0,
      resetsAt: RESETS_AT,
      allowed: false,
    });
    expect(atFreeLimit).toMatchObject({
      plan: 'brasa',
      allowed: false,
      remaining: 0,
    });

    const stillZero = parseQuotaSnapshot({
      kind: 'chat',
      plan: 'brasa',
      limit: freeLimit,
      used: freeLimit + 7,
      remaining: 0,
      resetsAt: RESETS_AT,
      allowed: false,
    });
    expect(stillZero?.remaining).toBe(0);

    const pro = parseQuotaSnapshot({
      kind: 'chat',
      plan: 'llama',
      limit: PRO_LIMITS.chatPerDay,
      used: freeLimit,
      remaining: PRO_LIMITS.chatPerDay - freeLimit,
      resetsAt: RESETS_AT,
      allowed: true,
    });
    expect(pro).toMatchObject({
      plan: 'llama',
      allowed: true,
      remaining: PRO_LIMITS.chatPerDay - freeLimit,
    });

    const expired = parseEntitlement(
      {
        plan: 'llama',
        pro: true,
        status: 'active',
        currentPeriodEnd: '2026-05-01T00:00:00Z',
        cancelAtPeriodEnd: false,
        source: 'manual',
      },
      new Date('2026-06-01T00:00:00Z'),
    );
    expect(expired).toMatchObject({ plan: 'brasa', pro: false, status: 'expired' });

    const backToFree = parseQuotaSnapshot({
      kind: 'chat',
      plan: expired.plan,
      limit: FREE_LIMITS.chatPerDay,
      used: FREE_LIMITS.chatPerDay,
      remaining: 0,
      resetsAt: RESETS_AT,
      allowed: false,
    });
    expect(backToFree).toMatchObject({ plan: 'brasa', allowed: false, remaining: 0 });
  });
});

describe('consume_quota SQL contract', () => {
  it('serializes the last unit and clamps remaining at zero', () => {
    expect(QUOTA_SQL).toContain('where $3::integer is null or u.%1$I < $3');
    expect(QUOTA_SQL).toContain('greatest(v_limit - v_used, 0)');
  });

  it('denies a zero limit without touching the row', () => {
    expect(QUOTA_SQL).toContain('if v_limit = 0 then');
    expect(QUOTA_SQL).toContain("'allowed', false");
  });

  it('derives the plan server-side and accepts only a quota kind', () => {
    expect(QUOTA_SQL).toContain('v_plan := public.usage_plan_for_caller();');
    expect(QUOTA_SQL).toContain('create or replace function public.consume_quota(p_kind text)');
    expect(QUOTA_SQL).not.toContain('p_limit');
    expect(QUOTA_SQL).not.toContain('p_plan');
    expect(QUOTA_SQL).not.toContain('p_user');
  });
});
