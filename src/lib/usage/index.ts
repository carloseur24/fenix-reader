/**
 * Public usage surface.
 *
 * Components import the hook and the meter shapes from `src/lib/usage`; the
 * gateway imports the pure parser from `./types` directly. Keeping React out of
 * `types.ts`/`events.ts` lets the Netlify function share the validation without
 * bundling a UI runtime.
 */
export { fetchUsageToday } from './client';
export {
  emitUsage,
  onUsageChanged,
  onUsageRefresh,
  requestUsageRefresh,
  USAGE_CHANGED_EVENT,
  USAGE_REFRESH_EVENT,
} from './events';
export { useUsage, type UsageView } from './use-usage';
export {
  isQuotaKind,
  parseQuotaHeaders,
  parseQuotaSnapshot,
  parseUsageToday,
  resetCountdown,
  type QuotaKind,
  type QuotaSnapshot,
  type ResetCountdown,
  type UsageCounts,
  type UsageLimits,
  type UsageToday,
} from './types';
