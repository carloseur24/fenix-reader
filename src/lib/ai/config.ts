/**
 * AI runtime configuration: which chat mode this build runs and the defaults
 * each mode needs.
 *
 * This module reads only `PUBLIC_*` variables. Server variables
 * (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, budget limits) belong to the
 * hosted gateway; reading them here would inline them into the browser bundle.
 * The production build independently fails if the configured `AI_API_KEY`
 * value appears anywhere in `dist/` (see the build-hygiene hook in
 * `astro.config.mjs`), so a leak fails the deploy instead of shipping.
 *
 * Import-safe in a plain Node test and in the Astro static build: no `window`,
 * no fetch, no storage at module scope. `readAiConfig` is pure so the env
 * matrix can be tested without touching the build.
 */
import {
  DEFAULT_PROVIDER_ID,
  isSafeModelId,
  resolveProviderId,
  stripBaseUrlQuery,
  type ProviderId,
} from '../byok/providers';

export type AiMode = 'byok' | 'hosted';

/** The one same-origin path the hosted client will call (Phase 2). */
export const AI_GATEWAY_PATH = '/api/ai' as const;

export interface AiByokDefaults {
  /** A known registry id; unset or unknown values keep the registry default. */
  readonly provider: ProviderId;
  /** `''` when unset; a safe model id otherwise. */
  readonly model: string;
  /** Normalised absolute URL; `''` when unset. Never carries query/fragment. */
  readonly baseUrl: string;
}

export interface AiConfig {
  readonly mode: AiMode;
  /**
   * Neutral `'AI'` when hosted and no label is configured. Never a vendor name
   * this build cannot verify.
   */
  readonly hostedProviderLabel: string;
  /**
   * `''` when hosted and no model is configured. The UI must show a neutral
   * "chosen by the server" line rather than invent a model name.
   */
  readonly hostedModel: string;
  readonly byokDefaults: AiByokDefaults;
  readonly gatewayPath: typeof AI_GATEWAY_PATH;
}

/**
 * The public env contract. Keep this list closed: a variable that is not here
 * must not reach `import.meta.env`.
 */
export interface AiPublicEnv {
  PUBLIC_AI_MODE?: string;
  PUBLIC_AI_PROVIDER_LABEL?: string;
  PUBLIC_AI_MODEL?: string;
  PUBLIC_BYOK_PROVIDER?: string;
  PUBLIC_BYOK_MODEL?: string;
  PUBLIC_BYOK_BASE_URL?: string;
}

function text(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** `hosted` only on an explicit value; missing, empty or unknown is `byok`. */
export function resolveAiMode(value: unknown): AiMode {
  return typeof value === 'string' && value.trim().toLowerCase() === 'hosted'
    ? 'hosted'
    : 'byok';
}

/**
 * Pure config builder. Phase 5 passes plain objects here to cover the matrix;
 * production calls `getAiConfig()`.
 */
export function readAiConfig(env: AiPublicEnv | undefined): AiConfig {
  const envProvider = resolveProviderId(env?.PUBLIC_BYOK_PROVIDER);
  const rawModel = text(env?.PUBLIC_BYOK_MODEL);
  const rawBaseUrl = text(env?.PUBLIC_BYOK_BASE_URL);

  return Object.freeze({
    mode: resolveAiMode(env?.PUBLIC_AI_MODE),
    hostedProviderLabel: text(env?.PUBLIC_AI_PROVIDER_LABEL) || 'AI',
    hostedModel: text(env?.PUBLIC_AI_MODEL),
    byokDefaults: Object.freeze({
      provider: envProvider ?? DEFAULT_PROVIDER_ID,
      // An unsafe id would be rejected at request time; dropping it here keeps
      // the prefill from looking valid when it can never be sent.
      model: rawModel && isSafeModelId(rawModel) ? rawModel : '',
      // Drop query strings, fragments and userinfo: a pasted `?key=…` is a
      // secret and must never reach prefs or a model cache row.
      baseUrl: rawBaseUrl ? stripBaseUrlQuery(rawBaseUrl) : '',
    }),
    gatewayPath: AI_GATEWAY_PATH,
  });
}

/**
 * Read the six public variables from the build. Vite statically replaces
 * `import.meta.env`; a plain Node import has no `env`, which reads as empty.
 */
export function getAiConfig(): AiConfig {
  // The double assertion keeps a plain Node import (no `env`) and Vite's
  // statically replaced object on the same path without pretending the full
  // `ImportMetaEnv` surface is ours.
  const env = import.meta.env as unknown as AiPublicEnv | undefined;
  return readAiConfig(env);
}
