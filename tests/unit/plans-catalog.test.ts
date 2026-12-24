// @vitest-environment node
/**
 * Plan catalog, gates and the server-side limit mirror for Phase 7.
 *
 * The catalog is the only price source; the client never sends a price. The
 * SQL `plan_limits` table is the server copy the quota RPC reads, so the two
 * must agree exactly. Gates are pure decisions and never spend quota.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ANNUAL_PAID_MONTHS,
  ANNUAL_PRICE_USD,
  FREE_LIMITS,
  MONTHLY_PRICE_USD,
  MONTHS_PER_YEAR,
  PLANS,
  PLAN_BY_ID,
  PLAN_IDS,
  PRO_LIMITS,
  annualSavingsUsd,
  monthlyEquivalentUsd,
} from '../../src/lib/plans/catalog';
import { parseEntitlement } from '../../src/lib/plans/entitlement';
import {
  ALWAYS_LOCAL_SURFACES,
  billingGate,
  canImportFromWeb,
  canUseTranslation,
  translationChapterAllowed,
} from '../../src/lib/plans/gates';

const QUOTA_SQL = readFileSync(
  new URL(
    '../../supabase/migrations/20261209000200_usage_daily_quotas.sql',
    import.meta.url,
  ),
  'utf8',
);

function sqlLimitRows(): Array<[string, number, number, number]> {
  const rows: Array<[string, number, number, number]> = [];
  for (const match of QUOTA_SQL.matchAll(
    /\('([a-z]+)',\s*(\d+),\s*(\d+),\s*(\d+)\)/g,
  )) {
    rows.push([
      match[1],
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
    ]);
  }
  return rows;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('plan catalog', () => {
  it('has exactly three plans in display order', () => {
    expect(PLAN_IDS).toEqual(['brasa', 'llama', 'fenix']);
    expect(PLANS.map((plan) => plan.id)).toEqual(PLAN_IDS);
    expect(Object.keys(PLAN_BY_ID).sort()).toEqual([...PLAN_IDS].sort());
  });

  it('keeps Brasa free forever at zero dollars', () => {
    const brasa = PLAN_BY_ID.brasa;

    expect(brasa.priceUsd).toBe(0);
    expect(brasa.interval).toBe('forever');
    expect(brasa.limits).toEqual(FREE_LIMITS);
    expect(brasa.cta).toEqual({ kind: 'free', href: '/library' });
    expect(brasa.popular).toBe(false);
  });

  it('prices Llama monthly and Fénix at ten months for a year', () => {
    expect(PLAN_BY_ID.llama.priceUsd).toBe(MONTHLY_PRICE_USD);
    expect(PLAN_BY_ID.llama.interval).toBe('month');
    expect(PLAN_BY_ID.fenix.priceUsd).toBe(ANNUAL_PRICE_USD);
    expect(PLAN_BY_ID.fenix.interval).toBe('year');

    expect(ANNUAL_PRICE_USD).toBe(MONTHLY_PRICE_USD * ANNUAL_PAID_MONTHS);
    expect(monthlyEquivalentUsd(PLAN_BY_ID.fenix)).toBeCloseTo(12.5);
    expect(monthlyEquivalentUsd(PLAN_BY_ID.llama)).toBeNull();
    expect(annualSavingsUsd()).toBe(
      MONTHLY_PRICE_USD * MONTHS_PER_YEAR - ANNUAL_PRICE_USD,
    );
  });

  it('gives both paid plans the same pro limits, above free', () => {
    expect(PLAN_BY_ID.llama.limits).toEqual(PRO_LIMITS);
    expect(PLAN_BY_ID.fenix.limits).toEqual(PRO_LIMITS);

    expect(PRO_LIMITS.chatPerDay).toBeGreaterThan(FREE_LIMITS.chatPerDay);
    expect(PRO_LIMITS.quickPerDay).toBeGreaterThan(FREE_LIMITS.quickPerDay);
    expect(PRO_LIMITS.translationChapterSample).toBeGreaterThan(
      FREE_LIMITS.translationChapterSample,
    );
  });

  it('marks exactly one popular plan and one paid CTA per plan', () => {
    expect(PLANS.filter((plan) => plan.popular)).toHaveLength(1);
    expect(PLAN_BY_ID.llama.popular).toBe(true);

    for (const plan of PLANS.filter((row) => row.priceUsd > 0)) {
      expect(plan.cta.kind).toBe('paid');
      if (plan.cta.kind === 'paid') {
        expect(plan.cta.upgrade).toBe(plan.id);
        expect(plan.cta.href).toBe(`/library?upgrade=${plan.id}`);
      }
    }
  });

  it('separates the sample translator from the full studio', () => {
    expect(PLAN_BY_ID.brasa.features).toContain('translateSample');
    expect(PLAN_BY_ID.brasa.features).not.toContain('translateStudio');
    expect(PLAN_BY_ID.llama.features).toContain('translateStudio');
    expect(PLAN_BY_ID.llama.features).not.toContain('translateSample');
  });

  it('keeps whole-dollar, non-negative prices', () => {
    for (const plan of PLANS) {
      expect(Number.isInteger(plan.priceUsd)).toBe(true);
      expect(plan.priceUsd).toBeGreaterThanOrEqual(0);
    }
  });

  it('does not carry a price in the authoritative entitlement payload', () => {
    const parsed = parseEntitlement(
      {
        plan: 'llama',
        pro: true,
        status: 'active',
        currentPeriodEnd: '2099-01-01T00:00:00.000Z',
        cancelAtPeriodEnd: false,
        source: 'manual',
        priceUsd: 0,
      },
      new Date('2026-06-01T00:00:00.000Z'),
    );

    expect(parsed.pro).toBe(true);
    expect(parsed).not.toHaveProperty('priceUsd');
  });
});

describe('server-side limit mirror', () => {
  it('matches the catalog limits exactly', () => {
    expect(sqlLimitRows()).toEqual([
      ['brasa', FREE_LIMITS.chatPerDay, FREE_LIMITS.quickPerDay, FREE_LIMITS.translationChapterSample],
      ['llama', PRO_LIMITS.chatPerDay, PRO_LIMITS.quickPerDay, PRO_LIMITS.translationChapterSample],
      ['fenix', PRO_LIMITS.chatPerDay, PRO_LIMITS.quickPerDay, PRO_LIMITS.translationChapterSample],
    ]);
  });

  it('keeps plan limits unreadable and prices out of the database', () => {
    expect(QUOTA_SQL).toContain(
      'revoke all on table public.plan_limits from anon, authenticated',
    );
    expect(QUOTA_SQL.toLowerCase()).not.toContain('price');
  });
});

describe('local surfaces', () => {
  it('never gates reading, notes, import, export, listen or compare', () => {
    for (const surface of [
      'library',
      'reading',
      'notes',
      'bookmarks',
      'highlights',
      'import',
      'export',
      'listen',
      'compare',
    ]) {
      expect(ALWAYS_LOCAL_SURFACES).toContain(surface);
    }
    expect(ALWAYS_LOCAL_SURFACES).not.toContain('ask');
  });
});

describe('billing gate', () => {
  it('is ready for the manual provider', () => {
    expect(billingGate()).toEqual({ ready: true, state: 'ready' });
  });
});

describe('web import gate', () => {
  it('allows an unknown allowance and reports placeholders', () => {
    expect(canImportFromWeb()).toEqual({
      allowed: true,
      source: 'placeholder',
      allowance: { remaining: null, limit: null, planId: null },
      refusal: null,
    });
  });

  it('denies at zero and never reports a negative remaining count', () => {
    expect(canImportFromWeb({ remaining: 0, limit: 30 })).toMatchObject({
      allowed: false,
      refusal: 'quota-exhausted',
      allowance: { remaining: 0, limit: 30 },
    });
    expect(canImportFromWeb({ remaining: -4 })).toMatchObject({
      allowed: false,
      allowance: { remaining: 0 },
    });
  });

  it('floors a fractional count and ignores unusable values', () => {
    expect(canImportFromWeb({ remaining: 2.9, limit: 30 })).toMatchObject({
      allowed: true,
      allowance: { remaining: 2, limit: 30 },
    });
    expect(canImportFromWeb({ remaining: Number.NaN }).allowed).toBe(true);
    expect(canImportFromWeb({ remaining: Number.POSITIVE_INFINITY }).allowed).toBe(
      true,
    );
  });
});

describe('translation gate', () => {
  it('lets a server-confirmed pro reader run the whole book', () => {
    const gate = canUseTranslation({ entitled: true });

    expect(gate).toEqual({
      allowed: true,
      sampleChapters: 1,
      source: 'plan',
      refusal: null,
    });
    expect(translationChapterAllowed(gate, 0)).toBe(true);
    expect(translationChapterAllowed(gate, 99)).toBe(true);
  });

  it('waits instead of flashing the sample while the read is in flight', () => {
    vi.stubEnv('DEV', false);
    const gate = canUseTranslation({ loading: true });

    expect(gate).toEqual({
      allowed: false,
      sampleChapters: 1,
      source: 'loading',
      refusal: 'wait',
    });
    expect(translationChapterAllowed(gate, 0)).toBe(false);
  });

  it('limits a free reader to the first chapter as a sample', () => {
    vi.stubEnv('DEV', false);
    const gate = canUseTranslation({});

    expect(gate).toEqual({
      allowed: false,
      sampleChapters: 1,
      source: 'sample',
      refusal: 'upgrade',
    });
    expect(translationChapterAllowed(gate, 0)).toBe(true);
    expect(translationChapterAllowed(gate, 1)).toBe(false);
  });

  it('exposes the whole book in a dev build as a labelled preview', () => {
    vi.stubEnv('DEV', true);
    const gate = canUseTranslation({});

    expect(gate.source).toBe('dev');
    expect(gate.allowed).toBe(true);
    expect(translationChapterAllowed(gate, 42)).toBe(true);
  });

  it('lets an explicit pro entitlement win over a dev build', () => {
    vi.stubEnv('DEV', true);
    expect(canUseTranslation({ entitled: true }).source).toBe('plan');
  });
});
