/**
 * English messages — `plans` surface.
 * Keys keep their `plans.` prefix; merged by `./index`.
 *
 * Plan names and prices are proper nouns owned by `src/lib/plans/catalog.ts`
 * and are never translated here. These keys cover the account badge, the
 * renewal/period line, the entitlement states and the gating/graceful-state
 * copy shared by Ask, the selection card and the translation studio.
 */
export const plans = {
  'plans.badge': '{plan} · {interval}',

  'plans.loading': 'Checking your plan…',

  'plans.free': 'Free',

  'plans.perMonth': 'Monthly',

  'plans.perYear': 'Annual',

  'plans.renewsOn': 'Renews {date}',

  'plans.endsOn': 'Access ends {date}',

  'plans.cancelsAtPeriodEnd': 'Cancels at the end of the period.',

  'plans.pastDue': 'Payment past due. Update billing to keep Pro.',

  'plans.ended': 'This subscription has ended.',

  'plans.manage': 'Manage subscription',

  'plans.soon': 'Soon',

  'plans.billingSoon': 'Billing opens soon',

  'plans.billingSoonBody':
    'Pro checkout is not open yet. The free sample stays available.',

  'plans.billingSoonHint': 'Pro checkout opens soon.',

  'plans.upgradeSoon': 'Upgrade · Soon',

  'plans.signInKeepsGoal':
    'Your question is saved and will be here after sign-in.',

  'plans.pastDueAskNotice':
    'Your payment is past due, so Ask is on the free daily allowance. Reading and notes are untouched.',

  'plans.endedAskNotice':
    'Your subscription has ended, so Ask is on the free daily allowance. Reading and notes are untouched.',

  'plans.samplePerDay': 'One free sample chapter per day.',

  'plans.translateSignIn':
    'Close this studio and sign in from the header to use the free hosted sample.',

  'plans.dailyLimitReached':
    'Today’s chapter allowance is used up. It resets at the time shown above.',

  'plans.proStudio': 'Your plan includes the full studio and the translated book.',

  'plans.stylePro': 'Voice preview and glossary are part of Pro.',
} as const;
