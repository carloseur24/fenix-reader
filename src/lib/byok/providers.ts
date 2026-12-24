/**
 * BYOK provider registry — the single typed table every request goes through.
 *
 * Ported from `convergencyai/api/credentials_service.py`:
 *   - `PROVIDER_ENV_CONFIG` and `PROVIDER_MODALITIES` (provider ids + modalities)
 *   - the model-discovery `url_map` and `models_endpoint()` helper
 *
 * The discovery URLs below are the ones in that file, kept verbatim where the
 * provider still uses them:
 *   deepseek   https://api.deepseek.com/models
 *   openrouter https://openrouter.ai/api/v1/models
 *   openai     https://api.openai.com/v1/models
 *
 * Deliberate differences from the Python table, because this runs in a page:
 *   - only providers that speak a browser-reachable chat API are shipped;
 *   - `google` uses the v1beta surface, which is where
 *     `streamGenerateContent?alt=sse` lives (the Python discovery call used v1);
 *   - `ollama` talks to its OpenAI-compatible `/v1/chat/completions` so the
 *     request shape stays the same as every other local server.
 *
 * Import-safe on the server: no browser API, no fetch at module scope.
 */
import type { MessageKey } from '../../i18n';

export type ProviderId =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'deepseek'
  | 'openrouter'
  | 'ollama'
  | 'custom';

/** How the API key travels on the wire. */
export type AuthStyle = 'bearer' | 'x-api-key' | 'gemini';

/** Which SSE dialect the reply streams in. */
export type StreamFormat = 'openai' | 'anthropic' | 'gemini';

/** Which JSON shape the model-discovery endpoint returns. */
export type ModelsFormat = 'openai' | 'gemini' | 'ollama';

/** The subset of the Python `PROVIDER_MODALITIES` values this app can use. */
export type Modality = 'language' | 'embedding' | 'speech_to_text' | 'text_to_speech';

export interface ProviderDef {
  id: ProviderId;
  /** Proper noun; keep untranslated. */
  label: string;
  /** Overrides `label` when the name carries a descriptive part. */
  labelKey?: MessageKey;
  /** Empty for `custom`: the reader supplies it in Settings. */
  baseUrl: string;
  /**
   * Path appended to `baseUrl`. `{model}` is replaced with the URL-encoded
   * model id (Gemini puts the model in the path, not the body).
   */
  chatPath: string;
  modelsPath: string;
  authStyle: AuthStyle;
  streamFormat: StreamFormat;
  modelsFormat: ModelsFormat;
  modalities: readonly Modality[];
  /** Offline fallback when discovery 404s, CORS-fails or returns junk. */
  staticModels: readonly string[];
  /** Where a reader checks the current model names and limits. */
  docsUrl: string;
  /** Pre-selected when the provider is chosen for the first time. */
  defaultModel: string;
  /** Local servers accept an empty key; the UI then skips the key field. */
  keyOptional: boolean;
  /** Headers every request to this provider needs beyond the auth header. */
  headers?: Readonly<Record<string, string>>;
  /** Placeholder for the key input, e.g. `sk-…`. */
  keyHint?: string;
  /** Localised key hint when it is a word rather than a literal example. */
  keyHintKey?: MessageKey;
  /** One setup sentence shown under the provider selector. */
  noteKey?: MessageKey;
}

/**
 * Order is the order of the Settings selector. `custom` stays last on purpose:
 * it is the escape hatch for a server nobody listed.
 */
export const PROVIDERS: readonly ProviderDef[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    chatPath: '/chat/completions',
    modelsPath: '/models',
    authStyle: 'bearer',
    streamFormat: 'openai',
    modelsFormat: 'openai',
    modalities: ['language', 'embedding', 'speech_to_text', 'text_to_speech'],
    staticModels: [
      'gpt-4.1',
      'gpt-4.1-mini',
      'gpt-4o',
      'gpt-4o-mini',
      'o3-mini',
      'o4-mini',
    ],
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
    defaultModel: 'gpt-4.1-mini',
    keyOptional: false,
    keyHint: 'sk-…',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    chatPath: '/messages',
    // The Python table used STATIC_MODELS for Anthropic. /v1/models exists
    // now; discovery is attempted first and this list is the fallback.
    modelsPath: '/models',
    authStyle: 'x-api-key',
    streamFormat: 'anthropic',
    modelsFormat: 'openai',
    modalities: ['language'],
    staticModels: [
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-3-7-sonnet-20250219',
      'claude-3-5-sonnet-20241022',
      'claude-3-5-haiku-20241022',
    ],
    docsUrl: 'https://docs.anthropic.com/en/api/messages',
    defaultModel: 'claude-sonnet-4-20250514',
    keyOptional: false,
    keyHint: 'sk-ant-…',
    headers: {
      // Required by the Messages API.
      'anthropic-version': '2023-06-01',
      // Required for a browser-origin request; Anthropic's own CORS gate.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    noteKey: 'settings.providerNoteAnthropic',
  },
  {
    id: 'google',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    chatPath: '/models/{model}:streamGenerateContent?alt=sse',
    modelsPath: '/models',
    authStyle: 'gemini',
    streamFormat: 'gemini',
    modelsFormat: 'gemini',
    modalities: ['language', 'embedding', 'speech_to_text', 'text_to_speech'],
    staticModels: [
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
      'gemini-1.5-pro',
      'gemini-1.5-flash',
    ],
    docsUrl: 'https://ai.google.dev/gemini-api/docs',
    defaultModel: 'gemini-2.5-flash',
    keyOptional: false,
    keyHint: 'AIza…',
    noteKey: 'settings.providerNoteGoogle',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    chatPath: '/chat/completions',
    modelsPath: '/models',
    authStyle: 'bearer',
    streamFormat: 'openai',
    modelsFormat: 'openai',
    modalities: ['language'],
    staticModels: ['deepseek-chat', 'deepseek-reasoner'],
    docsUrl: 'https://api-docs.deepseek.com/',
    defaultModel: 'deepseek-chat',
    keyOptional: false,
    keyHint: 'sk-…',
    noteKey: 'settings.providerNoteDeepseek',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    chatPath: '/chat/completions',
    modelsPath: '/models',
    authStyle: 'bearer',
    streamFormat: 'openai',
    modelsFormat: 'openai',
    modalities: ['language', 'embedding'],
    staticModels: [
      'openai/gpt-4o-mini',
      'anthropic/claude-3.5-sonnet',
      'google/gemini-2.0-flash-001',
      'deepseek/deepseek-chat',
    ],
    docsUrl: 'https://openrouter.ai/docs',
    defaultModel: 'openai/gpt-4o-mini',
    keyOptional: false,
    keyHint: 'sk-or-…',
    noteKey: 'settings.providerNoteOpenrouter',
  },
  {
    id: 'ollama',
    label: 'Ollama',
    labelKey: 'settings.providerOllamaLabel',
    baseUrl: 'http://localhost:11434',
    chatPath: '/v1/chat/completions',
    modelsPath: '/api/tags',
    authStyle: 'bearer',
    streamFormat: 'openai',
    modelsFormat: 'ollama',
    modalities: ['language', 'embedding'],
    staticModels: ['llama3.2', 'qwen2.5', 'mistral', 'phi4'],
    docsUrl: 'https://github.com/ollama/ollama/blob/main/docs/api.md',
    defaultModel: 'llama3.2',
    keyOptional: true,
    noteKey: 'settings.providerNoteOllama',
  },
  {
    id: 'custom',
    label: 'Custom',
    labelKey: 'settings.providerCustomLabel',
    baseUrl: '',
    chatPath: '/chat/completions',
    modelsPath: '/models',
    authStyle: 'bearer',
    streamFormat: 'openai',
    modelsFormat: 'openai',
    modalities: ['language', 'embedding', 'speech_to_text', 'text_to_speech'],
    staticModels: [],
    docsUrl: 'https://platform.openai.com/docs/api-reference/chat',
    defaultModel: '',
    keyOptional: true,
    keyHintKey: 'settings.optionalApiKey',
    noteKey: 'settings.providerNoteCustom',
  },
];

const BY_ID = new Map<string, ProviderDef>(PROVIDERS.map((provider) => [provider.id, provider]));

export const DEFAULT_PROVIDER_ID: ProviderId = 'openai';

/** Look up a provider without throwing; unknown ids fall back to `undefined`. */
export function getProvider(id: string): ProviderDef | undefined {
  return BY_ID.get(id);
}

/**
 * Look up a provider or fail with a sentence the UI can render. The id comes
 * from IndexedDB (a past build could have stored one this build dropped).
 */
export function requireProvider(id: string): ProviderDef {
  const provider = BY_ID.get(id);
  if (!provider) {
    throw new Error(
      `Unknown provider "${id}". Open Settings and choose a provider again.`,
    );
  }
  return provider;
}

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && BY_ID.has(value);
}

/**
 * Normalise a provider id coming from untrusted storage or the public build
 * env. Unknown, empty and non-string values are `null`; callers keep their own
 * default instead of silently guessing a provider.
 */
export function resolveProviderId(value: unknown): ProviderId | null {
  if (typeof value !== 'string') return null;
  const id = value.trim().toLowerCase();
  return isProviderId(id) ? id : null;
}

/**
 * Trim slashes and reject a bare path. `localhost:11434` (no scheme) is a
 * common paste, so http is assumed for loopback and https for everything else.
 */
export function normalizeBaseUrl(raw: string): string {
  let value = raw.trim();
  if (!value) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    value = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(value)
      ? `http://${value}`
      : `https://${value}`;
  }
  return value.replace(/\/+$/, '');
}

/**
 * Remove a query string and fragment before a base URL is persisted or shown.
 *
 * A pasted `?key=…` is plaintext on disk and in the UI; it must never reach
 * `settings['byok:prefs']`. Providers that need a query (Gemini's `?alt=sse`)
 * add it in `chatPath`, not in the base.
 */
export function stripBaseUrlQuery(raw: string): string {
  const value = normalizeBaseUrl(raw);
  if (!value) return '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // A malformed legacy row (bad port, stray characters) cannot be
    // normalised, so its query/fragment cannot be located reliably. Drop it:
    // a pasted `?key=…` must never be persisted just because the URL parser
    // refused the host part.
    return '';
  }
  // Credentials in the authority are secrets and are never a valid endpoint.
  // Blank the whole override instead of trying to scrub the userinfo, so a
  // legacy `https://user:sk-…@host` row cannot survive a save/load cycle.
  if (url.username || url.password) return '';
  if (!url.search && !url.hash) return value;
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

/**
 * `custom` and `ollama` exist to point somewhere other than a fixed vendor
 * endpoint. Every other provider needs an explicit host confirmation first.
 */
export function supportsEndpointOverride(provider: ProviderDef): boolean {
  return provider.id === 'custom' || provider.id === 'ollama';
}

export interface EndpointOptions {
  /** Host the reader explicitly confirmed, if any. */
  confirmedHost?: string | null;
  /** Override secure-context detection for tests and non-browser callers. */
  securePage?: boolean;
}

export interface BaseUrlValidation {
  ok: boolean;
  /** Normalized URL with trailing slashes removed; `''` when unparseable. */
  baseUrl: string;
  /** ASCII/punycode `URL.host`; `null` when unparseable. */
  host: string | null;
  /** The provider's built-in host, when it has one. */
  defaultHost: string | null;
  /** The host differs from the provider default and has not been confirmed. */
  needsConfirmation: boolean;
  error?: string;
}

const ASCII_CONTROLS = /[\u0000-\u001F\u007F]/;

function pageIsSecure(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    (globalThis as { isSecureContext?: boolean }).isSecureContext === true
  );
}

/** The authority the reader typed, before the URL parser punycodes it. */
function rawHostname(value: string): string | null {
  const scheme = value.indexOf('://');
  if (scheme === -1) return null;
  let authority = value.slice(scheme + 3);
  const end = authority.search(/[/?#]/);
  if (end !== -1) authority = authority.slice(0, end);
  const at = authority.lastIndexOf('@');
  if (at !== -1) authority = authority.slice(at + 1);
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    return close === -1 ? authority : authority.slice(0, close + 1);
  }
  const colon = authority.indexOf(':');
  return colon === -1 ? authority : authority.slice(0, colon);
}

export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    host === '::ffff:127.0.0.1'
  );
}

function failed(
  error: string,
  baseUrl = '',
  host: string | null = null,
  defaultHost: string | null = null,
  needsConfirmation = false,
): BaseUrlValidation {
  return { ok: false, baseUrl, host, defaultHost, needsConfirmation, error };
}

/**
 * Validate a reader-supplied base URL before a key is allowed near it.
 *
 * Rejects userinfo, ASCII control characters, non-ASCII hostnames, and plain
 * `http:` for a non-loopback host on a secure page. A built-in provider may
 * only leave its fixed host after the reader confirms the effective host.
 */
export function validateBaseUrl(
  provider: ProviderDef,
  raw: string,
  options: EndpointOptions = {},
): BaseUrlValidation {
  if (ASCII_CONTROLS.test(raw)) {
    return failed('The base URL contains control characters. Paste a clean URL.');
  }

  const base = normalizeBaseUrl(raw) || provider.baseUrl;
  if (!base) {
    return failed(`Add the base URL for ${provider.label} in Settings first.`);
  }
  if (!/^https?:\/\//i.test(base)) {
    return failed(`The base URL for ${provider.label} must start with http:// or https://.`);
  }

  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return failed(`The base URL for ${provider.label} is not a valid URL.`);
  }

  if (!url.hostname) {
    return failed(`The base URL for ${provider.label} is not a valid URL.`);
  }
  // Reject before echoing `base`: a pasted `?key=…` must not be repeated in
  // the error message, the prefs row, or a model cache entry.
  if (url.search || url.hash) {
    return failed(
      'The base URL must not include a query string or fragment. Use only the scheme, host and path.',
    );
  }
  if (url.username || url.password) {
    return failed(
      'The base URL must not contain a username or password. Use only the host and path.',
      base,
      url.host,
    );
  }

  const typedHost = rawHostname(base);
  if ((typedHost && /[^\u0000-\u007F]/.test(typedHost)) || /[^\u0000-\u007F]/.test(url.hostname)) {
    return failed(
      'The base URL host must use ASCII (punycode), not Unicode lookalike characters.',
      base,
      url.host,
    );
  }

  if (url.protocol === 'http:' && (options.securePage ?? pageIsSecure()) && !isLoopbackHostname(url.hostname)) {
    return failed(
      'This page is secure, so the base URL must use https:// (except localhost).',
      base,
      url.host,
    );
  }

  let defaultHost: string | null = null;
  if (provider.baseUrl) {
    try {
      defaultHost = new URL(provider.baseUrl).host;
    } catch {
      defaultHost = null;
    }
  }

  const needsConfirmation = Boolean(
    defaultHost && url.host !== defaultHost && !supportsEndpointOverride(provider),
  );
  if (needsConfirmation && options.confirmedHost !== url.host) {
    return {
      ok: false,
      baseUrl: base,
      host: url.host,
      defaultHost,
      needsConfirmation: true,
      error: `Confirm the endpoint host ${url.host} before sending keys to it.`,
    };
  }

  return { ok: true, baseUrl: base, host: url.host, defaultHost, needsConfirmation: false };
}

function baseFor(provider: ProviderDef, override: string | undefined, options: EndpointOptions): string {
  const check = validateBaseUrl(provider, override ?? '', options);
  if (!check.ok) throw new Error(check.error ?? `The ${provider.label} base URL is not valid.`);
  return check.baseUrl;
}

/** Keep slashes inside a model id (`tunedModels/x`) but encode the segments. */
function encodeModel(model: string): string {
  return model
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

/**
 * Join a base URL and a path with `new URL` so `..` segments are normalised by
 * the parser (and can then be rejected by `assertUrlWithinBase`).
 */
export function joinUrl(base: string, path: string): string {
  const url = new URL(base);
  const right = path.startsWith('/') ? path : `/${path}`;
  const query = right.indexOf('?');
  const pathname = query === -1 ? right : right.slice(0, query);
  const search = query === -1 ? '' : right.slice(query);
  const prefix = url.pathname.replace(/\/+$/, '');
  url.pathname = `${prefix}${pathname}`;
  url.search = search;
  url.hash = '';
  return url.toString();
}

function assertUrlWithinBase(provider: ProviderDef, base: string, final: URL): void {
  const baseUrl = new URL(base);
  if (final.origin !== baseUrl.origin) {
    throw new Error(`The ${provider.label} URL escaped its base origin.`);
  }
  const prefix = baseUrl.pathname.replace(/\/+$/, '');
  if (prefix && final.pathname !== prefix && !final.pathname.startsWith(`${prefix}/`)) {
    throw new Error(`The ${provider.label} URL escaped its base path.`);
  }
}

function checkedUrl(provider: ProviderDef, base: string, path: string): string {
  const final = new URL(joinUrl(base, path));
  assertUrlWithinBase(provider, base, final);
  return final.toString();
}

/** The absolute chat URL for one request. */
export function chatUrl(
  provider: ProviderDef,
  model: string,
  baseUrlOverride?: string,
  options: EndpointOptions = {},
): string {
  const base = baseFor(provider, baseUrlOverride, options);
  const trimmedModel = model.trim();
  if (!trimmedModel) {
    throw new Error(`Choose a model for ${provider.label} in Settings first.`);
  }
  // A manually typed id must meet the same rules as a discovered one. Without
  // this, `../../v1beta/files` is normalised by `new URL` into a same-origin
  // path under the provider's own base and passes `assertUrlWithinBase`.
  if (!isSafeModelId(trimmedModel)) {
    throw new Error(
      `The ${provider.label} model id would have escaped its base path. Choose a model from the list or paste a plain id.`,
    );
  }
  return checkedUrl(provider, base, provider.chatPath.replace('{model}', encodeModel(trimmedModel)));
}

/** The absolute model-discovery URL. */
export function modelsUrl(
  provider: ProviderDef,
  baseUrlOverride?: string,
  options: EndpointOptions = {},
): string {
  return checkedUrl(provider, baseFor(provider, baseUrlOverride, options), provider.modelsPath);
}

/**
 * Models that cannot carry a chat turn. Discovery endpoints list everything —
 * `text-embedding-3-small`, `whisper-1`, `gpt-image-1` — and a selector full of
 * non-chat ids is worse than no selector.
 */
const NON_CHAT_MODEL =
  /(embedding|(^|[-_/])embed($|[-_/])|whisper|(^|[-_.])tts([-_.]|$)|text-to-speech|transcrib|speech|(^|[-_/])audio($|[-_/])|dall-e|gpt-image|image-|moderation|realtime|rerank|guard|ocr|sora|(^|[-_.])aqa([-_.]|$)|imagen|veo)/i;

const LEGACY_COMPLETION_MODEL = /^(text-(davinci|babbage|curie|ada)|davinci|babbage|curie)/i;

export function isChatCapableModel(id: string): boolean {
  const value = id.trim();
  if (!value) return false;
  if (LEGACY_COMPLETION_MODEL.test(value)) return false;
  return !NON_CHAT_MODEL.test(value);
}

export const MAX_MODEL_ID_LENGTH = 200;
export const MAX_DISCOVERED_MODELS = 500;

const UNSAFE_MODEL_SEGMENT = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/**
 * A discovered model id is about to be put in a URL path and in a `<datalist>`.
 * Reject empty/dot/absolute segments, control characters, and prototype keys;
 * `encodeModel` keeps normal vendor slashes (`tunedModels/x`) intact.
 */
export function isSafeModelId(raw: string): boolean {
  const id = raw.trim();
  if (!id || id.length > MAX_MODEL_ID_LENGTH) return false;
  if (/[\u0000-\u001F\u007F\\?#\s]/.test(id)) return false;
  if (id.startsWith('/')) return false;
  return id
    .split('/')
    .every((part) => Boolean(part) && part !== '.' && part !== '..' && !UNSAFE_MODEL_SEGMENT.has(part));
}

/** Deduplicate while keeping the provider's own order (newest-first is common). */
export function dedupeModels(models: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of models) {
    const id = raw.trim().replace(/^models\//, '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** The first usable model for a provider, or '' when the user must type one. */
export function fallbackModel(provider: ProviderDef): string {
  return provider.defaultModel || provider.staticModels[0] || '';
}
