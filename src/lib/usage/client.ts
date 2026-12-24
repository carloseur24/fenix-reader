/**
 * The one browser read of the quota snapshot.
 *
 * `get_usage_today` is a security-definer RPC granted to `authenticated`; it
 * derives the user from the JWT and returns the server-side limits. There is
 * no user id, plan or limit in the request.
 *
 * Failure policy: any error resolves to `null`. The meter hides rather than
 * showing a stale or invented count; enforcement still happens at the gateway,
 * so a failed read can never raise a quota.
 */
import { getSupabaseClient } from '../auth/client';
import { parseUsageToday, type UsageToday } from './types';

export async function fetchUsageToday(): Promise<UsageToday | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  try {
    const { data, error } = await client.rpc('get_usage_today');
    if (error) return null;
    return parseUsageToday(data);
  } catch {
    return null;
  }
}
