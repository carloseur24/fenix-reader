/**
 * Supabase configuration boundary for Phase 7.
 *
 * Auth is optional and must fail closed: a missing pair, a remote plain-HTTP
 * URL or a malformed value leaves the reader local and signed out. Only the
 * public anon key belongs in this module.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadConfig() {
  return import('../../src/lib/auth/config');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('getSupabaseConfig', () => {
  it('is off when both values are missing', async () => {
    vi.resetModules();
    const { getSupabaseConfig, isAuthConfigured } = await loadConfig();

    expect(getSupabaseConfig()).toBeNull();
    expect(isAuthConfigured()).toBe(false);
  });

  it('is off when only the URL is present', async () => {
    vi.stubEnv('PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('PUBLIC_SUPABASE_ANON_KEY', '');
    vi.resetModules();
    const { getSupabaseConfig } = await loadConfig();

    expect(getSupabaseConfig()).toBeNull();
  });

  it('is off when only the anon key is present', async () => {
    vi.stubEnv('PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    vi.resetModules();
    const { getSupabaseConfig } = await loadConfig();

    expect(getSupabaseConfig()).toBeNull();
  });

  it('accepts an HTTPS project and trims a trailing slash', async () => {
    vi.stubEnv('PUBLIC_SUPABASE_URL', ' https://project.supabase.co/ ');
    vi.stubEnv('PUBLIC_SUPABASE_ANON_KEY', ' anon-key ');
    vi.resetModules();
    const { getSupabaseConfig, isAuthConfigured } = await loadConfig();

    expect(getSupabaseConfig()).toEqual({
      url: 'https://project.supabase.co',
      anonKey: 'anon-key',
    });
    expect(isAuthConfigured()).toBe(true);
  });

  it('allows plain HTTP only for a local Supabase stack', async () => {
    vi.stubEnv('PUBLIC_SUPABASE_URL', 'http://localhost:54321');
    vi.stubEnv('PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    vi.resetModules();
    let config = await loadConfig();
    expect(config.getSupabaseConfig()).not.toBeNull();

    vi.resetModules();
    vi.stubEnv('PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    config = await loadConfig();
    expect(config.getSupabaseConfig()).not.toBeNull();
  });

  it('rejects remote plain HTTP and non-HTTP protocols', async () => {
    for (const url of [
      'http://project.supabase.co',
      'ftp://project.supabase.co',
      'javascript:alert(1)',
      'not a url',
    ]) {
      vi.resetModules();
      vi.stubEnv('PUBLIC_SUPABASE_URL', url);
      vi.stubEnv('PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
      const { getSupabaseConfig } = await loadConfig();
      expect(getSupabaseConfig(), url).toBeNull();
    }
  });

  it('caches one answer for the life of the page', async () => {
    vi.stubEnv('PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
    vi.resetModules();
    const { getSupabaseConfig } = await loadConfig();

    const first = getSupabaseConfig();
    vi.stubEnv('PUBLIC_SUPABASE_URL', 'https://other.supabase.co');
    const second = getSupabaseConfig();

    expect(second).toBe(first);
  });
});
