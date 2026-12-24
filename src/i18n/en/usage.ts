/**
 * English messages — `usage` surface.
 * Keys keep their `usage.` prefix; merged by `./index`.
 *
 * The quota is daily and resets at 00:00 UTC. Plan names (Llama, Fénix) are
 * proper nouns from `src/lib/plans/catalog.ts` and are passed in, not
 * translated. `{remaining}` and `{hours}` are numbers; `{plan}` is a name.
 */
export const usage = {
  'usage.loading': 'Checking today’s AI allowance…',

  'usage.freeMeter': 'Free plan · {remaining} left today',

  'usage.proMeter': '{plan} plan · {remaining} left today',

  'usage.unlimited': '{plan} plan · no daily cap',

  'usage.resetsInHours': 'Resets in {hours}h',

  'usage.resetsSoon': 'Resets in under an hour',

  'usage.unavailable': 'AI is not included in this plan',

  'usage.proCta': 'Upgrade to Pro',

  'usage.proCtaHint': 'More AI every day',

  'usage.quotaExhausted': 'Free plan · 0 left today',

  'usage.quotaExhaustedHours': 'Free plan · 0 left today. Resets in {hours}h.',

  'usage.quotaExhaustedSoon':
    'Free plan · 0 left today. Resets in under an hour.',

  'usage.proQuotaExhausted': '{plan} plan · 0 left today',

  'usage.proQuotaExhaustedHours':
    '{plan} plan · 0 left today. Resets in {hours}h.',

  'usage.proQuotaExhaustedSoon':
    '{plan} plan · 0 left today. Resets in under an hour.',
} as const;
