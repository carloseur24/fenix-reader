/**
 * Netlify Function: Google Play Billing server verification stub.
 *
 *   POST /api/play-billing
 *   { action: "verify" | "ack" | "rtdn", purchaseToken?, productId?, packageName? }
 *
 * This is the only path that may turn a Play `purchaseToken` into a Supabase
 * entitlement. It is deliberately a typed stub: no client response can grant
 * Pro, and the function returns `not_configured` until the operator supplies a
 * Play service account, package name and the server-side flag. The client must
 * keep showing "verification pending" and the Google Play receipt path.
 *
 * Server-only environment (never `PUBLIC_*`):
 *   PLAY_BILLING_ENABLED=true       explicit server gate; default false
 *   PLAY_PACKAGE_NAME=...           Android application id
 *   PLAY_SERVICE_ACCOUNT_JSON=...   Android Publisher service account JSON
 *   PLAY_RTDN_TOPIC=...             Pub/Sub topic for real-time notifications
 *   PLAY_RTDN_AUDIENCE=...          expected push audience (when configured)
 *   PLAY_ALLOWED_ORIGINS=...        optional comma-separated extra origins
 *
 * The real implementation must:
 *   1. Verify the purchase with Android Publisher
 *      (`purchases.subscriptionsv2.get`) using the service account.
 *   2. Bind the purchase to the authenticated Supabase user, never to a
 *      client-supplied email or user id.
 *   3. Acknowledge the purchase server-side and process RTDN for renewals,
 *      cancellations, refunds and revocations.
 *   4. Upsert `subscriptions` with provider `play` only after verification.
 * Nothing in this stub does any of those writes.
 */

const MAX_BODY_BYTES = 16 * 1024;
const MAX_TOKEN_LENGTH = 8_192;
const MAX_ID_LENGTH = 200;

type PlayAction = 'verify' | 'ack' | 'rtdn';

type ErrorCode =
  | 'method_not_allowed'
  | 'forbidden_origin'
  | 'unsupported_media_type'
  | 'payload_too_large'
  | 'invalid_json'
  | 'invalid_request'
  | 'disabled'
  | 'not_configured'
  | 'not_implemented'
  | 'internal';

interface PlayConfig {
  readonly enabled: boolean;
  readonly packageName: string | null;
  readonly serviceAccount: string | null;
  readonly rtdnTopic: string | null;
  readonly rtdnAudience: string | null;
  readonly allowedOrigins: readonly string[];
}

interface ErrorPayload {
  readonly verified: false;
  readonly granted: false;
  readonly code: ErrorCode;
  readonly message: string;
  readonly action: PlayAction | null;
  readonly missing?: readonly string[];
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function readConfig(): PlayConfig {
  return {
    enabled: clean(process.env.PLAY_BILLING_ENABLED).toLowerCase() === 'true',
    packageName: clean(process.env.PLAY_PACKAGE_NAME) || null,
    serviceAccount: clean(process.env.PLAY_SERVICE_ACCOUNT_JSON) || null,
    rtdnTopic: clean(process.env.PLAY_RTDN_TOPIC) || null,
    rtdnAudience: clean(process.env.PLAY_RTDN_AUDIENCE) || null,
    allowedOrigins: clean(process.env.PLAY_ALLOWED_ORIGINS)
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
}

function json(status: number, payload: ErrorPayload): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

function fail(
  status: number,
  code: ErrorCode,
  message: string,
  action: PlayAction | null = null,
  missing?: readonly string[],
): Response {
  return json(status, {
    verified: false,
    granted: false,
    code,
    message,
    action,
    ...(missing && missing.length > 0 ? { missing } : {}),
  });
}

function sameOrigin(request: Request, config: PlayConfig): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // Same-origin fetch may omit it; no cross-origin claim.

  let self: string;
  try {
    self = new URL(request.url).origin;
  } catch {
    return false;
  }

  return origin === self || config.allowedOrigins.includes(origin);
}

function isAction(value: unknown): value is PlayAction {
  return value === 'verify' || value === 'ack' || value === 'rtdn';
}

function missingConfiguration(config: PlayConfig): string[] {
  const missing: string[] = [];
  if (!config.packageName) missing.push('PLAY_PACKAGE_NAME');
  if (!config.serviceAccount) missing.push('PLAY_SERVICE_ACCOUNT_JSON');
  return missing;
}

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return fail(
      405,
      'method_not_allowed',
      'Use POST for Play Billing verification.',
    );
  }

  const config = readConfig();

  if (!sameOrigin(request, config)) {
    return fail(403, 'forbidden_origin', 'Origin is not allowed.');
  }

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return fail(
      415,
      'unsupported_media_type',
      'Content-Type must be application/json.',
    );
  }

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return fail(413, 'payload_too_large', 'Request body is too large.');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, 'invalid_json', 'Request body is not valid JSON.');
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return fail(400, 'invalid_request', 'Expected a JSON object.');
  }

  const record = body as Record<string, unknown>;
  const action = record.action;
  if (!isAction(action)) {
    return fail(
      400,
      'invalid_request',
      'action must be verify, ack or rtdn.',
    );
  }

  if (!config.enabled) {
    return fail(
      503,
      'disabled',
      'Play Billing is disabled on this deployment.',
      action,
    );
  }

  const missing = missingConfiguration(config);
  if (missing.length > 0) {
    return fail(
      503,
      'not_configured',
      'Play Billing server verification is not configured yet.',
      action,
      missing,
    );
  }

  if (action === 'verify' || action === 'ack') {
    const purchaseToken = clean(record.purchaseToken);
    const productId = clean(record.productId);

    if (
      !purchaseToken ||
      purchaseToken.length > MAX_TOKEN_LENGTH ||
      !productId ||
      productId.length > MAX_ID_LENGTH
    ) {
      return fail(
        400,
        'invalid_request',
        'purchaseToken and productId are required.',
        action,
      );
    }

    // Service account and package exist, but the Android Publisher call and the
    // Supabase entitlement write are not implemented in this phase. Returning a
    // typed 501 is safer than pretending to verify: the client keeps the
    // receipt and support path, and no plan is granted.
    console.info(
      JSON.stringify({
        event: 'play_billing_stub',
        action,
        outcome: 'not_implemented',
      }),
    );

    return fail(
      501,
      'not_implemented',
      'Play Billing verification is not implemented in this build.',
      action,
      ['verification_handler'],
    );
  }

  // RTDN is a Pub/Sub push. Never trust it as a grant: the real handler must
  // verify the push audience, fetch the new subscription state and only then
  // update access. This stub always denies.
  console.info(
    JSON.stringify({
      event: 'play_billing_stub',
      action: 'rtdn',
      outcome: 'not_implemented',
    }),
  );

  return fail(
    501,
    'not_implemented',
    'Play Billing RTDN handling is not implemented in this build.',
    'rtdn',
    ['rtdn_handler'],
  );
}

export const config = {
  path: '/api/play-billing',
};
