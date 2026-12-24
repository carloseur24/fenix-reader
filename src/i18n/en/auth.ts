/**
 * English messages — `auth` surface.
 * Keys keep their `auth.` prefix; merged by `./index`.
 *
 * Sign-in is optional. The copy says plainly that reading, notes and
 * bookmarks stay on the device; the only thing an account adds in this phase
 * is the hosted account surface and the hosted Ask identity.
 */
export const auth = {
  'auth.signIn': 'Sign in',

  'auth.title': 'Sign in',

  'auth.askTitle': 'Sign in to ask',

  'auth.lede':
    'Reading, notes and bookmarks stay on this device. An account keeps your plan and account settings together.',

  'auth.askLede':
    'Hosted Ask needs an account. Your book, notes and place stay local.',

  'auth.google': 'Continue with Google',

  'auth.googleBusy': 'Opening Google…',

  'auth.or': 'or',

  'auth.emailLabel': 'Email address',

  'auth.emailPlaceholder': 'you@example.com',

  'auth.emailSubmit': 'Email me a sign-in link',

  'auth.emailBusy': 'Sending link…',

  'auth.emailSent': 'Check {email} for a sign-in link. Open it on this device to return here.',

  'auth.emailSentTitle': 'Link sent',

  'auth.useDifferentEmail': 'Use a different email',

  'auth.invalidEmail': 'Enter a valid email address.',

  'auth.error': 'Sign-in did not work. Try again.',

  'auth.rateLimited': 'Too many attempts. Wait a minute and try again.',

  'auth.emailUnavailable':
    'Email sign-in is not available on this build. Use Google.',

  'auth.googleUnavailable':
    'Google sign-in is not configured on this build. Use the email link.',

  'auth.notConfigured': 'Sign-in is not configured on this build.',

  'auth.privacy':
    'Your email is used only to sign you in and manage your plan. It is never sold or used for ads.',

  'auth.privacyLink': 'Privacy policy',

  'auth.returnNote': 'You will come back to the page you were on.',

  'auth.close': 'Close sign-in',

  'auth.loading': 'Checking your session…',

  'auth.account': 'Account',

  'auth.avatarLabel': 'Account menu for {email}',

  'auth.noEmail': 'Signed in',

  'auth.planBadge': '{plan} · {interval}',

  'auth.freePlan': 'Free',

  'auth.perMonth': 'Monthly',

  'auth.perYear': 'Annual',

  'auth.manageSubscription': 'Manage subscription',

  'auth.manageSoon': 'Soon',

  'auth.signOut': 'Sign out',

  'auth.signingOut': 'Signing out…',

  'auth.signOutFailed': 'Could not sign out. Try again.',

  'auth.deleteAccount': 'Request account deletion',

  'auth.deleteBusy': 'Requesting…',

  'auth.deleteConfirm':
    'Request deletion? Your books, notes and bookmarks stay on this device.',

  'auth.deleteRequested': 'Deletion requested. We will email you when it is done.',

  'auth.deleteFailed': 'Could not request deletion. Try again.',

  'auth.deleteCancel': 'Keep account',
} as const;
