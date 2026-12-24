/**
 * English messages — `billing` surface.
 * Keys keep their `billing.` prefix; merged by `./index`.
 *
 * Billing is manual/P2P: a person reviews every payment, there is no automatic
 * charge and no card form. Plan names and prices stay in the catalog; these
 * keys only describe the flow, the provider instructions and the legal copy.
 */
export const billing = {
  'billing.kicker': 'Plans & payment',

  'billing.title': 'Choose your plan',

  'billing.lede':
    'Pay by link or transfer, then send us the reference. A person reviews every payment before Pro opens.',

  'billing.close': 'Close billing',

  'billing.back': 'Back',

  'billing.loading': 'Checking your account…',

  'billing.freeTitle': 'Brasa',

  'billing.freeBody':
    'Read, take notes and keep your library. Reading and notes are always free.',

  'billing.freeForever': 'Free forever',

  'billing.currentPlan': 'Current plan',

  'billing.choosePlan': 'Choose {plan}',

  'billing.renewPlan': 'Renew {plan}',

  'billing.planLlamaBody':
    'Monthly Pro: a much larger daily AI allowance and the translation studio.',

  'billing.planFenixBody':
    'Annual Pro with two months free: the same Pro features for a full year.',

  'billing.perMonth': 'per month',

  'billing.perYear': 'per year',

  'billing.twoMonthsFree': 'Two months free',

  'billing.amount': 'Amount: {price}',

  'billing.usd': 'US dollars',

  'billing.signInTitle': 'Sign in before paying',

  'billing.signInBody':
    'Your plan follows your account, and support needs your email to match the payment. Reading, notes and bookmarks stay on this device.',

  'billing.signIn': 'Sign in to continue',

  'billing.signInLoading': 'Checking your session…',

  'billing.accountsUnavailable':
    'Accounts are not configured in this build. Contact support to arrange a plan.',

  'billing.methodsTitle': 'How would you like to pay?',

  'billing.methodHelp':
    'Choose a method to see the exact link or handle. If a method is not configured, support will send instructions.',

  'billing.method.tropipay': 'Tropipay',

  'billing.method.binance': 'Binance Pay',

  'billing.method.zinli': 'Zinli',

  'billing.method.paypal': 'PayPal',

  'billing.method.zelle': 'Zelle / US account',

  'billing.method.play': 'Google Play',

  'billing.methodSupportOnly': 'Support only',

  'billing.instructionsTitle': 'Pay with {method}',

  'billing.instructionsBody':
    'Send exactly {price}. Keep the confirmation number: you will enter it next.',

  'billing.openPaymentLink': 'Open {method}',

  'billing.sendTo': 'Send to',

  'billing.supportOnlyBody':
    'This method is not configured on this build. Contact support and we will send the current link or handle. Never send card data.',

  'billing.reference': 'Payment reference',

  'billing.referenceHint':
    'The transaction ID, confirmation number, or the last digits your payment app shows.',

  'billing.referencePlaceholder': 'e.g. TRX-123456 or 4821',

  'billing.note': 'Note for support (optional)',

  'billing.notePlaceholder': 'Anything that helps us match your payment.',

  'billing.ivePaid': 'I have paid',

  'billing.submit': 'Send for review',

  'billing.submitting': 'Sending…',

  'billing.requestTitle': 'Confirm your payment',

  'billing.requestBody':
    'Enter the reference from your payment. Support will match it to your account and approve access by hand.',

  'billing.requestSentTitle': 'Payment sent for review',

  'billing.requestSentBody':
    'We review manual payments by hand. Pro opens after approval; this can take a few hours. You can keep reading in the meantime.',

  'billing.requestPendingTitle': 'A review is already pending',

  'billing.requestPendingBody':
    'You already have a manual payment waiting. Send the receipt to support if you need an update.',

  'billing.requestFailed':
    'Could not send the payment request. Try again or contact support.',

  'billing.referenceRequired': 'Enter the payment reference.',

  'billing.referenceTooLong': 'Keep the reference under 200 characters.',

  'billing.noteTooLong': 'Keep the note under 1,000 characters.',

  'billing.notSignedIn': 'Sign in to send a payment request.',

  'billing.supportTitle': 'Need help?',

  'billing.supportBody':
    'Send the receipt and the email on your account. Never send card numbers, passwords or one-time codes.',

  'billing.supportTelegram': 'Telegram',

  'billing.supportWhatsApp': 'WhatsApp',

  'billing.supportEmail': 'Email support',

  'billing.supportUnavailable':
    'Support links are not configured in this build. Try again later.',

  'billing.legalTitle': 'Before you pay',

  'billing.legalReview':
    'Every manual payment is checked by a person. Approval is not automatic.',

  'billing.legalNoAutoRenew':
    'This is a one-time payment. It does not renew automatically.',

  'billing.legalRefund':
    'Refunds and taxes are handled through support before or after payment.',

  'billing.legalNoCard':
    'fenixReader never asks for card data. Pay inside the app or link you choose.',

  'billing.legalPrice':
    'Prices are in US dollars. Support confirms any applicable tax before access opens.',

  'billing.legalPrivacy': 'Privacy policy',
  'billing.legalTerms': 'Terms of use',

  'billing.playTitle': 'Google Play Billing',

  'billing.playBody':
    'Google Play handles the payment, receipt and refunds. fenixReader verifies the purchase on the server before opening Pro.',

  'billing.playContinue': 'Continue with Google Play',

  'billing.playBusy': 'Opening Google Play…',

  'billing.playUnavailable':
    'Google Play billing is not available in this build. Contact support.',

  'billing.playCancelled':
    'The Google Play purchase was cancelled. Nothing was charged.',

  'billing.playPendingTitle': 'Google Play purchase received',

  'billing.playPendingBody':
    'The purchase is waiting for server verification. Keep your Google Play receipt; support can help if Pro does not open.',

  'billing.playVerifiedTitle': 'Google Play purchase verified',

  'billing.playVerifiedBody':
    'Pro is now active on your account. You can close this sheet.',

  'billing.playVerifyFailed':
    'The purchase could not be verified yet. Keep your Google Play receipt and contact support.',

  'billing.playNotConfigured':
    'Google Play verification is not configured yet. Keep your Google Play receipt and contact support.',

  'billing.playNoProduct':
    'This plan has no Google Play product configured.',

  'billing.manageTitle': 'Manage subscription',

  'billing.manageLede': 'Your plan, renewal date and payment channel.',

  'billing.managePlan': 'Plan',

  'billing.manageStatus': 'Status',

  'billing.manageChannel': 'Payment channel',

  'billing.manageAccessUntil': 'Access through {date}',

  'billing.manageNoRenewal': 'Manual payment · no automatic renewal',

  'billing.manageRenews': 'Renews {date}',

  'billing.manageEnds': 'Ends {date}',

  'billing.managePlay': 'Paid with Google Play',

  'billing.manageManual': 'Paid manually',

  'billing.manageFree': 'Free plan',

  'billing.manageStatusFree': 'Free',

  'billing.manageStatusActive': 'Active',

  'billing.manageStatusPastDue': 'Past due',

  'billing.manageStatusEnded': 'Ended',

  'billing.manageRenewTitle': 'Renew with a manual payment',

  'billing.manageRenewBody':
    'Choose a method, pay the exact amount, then send us the reference. Access is extended after approval.',

  'billing.manageRenew': 'Renew {plan}',

  'billing.managePlayTitle': 'Manage in Google Play',

  'billing.managePlayBody':
    'Google Play owns the payment method, renewal and refunds for this plan.',

  'billing.managePlayOpen': 'Open Google Play subscriptions',

  'billing.manageRequestsTitle': 'Recent payment requests',

  'billing.manageNoRequests': 'No manual payment requests yet.',

  'billing.requestStatus.pending': 'Pending review',

  'billing.requestStatus.approved': 'Approved',

  'billing.requestStatus.rejected': 'Not approved',

  'billing.requestRequestedOn': 'Sent {date}',

  'billing.requestPlan': '{plan} · {method}',

  'billing.manageSupport':
    'Questions about a charge, refund or tax? Contact support.',

  'billing.copyValue': 'Copy',

  'billing.copied': 'Copied',

  'billing.step.openLink': 'Open the payment link and send the exact amount.',

  'billing.step.sendHandle': 'Send the exact amount to this handle.',

  'billing.step.sendAmount': 'Send the exact amount shown above.',

  'billing.step.keepReference':
    'Keep the transaction ID or confirmation number.',

  'billing.step.submitForm':
    'Come back here and send the reference for review.',

  'billing.step.waitReview':
    'Support checks the payment and opens Pro after approval.',

  'billing.step.contactSupport':
    'Contact support before paying so we can send the current link or handle.',

  'billing.step.sendReceipt':
    'Send the receipt and your account email to support.',

  'billing.step.playCheckout': 'Continue in the Google Play purchase sheet.',

  'billing.step.playVerify':
    'fenixReader verifies the purchase on the server.',

  'billing.step.waitVerify':
    'Wait for verification. Do not pay again while it is pending.',
} as const;
