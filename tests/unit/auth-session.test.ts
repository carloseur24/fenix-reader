/**
 * Session and entitlement rules for Phase 7.
 *
 * The server is the only authority: a malformed `get_entitlement` payload, a
 * failed session read, an expired token or a paid row without `pro: true` all
 * settle on Brasa. These tests pin that fail-closed mapping, the auth gate and
 * the redirect boundary before any UI reads them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';

const fake = vi.hoisted(() => ({
  client: null as null | Record<string, unknown>,
}));

vi.mock('../../src/lib/auth/client', () => ({
  getSupabaseClient: () => fake.client,
}));

import { isEmailAddress } from '../../src/lib/auth/actions';
import { authRedirectUrl } from '../../src/lib/auth/config';
import {
  getSession,
  isSessionExpired,
  onAuthStateChange,
} from '../../src/lib/auth/session';
import {
  FREE_ENTITLEMENT,
  isProEntitlement,
  parseEntitlement,
  type Entitlement,
} from '../../src/lib/plans/entitlement';
import {
  chatGate,
  planFallbackNotice,
} from '../../src/lib/plans/gates';

const NOW = new Date('2026-06-01T00:00:00.000Z');
const OPEN_END = '2026-07-01T00:00:00.000Z';
const CLOSED_END = '2026-05-01T00:00:00.000Z';

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    plan: 'llama',
    pro: true,
    status: 'active',
    currentPeriodEnd: OPEN_END,
    cancelAtPeriodEnd: false,
    source: 'manual',
    ...overrides,
  };
}

function session(expiresAt?: number): Session {
  return { expires_at: expiresAt } as unknown as Session;
}

beforeEach(() => {
  fake.client = null;
});

describe('parseEntitlement', () => {
  it('preserves an active, unexpired paid entitlement', () => {
    const parsed = parseEntitlement(payload(), NOW);

    expect(parsed).toEqual({
      plan: 'llama',
      pro: true,
      status: 'active',
      currentPeriodEnd: OPEN_END,
      cancelAtPeriodEnd: false,
      source: 'manual',
    });
    expect(isProEntitlement(parsed)).toBe(true);
  });

  it('normalizes the period timestamp and ignores unknown fields', () => {
    const parsed = parseEntitlement(
      payload({
        currentPeriodEnd: '2026-07-01T02:00:00+02:00',
        priceUsd: 0,
        email: 'reader@example.com',
      }),
      NOW,
    );

    expect(parsed.currentPeriodEnd).toBe('2026-07-01T00:00:00.000Z');
    expect(parsed).not.toHaveProperty('priceUsd');
    expect(parsed).not.toHaveProperty('email');
  });

  it('accepts a trialing Play entitlement while its period is open', () => {
    const parsed = parseEntitlement(
      payload({ plan: 'fenix', status: 'trialing', source: 'play' }),
      NOW,
    );

    expect(parsed.pro).toBe(true);
    expect(parsed.plan).toBe('fenix');
    expect(parsed.source).toBe('play');
  });

  it('treats a null period end as open-ended', () => {
    const parsed = parseEntitlement(
      payload({ currentPeriodEnd: null }),
      NOW,
    );

    expect(parsed.pro).toBe(true);
    expect(parsed.currentPeriodEnd).toBeNull();
  });

  it('downgrades when the server does not also say pro', () => {
    const parsed = parseEntitlement(payload({ pro: false }), NOW);

    expect(parsed.plan).toBe('brasa');
    expect(parsed.pro).toBe(false);
    expect(parsed.status).toBe('active');
  });

  it('never promotes Brasa, a free source or a non-active status', () => {
    for (const overrides of [
      { plan: 'brasa' },
      { source: 'free' },
      { status: 'canceled' },
      { status: 'past_due' },
      { status: 'expired' },
      { status: 'paused' },
      { status: 'unpaid' },
    ]) {
      const parsed = parseEntitlement(payload(overrides), NOW);
      expect(parsed.plan).toBe('brasa');
      expect(parsed.pro).toBe(false);
      expect(isProEntitlement(parsed)).toBe(false);
    }
  });

  it('marks an active row with a closed period as expired', () => {
    const parsed = parseEntitlement(
      payload({ currentPeriodEnd: CLOSED_END }),
      NOW,
    );

    expect(parsed.plan).toBe('brasa');
    expect(parsed.pro).toBe(false);
    expect(parsed.status).toBe('expired');
  });

  it('treats the exact period end as closed', () => {
    const parsed = parseEntitlement(
      payload({ currentPeriodEnd: NOW.toISOString() }),
      NOW,
    );

    expect(parsed.pro).toBe(false);
    expect(parsed.status).toBe('expired');
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'llama'],
    ['a missing plan', payload({ plan: undefined })],
    ['an unknown plan', payload({ plan: 'dragon' })],
    ['an unknown status', payload({ status: 'paid' })],
    ['an unknown source', payload({ source: 'gift' })],
    ['a malformed date', payload({ currentPeriodEnd: 'not-a-date' })],
    ['a numeric date', payload({ currentPeriodEnd: 1_800_000_000 })],
  ])('fails closed for %s', (_label, value) => {
    expect(parseEntitlement(value, NOW)).toBe(FREE_ENTITLEMENT);
  });

  it('only honours a literal true for boolean flags', () => {
    const parsed = parseEntitlement(
      payload({ cancelAtPeriodEnd: 'true' }),
      NOW,
    );

    expect(parsed.cancelAtPeriodEnd).toBe(false);
  });
});

describe('isProEntitlement', () => {
  const pro = parseEntitlement(payload(), NOW);

  it('rejects the free snapshot', () => {
    expect(isProEntitlement(FREE_ENTITLEMENT)).toBe(false);
  });

  it('rejects a past-due row even when the server said pro', () => {
    const stale: Entitlement = { ...pro, status: 'past_due' };
    expect(isProEntitlement(stale)).toBe(false);
  });

  it('rejects Brasa or a revoked pro flag', () => {
    expect(isProEntitlement({ ...pro, plan: 'brasa' })).toBe(false);
    expect(isProEntitlement({ ...pro, pro: false })).toBe(false);
  });

  it('accepts only the canonical paid snapshot', () => {
    expect(isProEntitlement(pro)).toBe(true);
  });
});

describe('chatGate', () => {
  it('allows a local build with no account gate', () => {
    expect(
      chatGate({ configured: false, signedIn: false, pro: false }),
    ).toEqual({ action: 'allow', reason: 'unconfigured' });
  });

  it('asks a signed-out reader to sign in when auth is configured', () => {
    expect(
      chatGate({ configured: true, signedIn: false, pro: false }),
    ).toEqual({ action: 'sign-in', reason: 'signed-out' });
  });

  it('never lets a pro flag bypass a missing session', () => {
    expect(
      chatGate({ configured: true, signedIn: false, pro: true }),
    ).toEqual({ action: 'sign-in', reason: 'signed-out' });
  });

  it('allows a signed-in free reader to spend the server allowance', () => {
    expect(
      chatGate({ configured: true, signedIn: true, pro: false }),
    ).toEqual({ action: 'allow', reason: 'free-quota' });
  });

  it('allows a signed-in pro reader under the pro allowance', () => {
    expect(
      chatGate({ configured: true, signedIn: true, pro: true }),
    ).toEqual({ action: 'allow', reason: 'pro' });
  });
});

describe('planFallbackNotice', () => {
  it('stays quiet while the entitlement read is in flight', () => {
    expect(planFallbackNotice('past_due', true)).toBeNull();
    expect(planFallbackNotice('expired', true)).toBeNull();
  });

  it('names the two states that stop granting pro', () => {
    expect(planFallbackNotice('past_due')).toBe('past-due');
    expect(planFallbackNotice('expired')).toBe('ended');
  });

  it('says nothing for a live, free or merely canceled plan', () => {
    expect(planFallbackNotice('active')).toBeNull();
    expect(planFallbackNotice('free')).toBeNull();
    expect(planFallbackNotice('canceled')).toBeNull();
  });
});

describe('isSessionExpired', () => {
  it('is false for a live token', () => {
    const live = Math.floor(Date.now() / 1000) + 3_600;
    expect(isSessionExpired(session(live))).toBe(false);
  });

  it('is true for an expired token', () => {
    const expired = Math.floor(Date.now() / 1000) - 60;
    expect(isSessionExpired(session(expired))).toBe(true);
  });

  it('does not invent an expiry when the field is absent', () => {
    expect(isSessionExpired(session(undefined))).toBe(false);
  });
});

describe('getSession', () => {
  it('returns null when Supabase is not configured', async () => {
    await expect(getSession()).resolves.toBeNull();
  });

  it('returns a live session', async () => {
    const live = session(Math.floor(Date.now() / 1000) + 3_600);
    fake.client = {
      auth: {
        getSession: async () => ({ data: { session: live }, error: null }),
      },
    };

    await expect(getSession()).resolves.toBe(live);
  });

  it('fails closed when the auth read returns an error', async () => {
    const live = session(Math.floor(Date.now() / 1000) + 3_600);
    fake.client = {
      auth: {
        getSession: async () => ({
          data: { session: live },
          error: { message: 'refresh failed' },
        }),
      },
    };

    await expect(getSession()).resolves.toBeNull();
  });

  it('clears the local copy of an expired session', async () => {
    const expired = session(Math.floor(Date.now() / 1000) - 60);
    const signOut = vi.fn(async () => ({ error: null }));
    fake.client = {
      auth: {
        getSession: async () => ({ data: { session: expired }, error: null }),
        signOut,
      },
    };

    await expect(getSession()).resolves.toBeNull();
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('fails closed when the auth read throws', async () => {
    fake.client = {
      auth: {
        getSession: async () => {
          throw new Error('network down');
        },
      },
    };

    await expect(getSession()).resolves.toBeNull();
  });
});

describe('onAuthStateChange', () => {
  it('delivers live sessions and converts expired ones to null', () => {
    const emitter: {
      fn: ((event: string, next: Session | null) => void) | null;
    } = { fn: null };
    const unsubscribe = vi.fn();
    fake.client = {
      auth: {
        onAuthStateChange: (
          callback: (event: string, next: Session | null) => void,
        ) => {
          emitter.fn = callback;
          return { data: { subscription: { unsubscribe } } };
        },
      },
    };

    const listener = vi.fn();
    const off = onAuthStateChange(listener);
    const live = session(Math.floor(Date.now() / 1000) + 3_600);
    const expired = session(Math.floor(Date.now() / 1000) - 60);

    emitter.fn?.('SIGNED_IN', live);
    emitter.fn?.('TOKEN_REFRESHED', expired);

    expect(listener).toHaveBeenNthCalledWith(1, live, 'SIGNED_IN');
    expect(listener).toHaveBeenNthCalledWith(2, null, 'TOKEN_REFRESHED');

    off();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('is a no-op without a client', () => {
    const listener = vi.fn();
    const off = onAuthStateChange(listener);

    expect(() => off()).not.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });

  it('is a no-op when the subscription throws', () => {
    fake.client = {
      auth: {
        onAuthStateChange: () => {
          throw new Error('subscription failed');
        },
      },
    };

    const off = onAuthStateChange(vi.fn());
    expect(() => off()).not.toThrow();
  });
});

describe('authRedirectUrl', () => {
  it('keeps a same-origin path and query, dropping the old fragment', () => {
    const origin = window.location.origin;
    expect(authRedirectUrl('/read/abc?page=2#old-anchor')).toBe(
      `${origin}/read/abc?page=2`,
    );
  });

  it('falls back to /library for another origin', () => {
    const origin = window.location.origin;
    expect(authRedirectUrl('https://evil.example/steal')).toBe(`${origin}/library`);
  });

  it('falls back for a protocol-relative or non-http URL', () => {
    const origin = window.location.origin;
    expect(authRedirectUrl('//evil.example/steal')).toBe(`${origin}/library`);
    expect(authRedirectUrl('javascript:alert(1)')).toBe(`${origin}/library`);
  });

  it('uses the current reader URL when no return path is passed', () => {
    const origin = window.location.origin;
    window.history.replaceState({}, '', '/read/book-1?page=3');
    try {
      expect(authRedirectUrl()).toBe(`${origin}/read/book-1?page=3`);
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});

describe('isEmailAddress', () => {
  it('accepts a normal address and trims surrounding space', () => {
    expect(isEmailAddress('reader@example.com')).toBe(true);
    expect(isEmailAddress('  reader@example.com  ')).toBe(true);
  });

  it('rejects an address without a domain or with whitespace inside', () => {
    expect(isEmailAddress('reader@example')).toBe(false);
    expect(isEmailAddress('read er@example.com')).toBe(false);
    expect(isEmailAddress('')).toBe(false);
  });
});
