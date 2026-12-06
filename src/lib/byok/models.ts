/**
 * Model discovery with a 24-hour cache and an offline fallback.
 *
 * Discovery is a convenience, never a prerequisite: every failure path here
 * returns a usable list (the provider's `staticModels`) and a one-sentence
 * `note`. This module must not throw into a React render — the settings sheet
 * renders whatever comes back.
 *
 * Cache row: `settings['models:<provider>']`, containing the models, the base
 * URL it was fetched from (so switching a custom server invalidates it), the
 * fetch time and the failure note. `storeProviderKey()` deletes the row when a
 * key is replaced; the Refresh button passes `force: true`.
 */

import type { MessageKey, Vars } from '../../i18n';
import { del, get, put } from '../db';
import { httpError, isByokError, networkError } from './errors';
import {
  createDeadline,
  getConfirmedEndpointHost,
  jsonHeaders,
  looksLikeHtml,
  MAX_MODELS_BODY,
  providerFetch,
  readBodyCapped,
  readErrorBody,
} from './http';
import { readProviderKey } from './keys';
import {
  dedupeModels,
  getProvider,
  isChatCapableModel,
  isSafeModelId,
  MAX_DISCOVERED_MODELS,
  modelsUrl,
  normalizeBaseUrl,
  supportsEndpointOverride,
  validateBaseUrl,
  type ProviderDef,
} from './providers';
import { modelsSetting } from './storage';

export const MODEL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MODEL_CACHE_VERSION = 2;
const DISCOVERY_TIMEOUT_MS = 30_000;

export interface ModelCatalog {
  models: string[];
  /** `cache` means a previous discovery result was reused. */
  source: 'discovery' | 'static' | 'cache';
  fetchedAt: number;
  /** Small print key when discovery failed and the fallback list is showing. */
  note?: MessageKey;
  noteVars?: Vars;
}

interface CachedCatalog {
  version: 2;
  models: string[];
  source: 'discovery' | 'static';
  note?: MessageKey;
  noteVars?: Vars;
  fetchedAt: number;
  baseUrl: string;
}

export interface ListModelsOptions {
  /**
   * Override the provider base URL. An unconfirmed built-in host returns the
   * static catalogue without a request, so the key never leaves for it.
   */
  baseUrl?: string;
  /**
   * Key to use for this one call. `undefined` means "read the saved key";
   * `null` or `''` means "make the request without a key".
   */
  apiKey?: string | null;
  /** Bypass the cache (the Refresh and Test buttons do this). */
  force?: boolean;
  signal?: AbortSignal;
}

export interface ConnectionTest {
  ok: boolean;
  /** Exact, actionable failure line, as an i18n key. */
  messageKey: MessageKey;
  messageVars?: Vars;
  models?: string[];
  latencyMs: number;
}

/**
 * Only a confirmed endpoint may receive the key. `custom` and `ollama` are
 * overrides by design; every other provider needs a matching confirmation row
 * when its host differs from the built-in default.
 */
async function resolveBase(
  provider: ProviderDef,
  override: string | undefined,
): Promise<
  { baseUrl: string; confirmedHost: string | null } |
  { error: ModelCatalog['note']; needsBaseUrl: boolean }
> {
  const raw = normalizeBaseUrl(override ?? '');
  if (!raw && !provider.baseUrl) {
    return { error: 'chat.modelsNeedBaseUrl', needsBaseUrl: true };
  }

  let needsConfirmation = false;
  if (raw && !supportsEndpointOverride(provider) && provider.baseUrl) {
    try {
      needsConfirmation = new URL(raw).host !== new URL(provider.baseUrl).host;
    } catch {
      needsConfirmation = false;
    }
  }

  const confirmedHost = needsConfirmation
    ? await getConfirmedEndpointHost(provider.id)
    : null;
  const check = validateBaseUrl(provider, raw, { confirmedHost });
  if (!check.ok) {
    return {
      error: check.needsConfirmation ? 'chat.modelsFailed' : 'chat.modelsNeedBaseUrl',
      needsBaseUrl: true,
    };
  }

  return { baseUrl: check.baseUrl, confirmedHost };
}

function staticCatalog(
  provider: ProviderDef,
  note: MessageKey,
  noteVars?: Vars,
  fetchedAt = Date.now(),
): ModelCatalog {
  return {
    models: dedupeModels(provider.staticModels).filter(isChatCapableModel),
    source: 'static',
    fetchedAt,
    note,
    ...(noteVars ? { noteVars } : {}),
  };
}

function parseCache(value: unknown, baseUrl: string): CachedCatalog | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<CachedCatalog>;
  if (record.version !== MODEL_CACHE_VERSION) return null;
  if (!Array.isArray(record.models) || record.models.some((m) => typeof m !== 'string')) {
    return null;
  }
  if (record.baseUrl !== baseUrl) return null;
  const fetchedAt = typeof record.fetchedAt === 'number' ? record.fetchedAt : 0;
  const source = record.source === 'discovery' ? 'discovery' : 'static';
  return {
    version: 2,
    models: record.models,
    source,
    note: typeof record.note === 'string' ? (record.note as MessageKey) : undefined,
    noteVars:
      record.noteVars && typeof record.noteVars === 'object'
        ? (record.noteVars as Vars)
        : undefined,
    fetchedAt,
    baseUrl,
  };
}

async function readCache(provider: ProviderDef, baseUrl: string): Promise<CachedCatalog | null> {
  try {
    const row = await get('settings', modelsSetting(provider.id));
    return row ? parseCache(row.value, baseUrl) : null;
  } catch {
    return null;
  }
}

async function writeCache(provider: ProviderDef, entry: CachedCatalog): Promise<void> {
  try {
    await put('settings', {
      key: modelsSetting(provider.id),
      value: entry,
      updatedAt: entry.fetchedAt,
    });
  } catch {
    // A full quota must not turn a working provider into a broken one.
  }
}

/** Drop the cache without touching the key (used by "Refresh models"). */
export async function invalidateModelCache(providerId: string): Promise<void> {
  await del('settings', modelsSetting(providerId)).catch(() => {
    /* advisory */
  });
}

/** Pull model ids out of the three discovery shapes we support. */
function extractModelIds(provider: ProviderDef, json: unknown): string[] {
  if (!json || typeof json !== 'object') return [];
  const root = json as Record<string, unknown>;

  if (provider.modelsFormat === 'gemini') {
    const list = root.models;
    if (!Array.isArray(list)) return [];
    return list
      .map((entry) => (entry && typeof entry === 'object' ? entry : null))
      .filter((entry): entry is Record<string, unknown> => entry !== null)
      .filter((entry) => {
        const methods = entry.supportedGenerationMethods;
        // When the field is absent, let the name filter below decide.
        return !Array.isArray(methods) || methods.includes('generateContent');
      })
      .map((entry) => (typeof entry.name === 'string' ? entry.name : ''))
      .filter(Boolean);
  }

  if (provider.modelsFormat === 'ollama') {
    if (Array.isArray(root.models)) {
      return root.models
        .map((entry) => {
          if (!entry || typeof entry !== 'object') return '';
          const item = entry as Record<string, unknown>;
          if (typeof item.name === 'string') return item.name;
          return typeof item.model === 'string' ? item.model : '';
        })
        .filter(Boolean);
    }
    // Ollama's OpenAI-compatible endpoint answers { object, data: [{ id }] }.
  }

  if (Array.isArray(root.data)) {
    return root.data
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return '';
        const item = entry as Record<string, unknown>;
        if (typeof item.id === 'string') return item.id;
        return typeof item.name === 'string' ? item.name : '';
      })
      .filter(Boolean);
  }

  if (Array.isArray(root.models)) {
    return root.models
      .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (!entry || typeof entry !== 'object') return '';
        const item = entry as Record<string, unknown>;
        return typeof item.id === 'string'
          ? item.id
          : typeof item.name === 'string'
            ? item.name
            : '';
      })
      .filter(Boolean);
  }

  return [];
}

function cacheEntry(
  baseUrl: string,
  catalog: ModelCatalog,
): CachedCatalog {
  return {
    version: MODEL_CACHE_VERSION,
    models: catalog.models,
    source: catalog.source === 'discovery' ? 'discovery' : 'static',
    note: catalog.note,
    ...(catalog.noteVars ? { noteVars: catalog.noteVars } : {}),
    fetchedAt: catalog.fetchedAt,
    baseUrl,
  };
}

/**
 * List chat-capable models for a provider.
 *
 * Order of preference: a fresh cache, live discovery, the static table. A
 * provider that needs a key without one never makes a request — it returns the
 * static table and says why.
 */
export async function listModels(
  providerId: string,
  options: ListModelsOptions = {},
): Promise<ModelCatalog> {
  const provider = getProvider(providerId);
  if (!provider) {
    return {
      models: [],
      source: 'static',
      fetchedAt: Date.now(),
      note: 'chat.modelsUnknownProvider',
      noteVars: { provider: providerId },
    };
  }

  const resolved = await resolveBase(provider, options.baseUrl);
  if ('error' in resolved) {
    return staticCatalog(
      provider,
      resolved.error ?? 'chat.modelsFailed',
      { provider: provider.label },
    );
  }
  const baseUrl = resolved.baseUrl;
  const confirmedHost = resolved.confirmedHost;

  if (!options.force && options.apiKey === undefined) {
    const cached = await readCache(provider, baseUrl);
    if (cached && Date.now() - cached.fetchedAt < MODEL_CACHE_TTL_MS) {
      return {
        // A cache written by an older build may predate the caps; sanitise it
        // on the way out instead of trusting the stored list.
        models: cached.models
          .filter((model) => isSafeModelId(model) && isChatCapableModel(model))
          .slice(0, MAX_DISCOVERED_MODELS),
        source: 'cache',
        fetchedAt: cached.fetchedAt,
        note: cached.note,
        noteVars: cached.noteVars,
      };
    }
  }

  let apiKey = options.apiKey;
  if (apiKey === undefined) {
    const stored = await readProviderKey(provider.id);
    if (stored.state === 'unreadable') {
      return staticCatalog(provider, 'chat.modelsKeyUnreadable', { provider: provider.label });
    }
    apiKey = stored.state === 'ok' ? stored.key : null;
  }

  if (!apiKey && !provider.keyOptional) {
    return staticCatalog(provider, 'chat.modelsNeedKey', { provider: provider.label });
  }

  const deadline = createDeadline(DISCOVERY_TIMEOUT_MS, options.signal);

  try {
    const url = modelsUrl(provider, baseUrl, { confirmedHost });
    // `providerFetch` refuses redirects: a 302 must not receive the key.
    const response = await providerFetch(url, {
      method: 'GET',
      headers: jsonHeaders(provider, apiKey ?? null),
      signal: deadline.signal,
    });

    if (!response.ok) {
      const body = await readErrorBody(response, 8_192);
      const error = httpError(response.status, {
        providerLabel: provider.label,
        body,
        retryAfter: response.headers.get('retry-after'),
      });
      const catalog = staticCatalog(
        provider,
        error.messageKey ?? 'errors.byokUnknown',
        error.messageKey ? error.messageVars : { provider: provider.label },
      );
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }

    const body = await readBodyCapped(response, MAX_MODELS_BODY);
    if (body.tooLarge) {
      const catalog = staticCatalog(provider, 'chat.modelsMalformed', {
        provider: provider.label,
      });
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }
    const text = body.text;

    if (!text.trim()) {
      const catalog = staticCatalog(provider, 'chat.modelsEmpty', { provider: provider.label });
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }

    if (looksLikeHtml(response.headers.get('content-type'), text)) {
      const catalog = staticCatalog(provider, 'chat.modelsWebPage', { provider: provider.label });
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      const catalog = staticCatalog(provider, 'chat.modelsMalformed', { provider: provider.label });
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }

    // Reject path-traversal / prototype-key ids before they can reach a URL,
    // then bound the catalogue so a hostile server cannot fill the selector.
    const discovered = dedupeModels(extractModelIds(provider, json))
      .filter(isSafeModelId)
      .filter(isChatCapableModel)
      .slice(0, MAX_DISCOVERED_MODELS);
    if (discovered.length === 0) {
      const catalog = staticCatalog(provider, 'chat.modelsNone', { provider: provider.label });
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }

    const catalog: ModelCatalog = {
      models: discovered,
      source: 'discovery',
      fetchedAt: Date.now(),
    };
    await writeCache(provider, cacheEntry(baseUrl, catalog));
    return catalog;
  } catch (error) {
    if (options.signal?.aborted) {
      // Do not cache an explicit cancel.
      return staticCatalog(provider, 'chat.modelsDiscoveryCanceled');
    }
    if (deadline.timedOut()) {
      const catalog = staticCatalog(provider, 'chat.modelsTimeout', { provider: provider.label });
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }
    if (isByokError(error)) {
      const catalog = staticCatalog(
        provider,
        error.messageKey ?? 'errors.byokUnknown',
        error.messageKey ? error.messageVars : { provider: provider.label },
      );
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }
    if (error instanceof TypeError) {
      const network = networkError(error, provider.label, provider.id === 'ollama');
      const catalog = staticCatalog(
        provider,
        network.messageKey ?? 'errors.byokUnknown',
        network.messageVars ?? { provider: provider.label },
      );
      await writeCache(provider, cacheEntry(baseUrl, catalog));
      return catalog;
    }
    // A plain Error here is the URL builder rejecting an invalid base URL.
    const catalog = staticCatalog(provider, 'chat.modelsFailed', { provider: provider.label });
    await writeCache(provider, cacheEntry(baseUrl, catalog));
    return catalog;
  } finally {
    deadline.clear();
  }
}

/**
 * The "Test connection" button. It tests the key by listing models, which is
 * free on every provider shipped here and exercises the exact CORS + auth
 * path a chat request will take.
 */
export async function testConnection(
  providerId: string,
  options: ListModelsOptions = {},
): Promise<ConnectionTest> {
  const started = Date.now();
  const catalog = await listModels(providerId, { ...options, force: true });
  const latencyMs = Date.now() - started;

  if (catalog.source === 'discovery') {
    const count = catalog.models.length;
    return {
      ok: true,
      messageKey: count === 1 ? 'chat.connectedModelsOne' : 'chat.connectedModelsMany',
      messageVars: { count },
      models: catalog.models,
      latencyMs,
    };
  }

  const provider = getProvider(providerId);
  return {
    ok: false,
    messageKey: catalog.note ?? 'chat.modelsNoList',
    messageVars: catalog.note ? catalog.noteVars : { provider: provider?.label ?? providerId },
    latencyMs,
  };
}
